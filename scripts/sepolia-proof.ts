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
  predictErc1167Create2Address,
  saltFromReference,
} from "../src/chain.js";

async function main() {
  const net = getNetworkInfo("sepolia");
  const deployment = loadDeployment("sepolia");
  if (!deployment) {
    throw new Error("No Sepolia deployment found. Run npm run deploy:sepolia first.");
  }

  const provider = createProvider(net.rpcUrl);
  const wallets = getRoleWallets("sepolia", provider);
  const { relayer, hotPayout, sender } = wallets;
  const explorer = net.explorerUrl || "https://sepolia.etherscan.io";

  const dfArt = loadArtifact("DepositFactory.sol", "DepositFactory");
  const pfArt = loadArtifact("PayoutFactory.sol", "PayoutFactory");
  const ercArt = loadArtifact("MockERC20.sol", "MockERC20");

  const depositFactory = new ethers.Contract(deployment.depositFactory, dfArt.abi, relayer);
  const payoutFactory = new ethers.Contract(deployment.payoutFactory, pfArt.abi, hotPayout);
  const mockUsdcAsSender = new ethers.Contract(deployment.mockUsdc, ercArt.abi, sender);
  const mockUsdcAsHot = new ethers.Contract(deployment.mockUsdc, ercArt.abi, hotPayout);

  // Ensure Demo Sender & Hot Payout have gas + ETH for tests
  const minNeeded = ethers.parseEther("0.004");
  const topUp = ethers.parseEther("0.006");
  const fundingTxs: Record<string, string> = {};

  const senderBal = await provider.getBalance(sender.address);
  if (senderBal < minNeeded) {
    console.log("Funding Demo Sender...");
    const tx = await relayer.sendTransaction({ to: sender.address, value: topUp });
    await tx.wait();
    fundingTxs.fundDemoSender = tx.hash;
  }
  const hotBal = await provider.getBalance(hotPayout.address);
  if (hotBal < minNeeded) {
    console.log("Funding Hot Payout...");
    const tx = await relayer.sendTransaction({ to: hotPayout.address, value: topUp });
    await tx.wait();
    fundingTxs.fundHotPayout = tx.hash;
  }

  // 1. ETH Deposit + Sweep
  const ethInvoice = `sepolia-eth-${Date.now()}`;
  const ethSalt = saltFromReference(ethInvoice);
  const ethProxy = predictErc1167Create2Address(
    deployment.depositFactory,
    deployment.depositForwarder,
    ethSalt
  );
  const ethAmount = ethers.parseEther("0.001");
  const vaultEthBefore = await provider.getBalance(deployment.mainVault);

  console.log("1. Sending ETH deposit to counterfactual proxy:", ethProxy);
  const ethDepositTx = await sender.sendTransaction({ to: ethProxy, value: ethAmount });
  const ethDepositRcpt = await ethDepositTx.wait();

  console.log("2. Sweeping ETH deposit to MainVault...");
  const ethSweepTx = await depositFactory.deployAndSweepNative(ethSalt);
  const ethSweepRcpt = await ethSweepTx.wait();
  const vaultEthAfter = await provider.getBalance(deployment.mainVault);

  // 2. Outbound ETH Payout (Withdrawal) via PayoutFactory
  const ethPayoutRef = `sepolia-payout-eth-${Date.now()}`;
  const ethPayoutSalt = saltFromReference(ethPayoutRef);
  const ethPayoutRecipient = ethers.Wallet.createRandom().address;
  const ethPayoutAmount = ethers.parseEther("0.0005");
  const ethOutboundProxy: string = await payoutFactory.computeAddress(ethPayoutSalt);

  console.log("3. Sending outbound ETH payout via fresh proxy:", ethOutboundProxy);
  const ethPayoutTx = await payoutFactory.sendNativeViaFreshProxy(
    ethPayoutSalt,
    ethPayoutRecipient,
    { value: ethPayoutAmount }
  );
  const ethPayoutRcpt = await ethPayoutTx.wait();

  // 3. ERC-20 (tUSDC) Deposit + Sweep
  const tokenInvoice = `sepolia-usdc-${Date.now()}`;
  const tokenSalt = saltFromReference(tokenInvoice);
  const tokenProxy = predictErc1167Create2Address(
    deployment.depositFactory,
    deployment.depositForwarder,
    tokenSalt
  );
  const tokenAmount = 25_000_000n; // 25 tUSDC (6 decimals)
  const vaultUsdcBefore: bigint = await mockUsdcAsSender.balanceOf(deployment.mainVault);

  console.log("4. Minting & transferring 25 tUSDC to counterfactual proxy:", tokenProxy);
  const usdcMintTx = await mockUsdcAsSender.faucet(tokenAmount);
  await usdcMintTx.wait();
  const usdcTransferTx = await mockUsdcAsSender.transfer(tokenProxy, tokenAmount);
  const usdcTransferRcpt = await usdcTransferTx.wait();

  console.log("5. Sweeping tUSDC deposit to MainVault...");
  const usdcSweepTx = await depositFactory.deployAndSweepToken(tokenSalt, deployment.mockUsdc);
  const usdcSweepRcpt = await usdcSweepTx.wait();
  const vaultUsdcAfter: bigint = await mockUsdcAsSender.balanceOf(deployment.mainVault);

  // 4. Outbound ERC-20 (tUSDC) Transfer via PayoutFactory
  const tokenPayoutRef = `sepolia-payout-usdc-${Date.now()}`;
  const tokenPayoutSalt = saltFromReference(tokenPayoutRef);
  const tokenPayoutRecipient = ethers.Wallet.createRandom().address;
  const tokenPayoutAmount = 10_000_000n; // 10 tUSDC
  const tokenOutboundProxy: string = await payoutFactory.computeAddress(tokenPayoutSalt);

  console.log("6. Executing outbound 10 tUSDC payout via fresh proxy:", tokenOutboundProxy);
  const hotMintTx = await mockUsdcAsHot.faucet(tokenPayoutAmount);
  await hotMintTx.wait();
  const hotApproveTx = await mockUsdcAsHot.approve(deployment.payoutFactory, tokenPayoutAmount);
  await hotApproveTx.wait();
  const usdcPayoutTx = await payoutFactory.sendTokenViaFreshProxy(
    tokenPayoutSalt,
    deployment.mockUsdc,
    tokenPayoutRecipient,
    tokenPayoutAmount
  );
  const usdcPayoutRcpt = await usdcPayoutTx.wait();

  const proof = {
    network: "sepolia",
    chainId: 11155111,
    timestamp: new Date().toISOString(),
    deployment,
    wallets: {
      relayer: relayer.address,
      mainVault: deployment.mainVault,
      hotPayout: hotPayout.address,
      demoSender: sender.address,
    },
    fundingTxs,
    ethFlow: {
      invoiceRef: ethInvoice,
      depositProxy: ethProxy,
      depositAmountEth: "0.001",
      depositTx: ethDepositTx.hash,
      depositBlock: ethDepositRcpt?.blockNumber,
      depositExplorer: `${explorer}/tx/${ethDepositTx.hash}`,
      sweepTx: ethSweepTx.hash,
      sweepBlock: ethSweepRcpt?.blockNumber,
      sweepGasUsed: ethSweepRcpt?.gasUsed?.toString(),
      sweepExplorer: `${explorer}/tx/${ethSweepTx.hash}`,
      mainVaultEthBefore: ethers.formatEther(vaultEthBefore),
      mainVaultEthAfter: ethers.formatEther(vaultEthAfter),
      payoutRef: ethPayoutRef,
      outboundProxy: ethOutboundProxy,
      payoutRecipient: ethPayoutRecipient,
      payoutAmountEth: "0.0005",
      payoutTx: ethPayoutTx.hash,
      payoutBlock: ethPayoutRcpt?.blockNumber,
      payoutGasUsed: ethPayoutRcpt?.gasUsed?.toString(),
      payoutExplorer: `${explorer}/tx/${ethPayoutTx.hash}`,
    },
    erc20Flow: {
      tokenAddress: deployment.mockUsdc,
      tokenSymbol: "tUSDC",
      invoiceRef: tokenInvoice,
      depositProxy: tokenProxy,
      depositAmountUsdc: "25.0",
      faucetTx: usdcMintTx.hash,
      transferTx: usdcTransferTx.hash,
      transferBlock: usdcTransferRcpt?.blockNumber,
      transferExplorer: `${explorer}/tx/${usdcTransferTx.hash}`,
      sweepTx: usdcSweepTx.hash,
      sweepBlock: usdcSweepRcpt?.blockNumber,
      sweepGasUsed: usdcSweepRcpt?.gasUsed?.toString(),
      sweepExplorer: `${explorer}/tx/${usdcSweepTx.hash}`,
      mainVaultUsdcBefore: ethers.formatUnits(vaultUsdcBefore, 6),
      mainVaultUsdcAfter: ethers.formatUnits(vaultUsdcAfter, 6),
      payoutRef: tokenPayoutRef,
      outboundProxy: tokenOutboundProxy,
      payoutRecipient: tokenPayoutRecipient,
      payoutAmountUsdc: "10.0",
      hotFaucetTx: hotMintTx.hash,
      hotApproveTx: hotApproveTx.hash,
      payoutTx: usdcPayoutTx.hash,
      payoutBlock: usdcPayoutRcpt?.blockNumber,
      payoutGasUsed: usdcPayoutRcpt?.gasUsed?.toString(),
      payoutExplorer: `${explorer}/tx/${usdcPayoutTx.hash}`,
    },
  };

  const outDir = path.resolve(process.cwd(), "docs", "sepolia-proof");
  fs.mkdirSync(outDir, { recursive: true });
  fs.writeFileSync(path.join(outDir, "proof.json"), JSON.stringify(proof, null, 2));
  console.log("\nSaved proof to docs/sepolia-proof/proof.json");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
