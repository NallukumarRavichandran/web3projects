import fs from "node:fs";
import path from "node:path";
import { ethers } from "ethers";

export interface DeploymentInfo {
  network: string;
  chainId: number;
  deployedAt: string;
  deployer: string;
  mainVault: string;
  depositForwarder: string;
  depositFactory: string;
  payoutFactory: string;
  mockUsdc: string;
}

export interface NetworkInfo {
  name: "localhost" | "sepolia";
  chainId: number;
  rpcUrl: string;
  explorerUrl: string | null;
}

export function getNetworkInfo(networkArg?: string): NetworkInfo {
  const name =
    networkArg === "sepolia" ||
    (!networkArg && process.env.NETWORK === "sepolia")
      ? "sepolia"
      : "localhost";

  if (name === "sepolia") {
    return {
      name: "sepolia",
      chainId: 11155111,
      rpcUrl:
        process.env.SEPOLIA_RPC_URL ||
        "https://ethereum-sepolia-rpc.publicnode.com",
      explorerUrl: "https://sepolia.etherscan.io",
    };
  }

  return {
    name: "localhost",
    chainId: 31337,
    rpcUrl: process.env.LOCAL_RPC_URL || "http://127.0.0.1:8545",
    explorerUrl: null,
  };
}

export function createProvider(rpcUrl: string): ethers.JsonRpcProvider {
  return new ethers.JsonRpcProvider(rpcUrl, undefined, { cacheTimeout: -1 });
}

export function loadArtifact(contractPath: string, contractName: string) {
  const fullPath = path.resolve(
    process.cwd(),
    "artifacts",
    "contracts",
    contractPath,
    `${contractName}.json`
  );
  if (!fs.existsSync(fullPath)) {
    throw new Error(
      `Artifact not found at ${fullPath}. Run "npm run compile" first.`
    );
  }
  return JSON.parse(fs.readFileSync(fullPath, "utf8")) as {
    abi: ethers.InterfaceAbi;
    bytecode: string;
  };
}

export function saltFromReference(
  reference: string,
  secretOverride?: string
): string {
  const trimmed = reference.trim();
  if (/^0x[0-9a-fA-F]{64}$/.test(trimmed)) {
    return trimmed;
  }
  const secret =
    secretOverride !== undefined ? secretOverride : process.env.SALT_SECRET || "";
  const preimage = secret ? `${secret}:${trimmed}` : trimmed;
  return ethers.keccak256(ethers.toUtf8Bytes(preimage));
}

/**
 * Pure off-chain ERC-1167 + CREATE2 address derivation (matches OpenZeppelin Clones).
 */
export function predictErc1167Create2Address(
  factoryAddress: string,
  implementationAddress: string,
  salt: string
): string {
  const impl = implementationAddress.toLowerCase().replace(/^0x/, "");
  const initCode =
    "0x3d602d80600a3d3981f3363d3d373d3d3d363d73" +
    impl +
    "5af43d82803e903d91602b57fd5bf3";
  return ethers.getCreate2Address(
    factoryAddress,
    salt,
    ethers.keccak256(initCode)
  );
}

export function getDeploymentPath(networkName: string): string {
  return path.resolve(process.cwd(), "deployments", `${networkName}.json`);
}

export function saveDeployment(info: DeploymentInfo): void {
  const filePath = getDeploymentPath(info.network);
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, JSON.stringify(info, null, 2));
}

export function loadDeployment(networkName: string): DeploymentInfo | null {
  const filePath = getDeploymentPath(networkName);
  if (!fs.existsSync(filePath)) return null;
  return JSON.parse(fs.readFileSync(filePath, "utf8")) as DeploymentInfo;
}

export interface RoleWallets {
  relayer: ethers.Wallet;
  mainVaultAddress: string;
  hotPayout: ethers.Wallet;
  sender: ethers.Wallet;
  defaultRecipient: string;
}

const HARDHAT_LOCAL = {
  relayerKey:
    "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80",
  mainVault: "0x70997970C51812dc3A010C7d01b50e0d17dc79C8",
  hotPayoutKey:
    "0x5de4111afa1a4b94908f83103eb1f1706367c2e68ca870fc3fb9a804cdab365a",
  senderKey:
    "0x7c852118294e51e653712a81e05800f419141751be58f605c371e15141b007a6",
  recipient: "0x15d34AAf54267DB7D7c367839AAf71A00a2C6A65",
};

/**
 * Resolves role wallets cleanly per network so Sepolia .env keys never break
 * pre-funded local Hardhat node runs.
 */
export function getRoleWallets(
  networkName: "localhost" | "sepolia",
  provider: ethers.Provider
): RoleWallets {
  if (networkName === "localhost") {
    return {
      relayer: new ethers.Wallet(HARDHAT_LOCAL.relayerKey, provider),
      mainVaultAddress: HARDHAT_LOCAL.mainVault,
      hotPayout: new ethers.Wallet(HARDHAT_LOCAL.hotPayoutKey, provider),
      sender: new ethers.Wallet(HARDHAT_LOCAL.senderKey, provider),
      defaultRecipient: HARDHAT_LOCAL.recipient,
    };
  }

  const relayerKey = process.env.RELAYER_PRIVATE_KEY || "";
  if (!relayerKey) {
    throw new Error(
      "Missing RELAYER_PRIVATE_KEY in .env for Sepolia. Run \"npm run setup:sepolia\" first."
    );
  }
  const mainVaultAddress = process.env.MAIN_VAULT_ADDRESS || "";
  if (!mainVaultAddress || !ethers.isAddress(mainVaultAddress)) {
    throw new Error(
      "Missing or invalid MAIN_VAULT_ADDRESS in .env for Sepolia. Run \"npm run setup:sepolia\" first."
    );
  }
  const hotKey = process.env.HOT_PAYOUT_PRIVATE_KEY || relayerKey;
  const senderKey = process.env.DEMO_SENDER_PRIVATE_KEY || relayerKey;
  const sender = new ethers.Wallet(senderKey, provider);

  return {
    relayer: new ethers.Wallet(relayerKey, provider),
    mainVaultAddress,
    hotPayout: new ethers.Wallet(hotKey, provider),
    sender,
    defaultRecipient: sender.address,
  };
}

export function parseCliNetworkArg(argv = process.argv.slice(2)): string | undefined {
  const idx = argv.indexOf("--network");
  if (idx !== -1 && argv[idx + 1]) {
    return argv[idx + 1];
  }
  return undefined;
}
