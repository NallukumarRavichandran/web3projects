import "dotenv/config";
import { ethers } from "ethers";
import {
  createProvider,
  getNetworkInfo,
  getRoleWallets,
  parseCliNetworkArg,
} from "../src/chain.js";
import { deployAllContracts } from "../src/deployer.js";

async function main() {
  const net = getNetworkInfo(parseCliNetworkArg());
  const provider = createProvider(net.rpcUrl);
  const wallets = getRoleWallets(net.name, provider);
  const balance = await provider.getBalance(wallets.relayer.address);

  console.log(`\n=== Deploying to ${net.name} (chainId ${net.chainId}) ===`);
  console.log(`Deployer / Relayer : ${wallets.relayer.address}`);
  console.log(`Deployer Balance   : ${ethers.formatEther(balance)} ETH`);
  console.log(`Main Vault Target  : ${wallets.mainVaultAddress}`);
  console.log(`Hot Payout Wallet  : ${wallets.hotPayout.address}\n`);

  const info = await deployAllContracts(net.name, (step) => console.log(step));

  console.log("\n=== Deployment Saved! ===");
  console.log(`DepositForwarder: ${info.depositForwarder}`);
  console.log(`DepositFactory  : ${info.depositFactory}`);
  console.log(`PayoutFactory   : ${info.payoutFactory}`);
  console.log(`MockERC20 tUSDC : ${info.mockUsdc}`);
  if (net.explorerUrl) {
    console.log(`\nExplorer Links:`);
    console.log(`DepositFactory : ${net.explorerUrl}/address/${info.depositFactory}`);
    console.log(`PayoutFactory  : ${net.explorerUrl}/address/${info.payoutFactory}`);
    console.log(`MockERC20      : ${net.explorerUrl}/address/${info.mockUsdc}`);
  }
  console.log();
}

main().catch((err) => {
  console.error("\nDeployment failed:", err.message || err);
  process.exit(1);
});
