import "dotenv/config";
import fs from "node:fs";
import path from "node:path";
import { ethers } from "ethers";
import {
  createProvider,
  getNetworkInfo,
  getRoleWallets,
  loadArtifact,
  loadDeployment,
  saveDeployment,
  saltFromReference,
} from "../src/chain.js";
import {
  deriveStealthAddress,
  generateStealthMetaKeys,
  recoverStealthPrivateKey,
} from "../src/stealth.js";

async function main() {
  const net = getNetworkInfo("sepolia");
  const deployment = loadDeployment("sepolia");
  if (!deployment) {
    throw new Error("No Sepolia deployment found.");
  }

  const provider = createProvider(net.rpcUrl);
  const { relayer, sender } = getRoleWallets("sepolia", provider);
  const explorer = net.explorerUrl || "https://sepolia.etherscan.io";

  let stealthForwarder = deployment.stealthDepositForwarder;
  let stealthFactory = deployment.stealthDepositFactory;

  if (!stealthForwarder || !stealthFactory) {
    console.log("Deploying StealthDepositForwarder...");
    const implArt = loadArtifact("StealthDepositForwarder.sol", "StealthDepositForwarder");
    const implF = new ethers.ContractFactory(implArt.abi, implArt.bytecode, relayer);
    const implC = await implF.deploy();
    await implC.waitForDeployment();
    stealthForwarder = await implC.getAddress();

    console.log("Deploying StealthDepositFactory...");
    const facArt = loadArtifact("StealthDepositFactory.sol", "StealthDepositFactory");
    const facF = new ethers.ContractFactory(facArt.abi, facArt.bytecode, relayer);
    const facC = await facF.deploy(stealthForwarder);
    await facC.waitForDeployment();
    stealthFactory = await facC.getAddress();

    saveDeployment({
      ...deployment,
      stealthDepositForwarder: stealthForwarder,
      stealthDepositFactory: stealthFactory,
    });
    console.log("Updated deployments/sepolia.json with StealthDepositFactory:", stealthFactory);
  }

  const sdfArt = loadArtifact("StealthDepositFactory.sol", "StealthDepositFactory");
  const sdf = new ethers.Contract(stealthFactory, sdfArt.abi, relayer);

  // Master stealth meta-address (kept off-chain; never appears on Etherscan)
  const masterMeta = generateStealthMetaKeys();

  const amountWei = ethers.parseEther("0.0005");
  const spendWei = ethers.parseEther("0.0002");

  // Payment 1
  const ref1 = `stealth-pay-1-${Date.now()}`;
  const order1 = saltFromReference(ref1);
  const s1 = deriveStealthAddress(masterMeta.spendingPublicKey, masterMeta.viewingPublicKey);
  const p1: string = await sdf.computeAddress(order1, s1.stealthAddress);

  console.log("Payment 1 Deposit ->", p1, "(stealth target:", s1.stealthAddress, ")");
  const dep1Tx = await sender.sendTransaction({ to: p1, value: amountWei });
  const dep1Rcpt = await dep1Tx.wait();
  const sweep1Tx = await sdf.deployAndSweepNative(order1, s1.stealthAddress);
  const sweep1Rcpt = await sweep1Tx.wait();

  // Payment 2
  const ref2 = `stealth-pay-2-${Date.now()}`;
  const order2 = saltFromReference(ref2);
  const s2 = deriveStealthAddress(masterMeta.spendingPublicKey, masterMeta.viewingPublicKey);
  const p2: string = await sdf.computeAddress(order2, s2.stealthAddress);

  console.log("Payment 2 Deposit ->", p2, "(stealth target:", s2.stealthAddress, ")");
  const dep2Tx = await sender.sendTransaction({ to: p2, value: amountWei });
  const dep2Rcpt = await dep2Tx.wait();
  const sweep2Tx = await sdf.deployAndSweepNative(order2, s2.stealthAddress);
  const sweep2Rcpt = await sweep2Tx.wait();

  // Master wallet recovers S1 private key off-chain and spends directly from S1 (no consolidation)
  const rec1 = recoverStealthPrivateKey(
    masterMeta.spendingPrivateKey,
    masterMeta.viewingPrivateKey,
    s1.ephemeralPublicKey
  );
  const s1Wallet = new ethers.Wallet(rec1.stealthPrivateKey, provider);
  const externalRecipient = ethers.Wallet.createRandom().address;
  console.log("Spending from recovered stealth S1 ->", externalRecipient);
  const spendTx = await s1Wallet.sendTransaction({ to: externalRecipient, value: spendWei });
  const spendRcpt = await spendTx.wait();

  const proof = {
    network: "sepolia",
    chainId: 11155111,
    timestamp: new Date().toISOString(),
    stealthDepositForwarder: stealthForwarder,
    stealthDepositFactory: stealthFactory,
    metaAddress: masterMeta.metaAddress,
    payment1: {
      ref: ref1,
      depositProxy: p1,
      stealthAddress: s1.stealthAddress,
      ephemeralPublicKey: s1.ephemeralPublicKey,
      viewTag: s1.viewTag,
      depositTx: dep1Tx.hash,
      depositBlock: dep1Rcpt?.blockNumber,
      depositExplorer: `${explorer}/tx/${dep1Tx.hash}`,
      sweepTx: sweep1Tx.hash,
      sweepBlock: sweep1Rcpt?.blockNumber,
      sweepGasUsed: sweep1Rcpt?.gasUsed?.toString(),
      sweepExplorer: `${explorer}/tx/${sweep1Tx.hash}`,
    },
    payment2: {
      ref: ref2,
      depositProxy: p2,
      stealthAddress: s2.stealthAddress,
      ephemeralPublicKey: s2.ephemeralPublicKey,
      viewTag: s2.viewTag,
      depositTx: dep2Tx.hash,
      depositBlock: dep2Rcpt?.blockNumber,
      depositExplorer: `${explorer}/tx/${dep2Tx.hash}`,
      sweepTx: sweep2Tx.hash,
      sweepBlock: sweep2Rcpt?.blockNumber,
      sweepGasUsed: sweep2Rcpt?.gasUsed?.toString(),
      sweepExplorer: `${explorer}/tx/${sweep2Tx.hash}`,
    },
    stealthSpendFromS1: {
      fromStealth: rec1.stealthAddress,
      toRecipient: externalRecipient,
      amountEth: "0.0002",
      spendTx: spendTx.hash,
      spendBlock: spendRcpt?.blockNumber,
      spendExplorer: `${explorer}/tx/${spendTx.hash}`,
    },
  };

  const outDir = path.resolve(process.cwd(), "docs", "sepolia-proof");
  fs.mkdirSync(outDir, { recursive: true });
  fs.writeFileSync(path.join(outDir, "stealth-proof.json"), JSON.stringify(proof, null, 2));
  console.log("\nSaved stealth proof to docs/sepolia-proof/stealth-proof.json");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
