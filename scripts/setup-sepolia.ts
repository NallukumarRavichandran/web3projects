import "dotenv/config";
import { ethers } from "ethers";
import { ensureSepoliaEnv } from "../src/envSetup.js";

async function main() {
  const setup = ensureSepoliaEnv();
  const provider = new ethers.JsonRpcProvider(setup.rpcUrl, undefined, {
    cacheTimeout: -1,
  });

  console.log(
    `\n=== Sepolia Testnet Setup (${setup.createdNew ? "Created .env with fresh test wallets" : "Loaded existing .env"}) ===`
  );
  console.log(`Relayer / Deployer : ${setup.relayerAddress}`);
  console.log(`Main Vault (Cold)  : ${setup.mainVaultAddress}`);
  console.log(`Hot Payout Wallet  : ${setup.hotAddress}`);
  console.log(`Demo Sender Wallet : ${setup.senderAddress}`);

  try {
    const [relayerBal, hotBal, senderBal] = await Promise.all([
      provider.getBalance(setup.relayerAddress),
      provider.getBalance(setup.hotAddress),
      provider.getBalance(setup.senderAddress),
    ]);
    console.log(`\nLive Sepolia Balances:`);
    console.log(`- Relayer    : ${ethers.formatEther(relayerBal)} ETH`);
    console.log(`- Hot Payout : ${ethers.formatEther(hotBal)} ETH`);
    console.log(`- Demo Sender: ${ethers.formatEther(senderBal)} ETH`);

    if (relayerBal === 0n) {
      console.log(`\nAction Needed: Send free Sepolia ETH to your Relayer address above!`);
      console.log(`Faucets:`);
      console.log(`  1. https://cloud.google.com/application/web3/faucet/ethereum/sepolia`);
      console.log(`  2. https://www.alchemy.com/faucets/ethereum-sepolia`);
      console.log(`  3. https://sepolia-faucet.pk910.de/ (no login needed)`);
      console.log(`\nOr run "npm run auto:sepolia" to wait automatically and deploy as soon as ETH arrives.\n`);
    } else {
      console.log(`\nRelayer is funded! Run:\n  npm run deploy:sepolia\n  npm run demo:sepolia\n`);
    }
  } catch (err: any) {
    console.log(`\nCould not fetch Sepolia balances right now (${err.message || err}).`);
  }
}

main();
