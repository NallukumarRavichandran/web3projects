import fs from "node:fs";
import path from "node:path";
import { ethers } from "ethers";

export interface SepoliaWalletSetup {
  createdNew: boolean;
  rpcUrl: string;
  relayerKey: string;
  relayerAddress: string;
  mainVaultAddress: string;
  hotKey: string;
  hotAddress: string;
  senderKey: string;
  senderAddress: string;
}

export interface SepoliaEnvOverrides {
  rpcUrl?: string;
  relayerPrivateKey?: string;
  mainVaultAddress?: string;
  hotPayoutPrivateKey?: string;
  demoSenderPrivateKey?: string;
}

function upsertEnvValue(content: string, key: string, value: string): string {
  const regex = new RegExp(`^${key}=.*$`, "m");
  if (regex.test(content)) {
    return content.replace(regex, `${key}=${value}`);
  }
  return `${content.trimEnd()}\n${key}=${value}\n`;
}

function normalizePrivateKey(raw: string, label: string): string {
  const trimmed = raw.trim();
  const prefixed = trimmed.startsWith("0x") ? trimmed : `0x${trimmed}`;
  try {
    new ethers.Wallet(prefixed);
    return prefixed;
  } catch {
    throw new Error(`Invalid private key for ${label}`);
  }
}

/**
 * Ensures `.env` exists and has valid test-only Sepolia wallet keys/addresses,
 * optionally applying user-supplied overrides from the Web UI.
 * Syncs updated values into `process.env` so running servers pick them up immediately.
 */
