import fs from "node:fs";
import path from "node:path";
import { ethers } from "ethers";
import {
  createProvider,
  getNetworkInfo,
  getRoleWallets,
  loadArtifact,
  loadDeployment,
  saltFromReference,
} from "./chain.js";

export interface WatchedDeposit {
  reference: string;
  salt: string;
  proxyAddress: string;
  asset: "ETH" | "USDC";
  network: "localhost" | "sepolia";
  status: "watching" | "swept";
  lastBalance: string;
  lastTxHash: string | null;
  explorerTx: string | null;
  updatedAt: string;
}

export interface AutoSweeperOptions {
  storePath?: string;
  minEthWei?: bigint;
  minUsdcUnits?: bigint;
}

/**
 * Automated Deposit Watcher & Sweeper.
 * Watches registered counterfactual CREATE2 deposit addresses, persists them across
 * restarts, enforces a minimum sweep threshold to avoid dust gas waste, and
 * automatically deploys the ERC-1167 proxy + sweeps to Main Vault upon arrival.
 */
export class AutoSweeper {
  private watched = new Map<string, WatchedDeposit>();
  private timer: NodeJS.Timeout | null = null;
  private isScanning = false;
  private readonly storePath: string;
  private readonly minEthOverride?: bigint;
  private readonly minUsdcOverride?: bigint;
  public enabled = true;

  constructor(options: AutoSweeperOptions = {}) {
    this.storePath =
      options.storePath ||
      path.resolve(process.cwd(), "deployments", "watched.json");
    this.minEthOverride = options.minEthWei;
    this.minUsdcOverride = options.minUsdcUnits;
    this.loadFromDisk();
  }

  private keyFor(network: string, salt: string, asset: string): string {
    return `${network}:${salt}:${asset}`;
  }

  private getMinThreshold(network: "localhost" | "sepolia", asset: "ETH" | "USDC"): bigint {
    if (asset === "USDC") {
      if (this.minUsdcOverride !== undefined) return this.minUsdcOverride;
      if (network === "localhost") return 1n;
      const envVal = process.env.MIN_SWEEP_USDC || "0.1";
      return ethers.parseUnits(envVal, 6);
    }
    if (this.minEthOverride !== undefined) return this.minEthOverride;
    if (network === "localhost") return 1n;
    const envVal = process.env.MIN_SWEEP_ETH || "0.0001";
    return ethers.parseEther(envVal);
  }

  private loadFromDisk(): void {
    try {
      if (!fs.existsSync(this.storePath)) return;
      const raw = JSON.parse(fs.readFileSync(this.storePath, "utf8")) as WatchedDeposit[];
      for (const item of raw) {
        this.watched.set(this.keyFor(item.network, item.salt, item.asset), item);
      }
    } catch {
      // Ignore corrupt watchlist cache and start fresh
    }
  }

  private saveToDisk(): void {
    try {
      fs.mkdirSync(path.dirname(this.storePath), { recursive: true });
      fs.writeFileSync(
        this.storePath,
        JSON.stringify(Array.from(this.watched.values()), null, 2)
      );
    } catch (err: any) {
      console.error("[AutoSweeper] Failed to persist watchlist:", err.message || err);
    }
  }

  public watch(params: {
    reference: string;
    proxyAddress: string;
    asset: "ETH" | "USDC";
    network: "localhost" | "sepolia";
  }): WatchedDeposit {
    const salt = saltFromReference(params.reference);
    const key = this.keyFor(params.network, salt, params.asset);
    const existing = this.watched.get(key);
    if (existing) {
      return existing;
    }

    const entry: WatchedDeposit = {
      reference: params.reference,
      salt,
      proxyAddress: params.proxyAddress,
      asset: params.asset,
      network: params.network,
      status: "watching",
      lastBalance: "0",
      lastTxHash: null,
      explorerTx: null,
      updatedAt: new Date().toISOString(),
    };
    this.watched.set(key, entry);
    this.saveToDisk();
    return entry;
  }

  public list(network?: string): WatchedDeposit[] {
    const all = Array.from(this.watched.values());
    if (!network) return all.reverse();
    return all.filter((w) => w.network === network).reverse();
  }

  public async scanAndSweepOnce(): Promise<WatchedDeposit[]> {
    if (!this.enabled || this.isScanning || this.watched.size === 0) {
      return [];
    }
    this.isScanning = true;
    const sweptNow: WatchedDeposit[] = [];

    try {
      let dirty = false;
      for (const entry of this.watched.values()) {
        const net = getNetworkInfo(entry.network);
        const deployment = loadDeployment(net.name);
        if (!deployment) continue;

        const provider = createProvider(net.rpcUrl);
        const wallets = getRoleWallets(net.name, provider);
        const relayer = wallets.relayer;
        const dfArt = loadArtifact("DepositFactory.sol", "DepositFactory");
        const ercArt = loadArtifact("MockERC20.sol", "MockERC20");

        const depositFactory = new ethers.Contract(
          deployment.depositFactory,
          dfArt.abi,
          relayer
        );
        const mockUsdc = new ethers.Contract(
          deployment.mockUsdc,
          ercArt.abi,
          provider
        );

        const balance =
          entry.asset === "USDC"
            ? ((await mockUsdc.balanceOf(entry.proxyAddress)) as bigint)
            : await provider.getBalance(entry.proxyAddress);

        entry.lastBalance =
          entry.asset === "USDC"
            ? ethers.formatUnits(balance, 6)
            : ethers.formatEther(balance);
        entry.updatedAt = new Date().toISOString();
        dirty = true;

        const minRequired = this.getMinThreshold(entry.network, entry.asset);
        if (balance >= minRequired && balance > 0n) {
          const tx =
            entry.asset === "USDC"
              ? await depositFactory.deployAndSweepToken(
                  entry.salt,
                  deployment.mockUsdc
                )
              : await depositFactory.deployAndSweepNative(entry.salt);
          await tx.wait();

          entry.status = "swept";
          entry.lastTxHash = tx.hash;
          entry.explorerTx = net.explorerUrl
            ? `${net.explorerUrl}/tx/${tx.hash}`
            : null;
          entry.lastBalance = "0";
          entry.updatedAt = new Date().toISOString();
          sweptNow.push({ ...entry });
        }
      }
      if (dirty) this.saveToDisk();
    } catch (err: any) {
      console.error("[AutoSweeper] Scan error:", err.message || err);
    } finally {
      this.isScanning = false;
    }

    return sweptNow;
  }

  public start(intervalMs = 6000): void {
    if (this.timer) return;
    this.timer = setInterval(() => {
      void this.scanAndSweepOnce();
    }, intervalMs);
  }

  public stop(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }
}
