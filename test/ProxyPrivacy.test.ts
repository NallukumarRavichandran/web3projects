import { expect } from "chai";
import { network } from "hardhat";
import * as stealthSdk from "@scopelift/stealth-address-sdk";
import {
  generateStealthMetaKeys,
  deriveStealthAddress,
  recoverStealthPrivateKey,
} from "../src/stealth.js";
import { getExistingSepoliaAddresses } from "../src/envSetup.js";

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

  it("Stealth Address (ERC-5564): interoperates bidirectionally with @scopelift/stealth-address-sdk (Scheme ID 1)", async function () {
    const meta = generateStealthMetaKeys();

    // 1. Deterministic test vector cross-check
    const fixedEphemeral =
      "0x1111111111111111111111111111111111111111111111111111111111111111";
    const mineDet = deriveStealthAddress(
      meta.spendingPublicKey,
      meta.viewingPublicKey,
      fixedEphemeral
    );
    const sdkCheckDet = stealthSdk.checkStealthAddress({
      ephemeralPublicKey: mineDet.ephemeralPublicKey as `0x${string}`,
      schemeId: stealthSdk.VALID_SCHEME_ID.SCHEME_ID_1,
      spendingPublicKey: meta.spendingPublicKey as `0x${string}`,
      userStealthAddress: mineDet.stealthAddress as `0x${string}`,
      viewingPrivateKey: meta.viewingPrivateKey as `0x${string}`,
      viewTag: mineDet.viewTag as `0x${string}`,
    });
    expect(sdkCheckDet).to.equal(true);

    // 2. ScopeLift SDK generates -> our recoverStealthPrivateKey recovers identical address, viewTag & private key
    const sdkGen = stealthSdk.generateStealthAddress({
      stealthMetaAddressURI: meta.metaAddress,
    });
    const recMine = recoverStealthPrivateKey(
      meta.spendingPrivateKey,
      meta.viewingPrivateKey,
      sdkGen.ephemeralPublicKey
    );
    const recSdk = stealthSdk.computeStealthKey({
      schemeId: stealthSdk.VALID_SCHEME_ID.SCHEME_ID_1,
      ephemeralPublicKey: sdkGen.ephemeralPublicKey,
      spendingPrivateKey: meta.spendingPrivateKey as `0x${string}`,
      viewingPrivateKey: meta.viewingPrivateKey as `0x${string}`,
    });
    expect(recMine.stealthAddress.toLowerCase()).to.equal(
      sdkGen.stealthAddress.toLowerCase()
    );
    expect(recMine.viewTag.toLowerCase()).to.equal(
      sdkGen.viewTag.toLowerCase()
    );
    expect(recMine.stealthPrivateKey.toLowerCase()).to.equal(
      recSdk.toLowerCase()
    );

    // 3. Our deriveStealthAddress generates -> ScopeLift SDK verifies & recovers identical private key
    const mineGen = deriveStealthAddress(
      meta.spendingPublicKey,
      meta.viewingPublicKey
    );
    const sdkPriv = stealthSdk.computeStealthKey({
      schemeId: stealthSdk.VALID_SCHEME_ID.SCHEME_ID_1,
      ephemeralPublicKey: mineGen.ephemeralPublicKey as `0x${string}`,
      spendingPrivateKey: meta.spendingPrivateKey as `0x${string}`,
      viewingPrivateKey: meta.viewingPrivateKey as `0x${string}`,
    });
    const recMine2 = recoverStealthPrivateKey(
      meta.spendingPrivateKey,
      meta.viewingPrivateKey,
      mineGen.ephemeralPublicKey
    );
    expect(recMine2.stealthPrivateKey.toLowerCase()).to.equal(
      sdkPriv.toLowerCase()
    );

    // 4. Wrong viewing key does not match
    const otherMeta = generateStealthMetaKeys();
    const wrongRec = recoverStealthPrivateKey(
      meta.spendingPrivateKey,
      otherMeta.viewingPrivateKey,
      mineGen.ephemeralPublicKey
    );
    expect(wrongRec.stealthAddress).to.not.equal(mineGen.stealthAddress);
  });

  it("Security: unauthorized sweeping & direct proxy calls cannot redirect funds", async function () {
    const { ethers } = await network.create();
    const [, mainVault, sender, attacker] = await ethers.getSigners();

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

    const salt = ethers.keccak256(ethers.toUtf8Bytes("unauth-sweep-1"));
    const depositAddr = await factory.computeAddress(salt);
    const ethAmount = ethers.parseEther("0.4");
    const tokenAmount = 50_000_000n;

    await sender.sendTransaction({ to: depositAddr, value: ethAmount });
    await usdc.mint(depositAddr, tokenAmount);

    const vaultEthBefore = await ethers.provider.getBalance(mainVault.address);
    const attackerEthBefore = await ethers.provider.getBalance(attacker.address);

    // Attacker triggers factory sweep: funds still go 100% to mainVault
    const factoryAsAttacker = factory.connect(attacker) as typeof factory;
    await factoryAsAttacker.deployAndSweepNative(salt);
    await factoryAsAttacker.deployAndSweepToken(salt, await usdc.getAddress());

    expect(await ethers.provider.getBalance(mainVault.address)).to.equal(
      vaultEthBefore + ethAmount
    );
    expect(await usdc.balanceOf(mainVault.address)).to.equal(tokenAmount);
    expect(await ethers.provider.getBalance(attacker.address)).to.be.lessThan(
      attackerEthBefore
    );

    // Direct call to deployed proxy.sweepNative() / sweepToken() by attacker also sends to mainVault
    const extraEth = ethers.parseEther("0.1");
    await sender.sendTransaction({ to: depositAddr, value: extraEth });
    const proxy = await ethers.getContractAt(
      "DepositForwarder",
      depositAddr,
      attacker
    );
    await proxy.sweepNative();
    expect(await ethers.provider.getBalance(mainVault.address)).to.equal(
      vaultEthBefore + ethAmount + extraEth
    );
  });

  it("Security: salt reuse, relayer management, and direct PayoutProxy calls", async function () {
    const { ethers } = await network.create();
    const [owner, relayer, recipient, attacker] = await ethers.getSigners();

    const payoutFactory = await ethers.deployContract("PayoutFactory", [
      owner.address,
    ]);

    // Non-owner cannot add/remove relayers
    await expect(
      (payoutFactory.connect(attacker) as typeof payoutFactory).setRelayer(
        attacker.address,
        true
      )
    ).to.be.revertedWithCustomError(payoutFactory, "OwnableUnauthorizedAccount");

    // Owner authorizes relayer, then revokes
    await (payoutFactory.connect(owner) as typeof payoutFactory).setRelayer(
      relayer.address,
      true
    );
    const salt = ethers.keccak256(ethers.toUtf8Bytes("reused-payout-salt"));
    const proxyAddr = await payoutFactory.computeAddress(salt);

    await (
      payoutFactory.connect(relayer) as typeof payoutFactory
    ).sendNativeViaFreshProxy(salt, recipient.address, {
      value: ethers.parseEther("0.1"),
    });

    // Reusing same salt reuses the same proxy address (callers must use unique salts for privacy)
    await (
      payoutFactory.connect(relayer) as typeof payoutFactory
    ).sendNativeViaFreshProxy(salt, recipient.address, {
      value: ethers.parseEther("0.1"),
    });
    expect(await payoutFactory.computeAddress(salt)).to.equal(proxyAddr);

    // Direct call to PayoutProxy bypassing PayoutFactory reverts with OnlyFactory
    const proxy = await ethers.getContractAt(
      "PayoutProxy",
      proxyAddr,
      attacker
    );
    await expect(
      proxy.forwardNative(attacker.address, { value: 1n })
    ).to.be.revertedWithCustomError(proxy, "OnlyFactory");
    await expect(
      proxy.forwardToken(ethers.ZeroAddress, attacker.address, 1n)
    ).to.be.revertedWithCustomError(proxy, "OnlyFactory");

    // Revoking relayer blocks further payouts
    await (payoutFactory.connect(owner) as typeof payoutFactory).setRelayer(
      relayer.address,
      false
    );
    await expect(
      (
        payoutFactory.connect(relayer) as typeof payoutFactory
      ).sendNativeViaFreshProxy(salt, recipient.address, {
        value: ethers.parseEther("0.1"),
      })
    ).to.be.revertedWithCustomError(payoutFactory, "NotAuthorizedRelayer");
  });

  it("Security: handles failed ETH transfers, zero-value guards, and false-returning ERC-20s", async function () {
    const { ethers } = await network.create();
    const [owner, sender] = await ethers.getSigners();

    const rejectEth = await ethers.deployContract("RejectEth");
    const rejectAddr = await rejectEth.getAddress();
    const badToken = await ethers.deployContract("FalseReturnERC20");
    const badTokenAddr = await badToken.getAddress();

    // 1. DepositForwarder fails cleanly with NativeSweepFailed when mainWallet rejects ETH
    const badForwarder = await ethers.deployContract("DepositForwarder", [
      rejectAddr,
    ]);
    const badDepositFactory = await ethers.deployContract("DepositFactory", [
      await badForwarder.getAddress(),
    ]);
    const salt = ethers.keccak256(ethers.toUtf8Bytes("fail-eth-1"));
    const depositAddr = await badDepositFactory.computeAddress(salt);
    await sender.sendTransaction({
      to: depositAddr,
      value: ethers.parseEther("0.05"),
    });
    await expect(
      badDepositFactory.deployAndSweepNative(salt)
    ).to.be.revertedWithCustomError(badForwarder, "NativeSweepFailed");

    // 2. SafeERC20 catches FalseReturnERC20 returning false on sweepToken
    await badToken.mint(depositAddr, 1000n);
    await expect(
      badDepositFactory.deployAndSweepToken(salt, badTokenAddr)
    ).to.be.revert(ethers);

    // 3. Zero-address guard on deployAndSweepToken
    await expect(
      badDepositFactory.deployAndSweepToken(salt, ethers.ZeroAddress)
    ).to.be.revertedWithCustomError(badDepositFactory, "ZeroAddress");

    // 4. PayoutFactory guards & NativeForwardFailed
    const payoutFactory = await ethers.deployContract("PayoutFactory", [
      owner.address,
    ]);
    await expect(
      payoutFactory.sendNativeViaFreshProxy(salt, ethers.ZeroAddress, {
        value: 1n,
      })
    ).to.be.revertedWithCustomError(payoutFactory, "ZeroAddress");
    await expect(
      payoutFactory.sendNativeViaFreshProxy(salt, sender.address, { value: 0n })
    ).to.be.revertedWithCustomError(payoutFactory, "ZeroAmount");
    await expect(
      payoutFactory.sendTokenViaFreshProxy(
        salt,
        badTokenAddr,
        sender.address,
        0n
      )
    ).to.be.revertedWithCustomError(payoutFactory, "ZeroAmount");

    const payoutProxySample = await ethers.getContractAt(
      "PayoutProxy",
      await payoutFactory.implementation()
    );
    await expect(
      payoutFactory.sendNativeViaFreshProxy(salt, rejectAddr, {
        value: ethers.parseEther("0.01"),
      })
    ).to.be.revertedWithCustomError(payoutProxySample, "NativeForwardFailed");

    // 5. SafeERC20 catches FalseReturnERC20 returning false on sendTokenViaFreshProxy
    await badToken.mint(owner.address, 1000n);
    await badToken.approve(await payoutFactory.getAddress(), 1000n);
    await expect(
      payoutFactory.sendTokenViaFreshProxy(
        salt,
        badTokenAddr,
        sender.address,
        500n
      )
    ).to.be.revert(ethers);
  });

  it("Security: getExistingSepoliaAddresses never exposes private keys", function () {
    const info = getExistingSepoliaAddresses();
    const serialized = JSON.stringify(info);
    expect(serialized).to.not.include("PrivateKey");
    expect(serialized).to.not.include("privateKey");
    expect(serialized).to.not.include("relayerKey");
    expect(serialized).to.not.include("hotKey");
    expect(serialized).to.not.include("senderKey");
  });

  it("StealthDepositFactory: per-payment fresh stealth + CREATE2 proxy, immutable destination, and key recovery spend", async function () {
    const { ethers } = await network.create();
    const [relayer, sender, attacker, externalRecipient] =
      await ethers.getSigners();

    const impl = await ethers.deployContract("StealthDepositForwarder");
    const factory = await ethers.deployContract("StealthDepositFactory", [
      await impl.getAddress(),
    ]);
    const usdc = await ethers.deployContract("MockERC20", [
      "Test USD Coin",
      "tUSDC",
      6,
    ]);

    // Implementation contract cannot be initialized by anyone
    await expect(impl.initialize(attacker.address)).to.be.revertedWithCustomError(
      impl,
      "AlreadyInitialized"
    );

    // Master wallet generates its stealth meta-keys once (kept off-chain)
    const masterMeta = generateStealthMetaKeys();

    // Payment 1 -> fresh stealth S1 + fresh proxy P1
    const order1 = ethers.keccak256(ethers.toUtf8Bytes("payment-1"));
    const s1 = deriveStealthAddress(
      masterMeta.spendingPublicKey,
      masterMeta.viewingPublicKey
    );
    const p1 = await factory.computeAddress(order1, s1.stealthAddress);

    // Payment 2 -> fresh stealth S2 + fresh proxy P2
    const order2 = ethers.keccak256(ethers.toUtf8Bytes("payment-2"));
    const s2 = deriveStealthAddress(
      masterMeta.spendingPublicKey,
      masterMeta.viewingPublicKey
    );
    const p2 = await factory.computeAddress(order2, s2.stealthAddress);

    expect(s1.stealthAddress).to.not.equal(s2.stealthAddress);
    expect(p1).to.not.equal(p2);
    expect(await ethers.provider.getCode(p1)).to.equal("0x");
    expect(await ethers.provider.getCode(p2)).to.equal("0x");

    // Sender funds P1 and P2 with ETH, and P1 with tUSDC
    const amt1 = ethers.parseEther("0.5");
    const amt2 = ethers.parseEther("0.75");
    const tokenAmt = 40_000_000n;
    await sender.sendTransaction({ to: p1, value: amt1 });
    await sender.sendTransaction({ to: p2, value: amt2 });
    await usdc.mint(p1, tokenAmt);

    // Attacker tries to redirect P1 by passing attacker.address with order1:
    // That hashes to a completely different CREATE2 address with 0 balance!
    const factoryAsAttacker = factory.connect(attacker) as typeof factory;
    await factoryAsAttacker.deployAndSweepNative(order1, attacker.address);
    expect(await ethers.provider.getBalance(p1)).to.equal(amt1);

    // Relayer sweeps P1 -> S1 (ETH + tUSDC) and P2 -> S2 (ETH)
    await expect(
      (factory.connect(relayer) as typeof factory).deployAndSweepNative(
        order1,
        s1.stealthAddress
      )
    )
      .to.emit(factory, "StealthSwept")
      .withArgs(order1, p1, s1.stealthAddress, ethers.ZeroAddress, amt1);

    await (factory.connect(relayer) as typeof factory).deployAndSweepToken(
      order1,
      s1.stealthAddress,
      await usdc.getAddress()
    );
    await (factory.connect(relayer) as typeof factory).deployAndSweepNative(
      order2,
      s2.stealthAddress
    );

    expect(await ethers.provider.getBalance(s1.stealthAddress)).to.equal(amt1);
    expect(await usdc.balanceOf(s1.stealthAddress)).to.equal(tokenAmt);
    expect(await ethers.provider.getBalance(s2.stealthAddress)).to.equal(amt2);

    // Deployed proxy P1 cannot be re-initialized
    const deployedP1 = await ethers.getContractAt(
      "StealthDepositForwarder",
      p1,
      attacker
    );
    await expect(
      deployedP1.initialize(attacker.address)
    ).to.be.revertedWithCustomError(deployedP1, "AlreadyInitialized");

    // Master wallet recovers S1 private key off-chain and spends directly from S1 (no consolidation!)
    const rec1 = recoverStealthPrivateKey(
      masterMeta.spendingPrivateKey,
      masterMeta.viewingPrivateKey,
      s1.ephemeralPublicKey
    );
    expect(rec1.stealthAddress).to.equal(s1.stealthAddress);

    const s1Wallet = new ethers.Wallet(rec1.stealthPrivateKey, ethers.provider);
    const extBefore = await ethers.provider.getBalance(externalRecipient.address);
    const spendAmt = ethers.parseEther("0.2");
    await (
      await s1Wallet.sendTransaction({
        to: externalRecipient.address,
        value: spendAmt,
      })
    ).wait();
    expect(await ethers.provider.getBalance(externalRecipient.address)).to.equal(
      extBefore + spendAmt
    );
  });
});