export function ensureSepoliaEnv(
  overrides: SepoliaEnvOverrides = {}
): SepoliaWalletSetup {
  const envPath = path.resolve(process.cwd(), ".env");
  const examplePath = path.resolve(process.cwd(), ".env.example");

  let content = fs.existsSync(envPath)
    ? fs.readFileSync(envPath, "utf8")
    : fs.readFileSync(examplePath, "utf8");

  const readVal = (key: string) => {
    const match = content.match(new RegExp(`^${key}=(.*)$`, "m"));
    return match ? match[1].trim() : "";
  };

  let relayerKey = readVal("RELAYER_PRIVATE_KEY");
  let mainVaultAddress = readVal("MAIN_VAULT_ADDRESS");
  let hotKey = readVal("HOT_PAYOUT_PRIVATE_KEY");
  let senderKey = readVal("DEMO_SENDER_PRIVATE_KEY");
  let saltSecret = readVal("SALT_SECRET");
  let rpcUrl =
    readVal("SEPOLIA_RPC_URL") ||
    "https://ethereum-sepolia-rpc.publicnode.com";
  let createdNew = false;

  if (overrides.rpcUrl?.trim()) {
    rpcUrl = overrides.rpcUrl.trim();
    content = upsertEnvValue(content, "SEPOLIA_RPC_URL", rpcUrl);
  }
  if (overrides.relayerPrivateKey?.trim()) {
    relayerKey = normalizePrivateKey(
      overrides.relayerPrivateKey,
      "RELAYER_PRIVATE_KEY"
    );
    content = upsertEnvValue(content, "RELAYER_PRIVATE_KEY", relayerKey);
  }
  if (overrides.mainVaultAddress?.trim()) {
    const addr = overrides.mainVaultAddress.trim();
    if (!ethers.isAddress(addr)) {
      throw new Error("Invalid MAIN_VAULT_ADDRESS");
    }
    mainVaultAddress = ethers.getAddress(addr);
    content = upsertEnvValue(content, "MAIN_VAULT_ADDRESS", mainVaultAddress);
  }
  if (overrides.hotPayoutPrivateKey?.trim()) {
    hotKey = normalizePrivateKey(
      overrides.hotPayoutPrivateKey,
      "HOT_PAYOUT_PRIVATE_KEY"
    );
    content = upsertEnvValue(content, "HOT_PAYOUT_PRIVATE_KEY", hotKey);
  }
  if (overrides.demoSenderPrivateKey?.trim()) {
    senderKey = normalizePrivateKey(
      overrides.demoSenderPrivateKey,
      "DEMO_SENDER_PRIVATE_KEY"
    );
    content = upsertEnvValue(content, "DEMO_SENDER_PRIVATE_KEY", senderKey);
  }

  if (!relayerKey) {
    relayerKey = ethers.Wallet.createRandom().privateKey;
    content = upsertEnvValue(content, "RELAYER_PRIVATE_KEY", relayerKey);
    createdNew = true;
  }
  if (!mainVaultAddress) {
    const vaultWallet = ethers.Wallet.createRandom();
    mainVaultAddress = vaultWallet.address;
    content = upsertEnvValue(content, "MAIN_VAULT_ADDRESS", mainVaultAddress);
    content += `\n# Generated Main Vault Private Key (keep separate/cold): ${vaultWallet.privateKey}\n`;
    createdNew = true;
  }
  if (!hotKey) {
    hotKey = ethers.Wallet.createRandom().privateKey;
    content = upsertEnvValue(content, "HOT_PAYOUT_PRIVATE_KEY", hotKey);
    createdNew = true;
  }
  if (!senderKey) {
    senderKey = ethers.Wallet.createRandom().privateKey;
    content = upsertEnvValue(content, "DEMO_SENDER_PRIVATE_KEY", senderKey);
    createdNew = true;
  }
  if (!saltSecret) {
    saltSecret = ethers.hexlify(ethers.randomBytes(16));
    content = upsertEnvValue(content, "SALT_SECRET", saltSecret);
    createdNew = true;
  }

  content = upsertEnvValue(content, "NETWORK", "sepolia");
  fs.writeFileSync(envPath, content);

  // Sync into current process.env immediately
  process.env.NETWORK = "sepolia";
  process.env.SEPOLIA_RPC_URL = rpcUrl;
  process.env.RELAYER_PRIVATE_KEY = relayerKey;
  process.env.MAIN_VAULT_ADDRESS = mainVaultAddress;
  process.env.HOT_PAYOUT_PRIVATE_KEY = hotKey;
  process.env.DEMO_SENDER_PRIVATE_KEY = senderKey;
  process.env.SALT_SECRET = saltSecret;

  return {
    createdNew,
    rpcUrl,
    relayerKey,
    relayerAddress: new ethers.Wallet(relayerKey).address,
    mainVaultAddress,
    hotKey,
    hotAddress: new ethers.Wallet(hotKey).address,
    senderKey,
    senderAddress: new ethers.Wallet(senderKey).address,
  };
}

export function getExistingSepoliaAddresses(): {
  configured: boolean;
  rpcUrl: string;
  relayerAddress: string | null;
  mainVaultAddress: string | null;
  hotAddress: string | null;
  senderAddress: string | null;
} {
  const rpcUrl =
    process.env.SEPOLIA_RPC_URL ||
    "https://ethereum-sepolia-rpc.publicnode.com";
  const relayerKey = process.env.RELAYER_PRIVATE_KEY || "";
  const mainVault = process.env.MAIN_VAULT_ADDRESS || "";
  const hotKey = process.env.HOT_PAYOUT_PRIVATE_KEY || "";
  const senderKey = process.env.DEMO_SENDER_PRIVATE_KEY || "";

  const safeAddr = (k: string) => {
    try {
      return k ? new ethers.Wallet(k).address : null;
    } catch {
      return null;
    }
  };

  const relayerAddress = safeAddr(relayerKey);
  const mainVaultAddress = ethers.isAddress(mainVault) ? mainVault : null;

  return {
    configured: Boolean(relayerAddress && mainVaultAddress),
    rpcUrl,
    relayerAddress,
    mainVaultAddress,
    hotAddress: safeAddr(hotKey) || relayerAddress,
    senderAddress: safeAddr(senderKey) || relayerAddress,
  };
}
