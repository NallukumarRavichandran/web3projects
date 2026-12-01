import { expect } from "chai";
import { network } from "hardhat";
import {
  generateStealthMetaKeys,
  deriveStealthAddress,
  recoverStealthPrivateKey,
} from "../src/stealth.js";

describe("Web3 Proxy Privacy (Send & Receive Address Hiding)", function () {
  it("Receive Flow: predicts zero-gas CREATE2 address, receives ETH before deploy, and sweeps to Main Vault", async function () {
    const { ethers } = await network.create();
    const [relayer, mainVault, sender] = await ethers.getSigners();

    const forwarder = await ethers.deployContract("DepositForwarder", [
      mainVault.address,
    ]);
    const factory = await ethers.deployContract("DepositFactory", [
      await forwarder.getAddress(),
    ]);

    const salt = ethers.keccak256(ethers.toUtf8Bytes("invoice-1001"));
    const depositAddr = await factory.computeAddress(salt);

    // Before sweep: counterfactual address has no bytecode yet
    expect(await ethers.provider.getCode(depositAddr)).to.equal("0x");

    // Sender sends 1.25 ETH to fresh proxy address (Main Vault is hidden)
    const vaultBefore = await ethers.provider.getBalance(mainVault.address);
    const amount = ethers.parseEther("1.25");
    await sender.sendTransaction({ to: depositAddr, value: amount });

    expect(await ethers.provider.getBalance(depositAddr)).to.equal(amount);
    // Main Vault still untouched until sweep
    expect(await ethers.provider.getBalance(mainVault.address)).to.equal(
      vaultBefore
    );

    // Relayer deploys minimal proxy + sweeps ETH in one atomic transaction
    const factoryAsRelayer = factory.connect(relayer) as typeof factory;
    await expect(factoryAsRelayer.deployAndSweepNative(salt))
      .to.emit(factory, "Swept")
      .withArgs(salt, depositAddr, ethers.ZeroAddress, amount);

    expect(await ethers.provider.getCode(depositAddr)).to.not.equal("0x");
    expect(await ethers.provider.getBalance(depositAddr)).to.equal(0n);
    expect(await ethers.provider.getBalance(mainVault.address)).to.equal(
      vaultBefore + amount
    );

    // Subsequent deposit to the same address can still be swept safely
    const extra = ethers.parseEther("0.5");
    await sender.sendTransaction({ to: depositAddr, value: extra });
    await factoryAsRelayer.deployAndSweepNative(salt);
    expect(await ethers.provider.getBalance(mainVault.address)).to.equal(
      vaultBefore + amount + extra
    );
  });

  it("Receive Flow (ERC-20): sweeps MockERC20 tokens from counterfactual address", async function () {
    const { ethers } = await network.create();
    const [relayer, mainVault, sender] = await ethers.getSigners();

    const forwarder = await ethers.deployContract("DepositForwarder", [
      mainVault.address,
    ]);
    const factory = await ethers.deployContract("DepositFactory", [
      await forwarder.getAddress(),
    ]);
    const usdc = await ethers.deployContract("MockERC20", [
      "Test USD Coin",
      "tUSDC",
      6,
    ]);

    const amount = 250_000_000n; // 250 tUSDC
    await usdc.mint(sender.address, amount);

    const salt = ethers.keccak256(ethers.toUtf8Bytes("invoice-erc20-42"));
    const depositAddr = await factory.computeAddress(salt);

    await (usdc.connect(sender) as typeof usdc).transfer(depositAddr, amount);
    expect(await usdc.balanceOf(depositAddr)).to.equal(amount);

    await expect(
      (factory.connect(relayer) as typeof factory).deployAndSweepToken(
        salt,
        await usdc.getAddress()
      )
    )
      .to.emit(factory, "Swept")
      .withArgs(salt, depositAddr, await usdc.getAddress(), amount);

    expect(await usdc.balanceOf(depositAddr)).to.equal(0n);
    expect(await usdc.balanceOf(mainVault.address)).to.equal(amount);
  });

  it("Generates completely distinct addresses for every invoice salt", async function () {
    const { ethers } = await network.create();
    const [, mainVault] = await ethers.getSigners();

    const forwarder = await ethers.deployContract("DepositForwarder", [
      mainVault.address,
    ]);
    const factory = await ethers.deployContract("DepositFactory", [
      await forwarder.getAddress(),
    ]);

    const addr1 = await factory.computeAddress(
      ethers.keccak256(ethers.toUtf8Bytes("order-1"))
    );
    const addr2 = await factory.computeAddress(
      ethers.keccak256(ethers.toUtf8Bytes("order-2"))
    );
    expect(addr1).to.not.equal(addr2);
  });

  it("Send Flow: dispatches outbound ETH & ERC-20 via fresh one-time proxy without touching Main Vault", async function () {
    const { ethers } = await network.create();
    const [hotPayout, mainVault, recipient, attacker] =
      await ethers.getSigners();

    const payoutFactory = await ethers.deployContract("PayoutFactory", [
      hotPayout.address,
    ]);
    const usdc = await ethers.deployContract("MockERC20", [
      "Test USD Coin",
      "tUSDC",
      6,
    ]);

    const mainVaultInitial = await ethers.provider.getBalance(mainVault.address);
    const recipientInitial = await ethers.provider.getBalance(recipient.address);

    const saltEth = ethers.keccak256(ethers.toUtf8Bytes("payout-eth-1"));
    const freshProxyEth = await payoutFactory.computeAddress(saltEth);
    const sendAmount = ethers.parseEther("0.75");

    // Unauthorized caller cannot use PayoutFactory
    await expect(
      (payoutFactory.connect(attacker) as typeof payoutFactory).sendNativeViaFreshProxy(
        saltEth,
        recipient.address,
        {
          value: sendAmount,
        }
      )
    ).to.be.revertedWithCustomError(payoutFactory, "NotAuthorizedRelayer");

    // Hot Payout sends ETH through fresh one-time proxy -> Recipient
    const payoutAsHot = payoutFactory.connect(hotPayout) as typeof payoutFactory;
    await expect(
      payoutAsHot.sendNativeViaFreshProxy(saltEth, recipient.address, {
        value: sendAmount,
      })
    )
      .to.emit(payoutFactory, "OutboundPayout")
      .withArgs(
        saltEth,
        freshProxyEth,
        recipient.address,
        ethers.ZeroAddress,
        sendAmount
      );

    expect(await ethers.provider.getBalance(recipient.address)).to.equal(
      recipientInitial + sendAmount
    );
    expect(await ethers.provider.getBalance(freshProxyEth)).to.equal(0n);
    // Main Vault balance is completely untouched & unlinked
    expect(await ethers.provider.getBalance(mainVault.address)).to.equal(
      mainVaultInitial
    );

    // Outbound ERC-20 via fresh proxy emits Transfer from freshProxyToken -> recipient
    const tokenAmount = 100_000_000n;
    await usdc.mint(hotPayout.address, tokenAmount);
    await (usdc.connect(hotPayout) as typeof usdc).approve(
      await payoutFactory.getAddress(),
      tokenAmount
    );

    const saltToken = ethers.keccak256(ethers.toUtf8Bytes("payout-usdc-1"));
    const freshProxyToken = await payoutFactory.computeAddress(saltToken);

    await expect(
      payoutAsHot.sendTokenViaFreshProxy(
        saltToken,
        await usdc.getAddress(),
        recipient.address,
        tokenAmount
      )
    )
      .to.emit(usdc, "Transfer")
      .withArgs(freshProxyToken, recipient.address, tokenAmount);

    expect(await usdc.balanceOf(recipient.address)).to.equal(tokenAmount);
    expect(await usdc.balanceOf(freshProxyToken)).to.equal(0n);
  });

  it("Stealth Address (ERC-5564): derives unlinkable one-time address and recovers spending key", async function () {
    const meta = generateStealthMetaKeys();
    const payment = deriveStealthAddress(
      meta.spendingPublicKey,
      meta.viewingPublicKey
    );
    const recovered = recoverStealthPrivateKey(
      meta.spendingPrivateKey,
      meta.viewingPrivateKey,
      payment.ephemeralPublicKey
    );

    expect(recovered.stealthAddress).to.equal(payment.stealthAddress);
    expect(recovered.viewTag).to.equal(payment.viewTag);
  });
});
