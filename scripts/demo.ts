import "dotenv/config";
import { ethers } from "ethers";
import {
  createProvider,
  getNetworkInfo,
  getRoleWallets,
  loadArtifact,
  loadDeployment,
  parseCliNetworkArg,
  predictErc1167Create2Address,
  saltFromReference,
} from "../src/chain.js";
import {
  deriveStealthAddress,
  generateStealthMetaKeys,
  recoverStealthPrivateKey,
} from "../src/stealth.js";

async function main() {
  const net = getNetworkInfo(parseCliNetworkArg());
  const deployment = loadDeployment(net.name);
  if (!deployment) {
    throw new Error(
      `No deployment found for ${net.name}. Run "npm run deploy:${net.name === "sepolia" ? "sepolia" : "local"}" first.`
    );
  }

  const provider = createProvider(net.rpcUrl);
  const wallets = getRoleWallets(net.name, provider);
  const relayer = wallets.relayer;
  const hotPayout = wallets.hotPayout;
  const sender = wallets.sender;
  const recipientAddress =
    net.name === "localhost"
      ? wallets.defaultRecipient
      : ethers.Wallet.createRandom().address;

  const depositFactoryArt = loadArtifact("DepositFactory.sol", "DepositFactory");
  const payoutFactoryArt = loadArtifact("PayoutFactory.sol", "PayoutFactory");

  const depositFactory = new ethers.Contract(
    deployment.depositFactory,
    depositFactoryArt.abi,
    relayer
  );
  const payoutFactory = new ethers.Contract(
    deployment.payoutFactory,
    payoutFactoryArt.abi,
    hotPayout
  );

  const explorerTx = (hash: string) =>
    net.explorerUrl ? `${net.explorerUrl}/tx/${hash}` : hash;
  const explorerAddr = (addr: string) =>
    net.explorerUrl ? `${net.explorerUrl}/address/${addr}` : addr;

  const amountEth = net.name === "sepolia" ? "0.001" : "0.25";
  const valueWei = ethers.parseEther(amountEth);

  if (net.name === "sepolia") {
    const minNeeded = ethers.parseEther("0.003");
    const relayerBal = await provider.getBalance(relayer.address);
    const [senderBal, hotBal] = await Promise.all([
      provider.getBalance(sender.address),
      provider.getBalance(hotPayout.address),
    ]);
    const topUpAmount = ethers.parseEther("0.004");
    if (senderBal < minNeeded && relayerBal > topUpAmount * 2n) {
      console.log(`Funding Demo Sender (${sender.address}) with 0.004 Sepolia ETH from Relayer...`);
      const tx = await relayer.sendTransaction({ to: sender.address, value: topUpAmount });
      await tx.wait();
    }
    if (hotBal < minNeeded && relayerBal > topUpAmount * 2n) {
      console.log(`Funding Hot Payout (${hotPayout.address}) with 0.004 Sepolia ETH from Relayer...`);
      const tx = await relayer.sendTransaction({ to: hotPayout.address, value: topUpAmount });
      await tx.wait();
    }
  }

  console.log(`\n========================================================`);
  console.log(` Web3 Proxy Privacy Demo on ${net.name.toUpperCase()}`);
  console.log(`========================================================`);
  console.log(`Main Vault (Cold) : ${explorerAddr(deployment.mainVault)}`);
  console.log(`Hot Payout Wallet : ${explorerAddr(hotPayout.address)}`);
  console.log(`Demo Sender       : ${explorerAddr(sender.address)}`);
  console.log(`Demo Recipient    : ${explorerAddr(recipientAddress)}`);

  // ---------------------------------------------------------------------------
  // 1. RECEIVE FLOW (Hide Main Vault from Sender)
  // ---------------------------------------------------------------------------
  const invoiceId = `invoice-${Date.now()}`;
  const receiveSalt = saltFromReference(invoiceId);
  const predictedOffchain = predictErc1167Create2Address(
    deployment.depositFactory,
    deployment.depositForwarder,
    receiveSalt
  );
  const predictedOnchain: string = await depositFactory.computeAddress(receiveSalt);

  console.log(`\n--- [1] RECEIVE: Generate Fresh Proxy Address (0 Gas) ---`);
  console.log(`Order Ref          : ${invoiceId}`);
  console.log(`Fresh Proxy (JS)   : ${predictedOffchain}`);
  console.log(`Fresh Proxy (Sol)  : ${predictedOnchain}`);
  console.log(`Main Vault hidden? : YES (sender only sees ${predictedOnchain})`);

  const vaultBefore = await provider.getBalance(deployment.mainVault);

  console.log(`\nSending ${amountEth} ETH from Sender -> Fresh Deposit Proxy...`);
  const fundTx = await sender.sendTransaction({
    to: predictedOnchain,
    value: valueWei,
  });
  await fundTx.wait();
  console.log(`Deposit TX         : ${explorerTx(fundTx.hash)}`);

  const proxyBalanceBeforeSweep = await provider.getBalance(predictedOnchain);
  console.log(
    `Proxy Balance      : ${ethers.formatEther(proxyBalanceBeforeSweep)} ETH`
  );

  console.log(`Deploying minimal proxy & sweeping to Main Vault...`);
  const sweepTx = await depositFactory.deployAndSweepNative(receiveSalt);
  await sweepTx.wait();
  console.log(`Sweep TX           : ${explorerTx(sweepTx.hash)}`);

  const vaultAfter = await provider.getBalance(deployment.mainVault);
  console.log(
    `Main Vault Balance : ${ethers.formatEther(vaultBefore)} -> ${ethers.formatEther(vaultAfter)} ETH`
  );

  // ---------------------------------------------------------------------------
  // 2. SEND FLOW (Hide Main Vault Balance from Receiver)
  // ---------------------------------------------------------------------------
  const payoutId = `payout-${Date.now()}`;
  const payoutSalt = saltFromReference(payoutId);
  const freshOutboundProxy: string = await payoutFactory.computeAddress(payoutSalt);

  console.log(`\n--- [2] SEND: Outbound Payment via Fresh One-Time Proxy ---`);
  console.log(`Payout Ref         : ${payoutId}`);
  console.log(`Fresh Sender Proxy : ${explorerAddr(freshOutboundProxy)}`);

  const recipientBefore = await provider.getBalance(recipientAddress);
  const payoutTx = await payoutFactory.sendNativeViaFreshProxy(
    payoutSalt,
    recipientAddress,
    { value: valueWei }
  );
  await payoutTx.wait();

  const recipientAfter = await provider.getBalance(recipientAddress);
  const vaultAfterOutbound = await provider.getBalance(deployment.mainVault);

  console.log(`Outbound Payout TX : ${explorerTx(payoutTx.hash)}`);
  console.log(
    `Recipient Balance  : ${ethers.formatEther(recipientBefore)} -> ${ethers.formatEther(recipientAfter)} ETH`
  );
  console.log(
    `Main Vault Untouched? ${vaultAfter === vaultAfterOutbound ? "YES" : "NO"} (${ethers.formatEther(vaultAfterOutbound)} ETH)`
  );

  // ---------------------------------------------------------------------------
  // 3. ERC-5564 STEALTH ADDRESS DEMO (True Unlinkability)
  // ---------------------------------------------------------------------------
  console.log(`\n--- [3] STEALTH ADDRESS (ERC-5564 ECDH Concept) ---`);
  const meta = generateStealthMetaKeys();
  const stealthPayment = deriveStealthAddress(
    meta.spendingPublicKey,
    meta.viewingPublicKey
  );
  const recovered = recoverStealthPrivateKey(
    meta.spendingPrivateKey,
    meta.viewingPrivateKey,
    stealthPayment.ephemeralPublicKey
  );
  console.log(`Stealth Meta-Addr  : ${meta.metaAddress.slice(0, 42)}...`);
  console.log(`One-Time Stealth   : ${stealthPayment.stealthAddress}`);
  console.log(`View Tag           : ${stealthPayment.viewTag}`);
  console.log(
    `Key Recovered OK?  : ${recovered.stealthAddress === stealthPayment.stealthAddress}`
  );
  console.log(`\nDemo complete!\n`);
}

main().catch((err) => {
  console.error("\nDemo failed:", err.message || err);
  process.exit(1);
});
