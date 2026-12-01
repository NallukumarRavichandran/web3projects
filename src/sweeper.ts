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

/**
 * Automated Deposit Watcher & Sweeper.
 * Watches registered counterfactual CREATE2 deposit addresses and automatically
 * deploys the ERC-1167 minimal proxy + sweeps funds to Main Vault upon arrival.
 */
export class AutoSweeper {
  private watched = new Map<string, WatchedDeposit>();
  private timer: NodeJS.Timeout | null = null;
  private isScanning = false;
  public enabled = true;

  private keyFor(network: string, salt: string, asset: string): string {
    return `${network}:${salt}:${asset}`;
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

        if (balance > 0n) {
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
