import "dotenv/config";
import { execSync, spawn } from "node:child_process";
import { ethers } from "ethers";
import { ensureSepoliaEnv } from "../src/envSetup.js";
import { createProvider, loadDeployment } from "../src/chain.js";

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function waitForFunding(
  provider: ethers.JsonRpcProvider,
  relayerAddress: string,
  minBalanceWei: bigint
) {
  let balance = await provider.getBalance(relayerAddress);
  if (balance >= minBalanceWei) {
    return balance;
  }

  console.log(`\n========================================================`);
  console.log(` Waiting for Sepolia Faucet ETH -> ${relayerAddress}`);
  console.log(`========================================================`);
  console.log(`Public faucets require a human anti-bot check / sign-in.`);
  console.log(`Send >= 0.01 Sepolia ETH to your Relayer address above via:`);
  console.log(`  1. https://cloud.google.com/application/web3/faucet/ethereum/sepolia`);
  console.log(`  2. https://www.alchemy.com/faucets/ethereum-sepolia`);
  console.log(`  3. https://sepolia-faucet.pk910.de/`);
  console.log(`\nPolling Sepolia every 5s... (leave this terminal open)`);

  while (balance < minBalanceWei) {
    await sleep(5000);
    try {
      balance = await provider.getBalance(relayerAddress);
      process.stdout.write(
        `\rCurrent Relayer balance: ${ethers.formatEther(balance)} ETH   `
      );
    } catch {
      // Transient RPC hiccup; keep polling
    }
  }
  console.log(`\nFunded! Detected ${ethers.formatEther(balance)} Sepolia ETH.\n`);
  return balance;
}

async function main() {
  const setup = ensureSepoliaEnv();
  const provider = createProvider(setup.rpcUrl);
  const minDeployBalance = ethers.parseEther("0.005");

  await waitForFunding(provider, setup.relayerAddress, minDeployBalance);

  if (!loadDeployment("sepolia")) {
    console.log(`\n[Auto-Pipeline 1/3] Deploying contracts to Sepolia...`);
    execSync("npx tsx scripts/deploy.ts --network sepolia", {
      stdio: "inherit",
    });
  } else {
    console.log(`\n[Auto-Pipeline 1/3] Using existing Sepolia deployment.`);
  }

  console.log(`\n[Auto-Pipeline 2/3] Running automated Sepolia Send/Receive/Stealth demo...`);
  execSync("npx tsx scripts/demo.ts --network sepolia", {
    stdio: "inherit",
  });

  console.log(`\n[Auto-Pipeline 3/3] Starting Auto-Sweeper & Web Dashboard...`);
  const child = spawn("npx", ["tsx", "src/server.ts"], {
    stdio: "inherit",
    shell: true,
    env: { ...process.env, NETWORK: "sepolia" },
  });
  child.on("exit", (code) => process.exit(code ?? 0));
}

main().catch((err) => {
  console.error("\nAuto-pipeline error:", err.message || err);
  process.exit(1);
});
