import "dotenv/config";
import express from "express";
import fs from "node:fs";
import path from "node:path";
import { ethers } from "ethers";
import {
  createProvider,
  DeploymentInfo,
  getNetworkInfo,
  getRoleWallets,
  loadArtifact,
  loadDeployment,
  NetworkInfo,
  predictErc1167Create2Address,
  saltFromReference,
} from "./chain.js";
import {
  deriveStealthAddress,
  generateStealthMetaKeys,
  recoverStealthPrivateKey,
} from "./stealth.js";
import { AutoSweeper } from "./sweeper.js";
import { deployAllContracts } from "./deployer.js";
import {
  ensureSepoliaEnv,
  getExistingSepoliaAddresses,
  SepoliaEnvOverrides,
} from "./envSetup.js";

const sweeper = new AutoSweeper();
sweeper.start(6000);

// Master stealth meta-keys held in memory for stealth-routed deposit proxies (never exposed over HTTP)
const masterStealthMeta = generateStealthMetaKeys();
const stealthOrderStore = new Map<
  string,
  {
    reference: string;
    orderSalt: string;
    depositProxy: string;
    stealthAddress: string;
    ephemeralPublicKey: string;
    viewTag: string;
    network: string;
  }
>();

interface RuntimeContext {
  net: NetworkInfo;
  deployment: DeploymentInfo;
  provider: ethers.JsonRpcProvider;
  relayer: ethers.Wallet;
  hotPayout: ethers.Wallet;
  sender: ethers.Wallet;
  defaultRecipient: string;
  depositFactory: ethers.Contract;
  payoutFactory: ethers.Contract;
  mockUsdc: ethers.Contract;
}

function getRuntime(requestedNetwork?: string): RuntimeContext {
  const net = getNetworkInfo(requestedNetwork);
  const deployment = loadDeployment(net.name);
  if (!deployment) {
    throw new Error(
      `No deployment found for "${net.name}". Run "npm run deploy:${net.name === "sepolia" ? "sepolia" : "local"}" first.`
    );
  }

  const provider = createProvider(net.rpcUrl);
  const wallets = getRoleWallets(net.name, provider);
  const relayer = wallets.relayer;
  const hotPayout = wallets.hotPayout;
  const sender = wallets.sender;

  const dfArt = loadArtifact("DepositFactory.sol", "DepositFactory");
  const pfArt = loadArtifact("PayoutFactory.sol", "PayoutFactory");
  const ercArt = loadArtifact("MockERC20.sol", "MockERC20");

  return {
    net,
    deployment,
    provider,
    relayer,
    hotPayout,
    sender,
    defaultRecipient: wallets.defaultRecipient,
    depositFactory: new ethers.Contract(
      deployment.depositFactory,
      dfArt.abi,
      relayer
    ),
    payoutFactory: new ethers.Contract(
      deployment.payoutFactory,
      pfArt.abi,
      hotPayout
    ),
    mockUsdc: new ethers.Contract(deployment.mockUsdc, ercArt.abi, sender),
  };
}

const app = express();
app.use(express.json());
app.use(express.static(path.resolve(process.cwd(), "public")));
app.use(
  "/proof",
  express.static(path.resolve(process.cwd(), "docs", "sepolia-proof"))
);

app.get("/api/reports/summary", (_req, res) => {
  try {
    const proofDir = path.resolve(process.cwd(), "docs", "sepolia-proof");
    const readJsonIfExists = (file: string) => {
      const full = path.join(proofDir, file);
      return fs.existsSync(full)
        ? JSON.parse(fs.readFileSync(full, "utf8"))
        : null;
    };

    const stealthProof = readJsonIfExists("stealth-proof.json");
    const baseProof = readJsonIfExists("proof.json");

    res.json({
      ok: true,
      explorerUrl: "https://sepolia.etherscan.io",
      stealthProof,
      baseProof,
      screenshots: [
        {
          title: "1. Coinbase Wallet — Testnets Enabled",
          caption: "Developer settings with Sepolia Testnets toggled ON before sending.",
          src: "/proof/11b-coinbase-testnets-enabled.png",
        },
        {
          title: "2. Coinbase Wallet — Deposit to Fresh Proxy P",
          caption: "Sending 0.00000601 ETH from 0x82BA...09A4 to 0xE697...88d0 on Sepolia.",
          src: "/proof/12-coinbase-wallet-send.png",
        },
        {
          title: "3. Sepolia Etherscan — Atomic Proxy Sweep (P → S)",
          caption: "StealthDepositFactory deploys minimal proxy 0xE697...88d0 and sweeps to S (0x37c2...8970).",
          src: "/proof/13-stealth-sweep-from-coinbase-proxy.jpg",
        },
        {
          title: "4. Sepolia Etherscan — Direct Outbound Spend from S",
          caption: "Recovered stealth key signs direct transfer of 0.000002 ETH to 0xa8c5...aa0a (no PayoutFactory).",
          src: "/proof/14-direct-stealth-spend.jpg",
        },
        {
          title: "5. Sepolia Etherscan — Remaining Balance at S",
          caption: "0.00000400946888018 ETH stays at S (0x37c2...8970) without consolidating into a master wallet.",
          src: "/proof/15-stealth-address-remaining-balance.jpg",
        },
      ],
      tests: {
        suite: "test/ProxyPrivacy.test.ts",
        passing: 11,
        total: 11,
        cases: [
          "Receive Flow: predicts zero-gas CREATE2 address, receives ETH before deploy, and sweeps to Main Vault",
          "Receive Flow (ERC-20): sweeps MockERC20 tokens from counterfactual address",
          "Generates completely distinct addresses for every invoice salt",
          "Send Flow: dispatches outbound ETH & ERC-20 via fresh one-time proxy without touching Main Vault",
          "Stealth Address (ERC-5564): derives unlinkable one-time address and recovers spending key",
          "Stealth Address (ERC-5564): interoperates bidirectionally with @scopelift/stealth-address-sdk (Scheme ID 1)",
          "Security: unauthorized sweeping & direct proxy calls cannot redirect funds",
          "Security: salt reuse, relayer management, and direct PayoutProxy calls",
          "Security: handles failed ETH transfers, zero-value guards, and false-returning ERC-20s",
          "Security: getExistingSepoliaAddresses never exposes private keys",
          "StealthDepositFactory: per-payment fresh stealth + CREATE2 proxy, immutable destination, and key recovery spend",
        ],
      },
    });
  } catch (err: any) {
    res.status(500).json({ ok: false, error: err.message || String(err) });
  }
});

app.get("/api/status", async (req, res) => {
  try {
    const netParam =
      typeof req.query.network === "string" ? req.query.network : undefined;
    const ctx = getRuntime(netParam);

    const [vaultEth, hotEth, relayerEth, senderEth, vaultUsdc, hotUsdc, senderUsdc] =
      await Promise.all([
        ctx.provider.getBalance(ctx.deployment.mainVault),
        ctx.provider.getBalance(ctx.hotPayout.address),
        ctx.provider.getBalance(ctx.relayer.address),
        ctx.provider.getBalance(ctx.sender.address),
        ctx.mockUsdc.balanceOf(ctx.deployment.mainVault),
        ctx.mockUsdc.balanceOf(ctx.hotPayout.address),
        ctx.mockUsdc.balanceOf(ctx.sender.address),
      ]);

    res.json({
      ok: true,
      network: ctx.net,
      deployment: ctx.deployment,
      wallets: {
        mainVault: {
          address: ctx.deployment.mainVault,
          eth: ethers.formatEther(vaultEth),
          usdc: ethers.formatUnits(vaultUsdc, 6),
        },
        hotPayout: {
          address: ctx.hotPayout.address,
          eth: ethers.formatEther(hotEth),
          usdc: ethers.formatUnits(hotUsdc, 6),
        },
        relayer: {
          address: ctx.relayer.address,
          eth: ethers.formatEther(relayerEth),
        },
        demoSender: {
          address: ctx.sender.address,
          eth: ethers.formatEther(senderEth),
          usdc: ethers.formatUnits(senderUsdc, 6),
        },
        defaultRecipient: ctx.defaultRecipient,
      },
    });
  } catch (err: any) {
    res.status(400).json({ ok: false, error: err.message || String(err) });
  }
});

app.post("/api/receive/compute", async (req, res) => {
  try {
    const { reference, network } = req.body as {
      reference?: string;
      network?: string;
    };
    if (!reference?.trim()) {
      return res.status(400).json({ ok: false, error: "reference is required" });
    }
    const ctx = getRuntime(network);
    const salt = saltFromReference(reference);
    const offchainAddress = predictErc1167Create2Address(
      ctx.deployment.depositFactory,
      ctx.deployment.depositForwarder,
      salt
    );
    const onchainAddress: string = await ctx.depositFactory.computeAddress(salt);
    const [ethBal, usdcBal, code] = await Promise.all([
      ctx.provider.getBalance(onchainAddress),
      ctx.mockUsdc.balanceOf(onchainAddress),
      ctx.provider.getCode(onchainAddress),
    ]);

    res.json({
      ok: true,
      reference,
      salt,
      depositAddress: onchainAddress,
      offchainMatchesOnchain:
        offchainAddress.toLowerCase() === onchainAddress.toLowerCase(),
      isDeployed: code !== "0x",
      ethBalance: ethers.formatEther(ethBal),
      usdcBalance: ethers.formatUnits(usdcBal, 6),
    });
  } catch (err: any) {
    res.status(400).json({ ok: false, error: err.message || String(err) });
  }
});

app.post("/api/receive/fund", async (req, res) => {
  try {
    const { reference, amount, asset, network } = req.body as {
      reference?: string;
      amount?: string;
      asset?: "ETH" | "USDC";
      network?: string;
    };
    if (!reference?.trim()) {
      return res.status(400).json({ ok: false, error: "reference is required" });
    }
    const ctx = getRuntime(network);
    const salt = saltFromReference(reference);
    const depositAddress: string = await ctx.depositFactory.computeAddress(salt);
    const valueStr = amount?.trim() || (asset === "USDC" ? "25" : "0.001");

    let txHash: string;
    if (asset === "USDC") {
      const parsed = ethers.parseUnits(valueStr, 6);
      const tx = await ctx.mockUsdc.mint(depositAddress, parsed);
      await tx.wait();
      txHash = tx.hash;
    } else {
      const tx = await ctx.sender.sendTransaction({
        to: depositAddress,
        value: ethers.parseEther(valueStr),
      });
      await tx.wait();
      txHash = tx.hash;
    }

    res.json({
      ok: true,
      depositAddress,
      txHash,
      explorerTx: ctx.net.explorerUrl
        ? `${ctx.net.explorerUrl}/tx/${txHash}`
        : null,
    });
  } catch (err: any) {
    res.status(400).json({ ok: false, error: err.message || String(err) });
  }
});

app.post("/api/receive/sweep", async (req, res) => {
  try {
    const { reference, asset, network } = req.body as {
      reference?: string;
      asset?: "ETH" | "USDC";
      network?: string;
    };
    if (!reference?.trim()) {
      return res.status(400).json({ ok: false, error: "reference is required" });
    }
    const ctx = getRuntime(network);
    const salt = saltFromReference(reference);
    const depositAddress: string = await ctx.depositFactory.computeAddress(salt);

    const tx =
      asset === "USDC"
        ? await ctx.depositFactory.deployAndSweepToken(
            salt,
            ctx.deployment.mockUsdc
          )
        : await ctx.depositFactory.deployAndSweepNative(salt);
    const receipt = await tx.wait();

    res.json({
      ok: true,
      depositAddress,
      mainVault: ctx.deployment.mainVault,
      txHash: tx.hash,
      gasUsed: receipt?.gasUsed?.toString() || null,
      explorerTx: ctx.net.explorerUrl
        ? `${ctx.net.explorerUrl}/tx/${tx.hash}`
        : null,
    });
  } catch (err: any) {
    res.status(400).json({ ok: false, error: err.message || String(err) });
  }
});

app.post("/api/send/compute", async (req, res) => {
  try {
    const { reference, network } = req.body as {
      reference?: string;
      network?: string;
    };
    if (!reference?.trim()) {
      return res.status(400).json({ ok: false, error: "reference is required" });
    }
    const ctx = getRuntime(network);
    const salt = saltFromReference(reference);
    const outboundProxy: string = await ctx.payoutFactory.computeAddress(salt);
    const code = await ctx.provider.getCode(outboundProxy);

    res.json({
      ok: true,
      reference,
      salt,
      outboundProxy,
      isDeployed: code !== "0x",
    });
  } catch (err: any) {
    res.status(400).json({ ok: false, error: err.message || String(err) });
  }
});

app.post("/api/send/execute", async (req, res) => {
  try {
    const { reference, recipient, amount, asset, network } = req.body as {
      reference?: string;
      recipient?: string;
      amount?: string;
      asset?: "ETH" | "USDC";
      network?: string;
    };
    if (!reference?.trim()) {
      return res.status(400).json({ ok: false, error: "reference is required" });
    }
    if (!recipient || !ethers.isAddress(recipient)) {
      return res
        .status(400)
        .json({ ok: false, error: "Valid recipient address is required" });
    }

    const ctx = getRuntime(network);
    const salt = saltFromReference(reference);
    const outboundProxy: string = await ctx.payoutFactory.computeAddress(salt);
    const valueStr = amount?.trim() || (asset === "USDC" ? "10" : "0.001");

    let txHash: string;
    let gasUsed: string | null = null;

    if (asset === "USDC") {
      const parsed = ethers.parseUnits(valueStr, 6);
      const usdcAsHot = ctx.mockUsdc.connect(ctx.hotPayout) as ethers.Contract;
      const hotBal: bigint = await usdcAsHot.balanceOf(ctx.hotPayout.address);
      if (hotBal < parsed) {
        const mintTx = await usdcAsHot.faucet(parsed - hotBal);
        await mintTx.wait();
      }
      const allowance: bigint = await usdcAsHot.allowance(
        ctx.hotPayout.address,
        ctx.deployment.payoutFactory
      );
      if (allowance < parsed) {
        const approveTx = await usdcAsHot.approve(
          ctx.deployment.payoutFactory,
          ethers.MaxUint256
        );
        await approveTx.wait();
      }
      const tx = await ctx.payoutFactory.sendTokenViaFreshProxy(
        salt,
        ctx.deployment.mockUsdc,
        recipient,
        parsed
      );
      const receipt = await tx.wait();
      txHash = tx.hash;
      gasUsed = receipt?.gasUsed?.toString() || null;
    } else {
      const tx = await ctx.payoutFactory.sendNativeViaFreshProxy(
        salt,
        recipient,
        { value: ethers.parseEther(valueStr) }
      );
      const receipt = await tx.wait();
      txHash = tx.hash;
      gasUsed = receipt?.gasUsed?.toString() || null;
    }

    res.json({
      ok: true,
      outboundProxy,
      recipient,
      txHash,
      gasUsed,
      explorerTx: ctx.net.explorerUrl
        ? `${ctx.net.explorerUrl}/tx/${txHash}`
        : null,
    });
  } catch (err: any) {
    res.status(400).json({ ok: false, error: err.message || String(err) });
  }
});

app.post("/api/stealth-receive/create", async (req, res) => {
  try {
    const { reference, network } = (req.body || {}) as {
      reference?: string;
      network?: string;
    };
    const ref = reference?.trim() || `stealth-pay-${Date.now()}`;
    const ctx = getRuntime(network);
    if (!ctx.deployment.stealthDepositFactory) {
      return res.status(400).json({
        ok: false,
        error: "StealthDepositFactory not deployed on this network yet.",
      });
    }

    const orderSalt = saltFromReference(ref);
    const payment = deriveStealthAddress(
      masterStealthMeta.spendingPublicKey,
      masterStealthMeta.viewingPublicKey
    );
    const sdfArt = loadArtifact(
      "StealthDepositFactory.sol",
      "StealthDepositFactory"
    );
    const sdf = new ethers.Contract(
      ctx.deployment.stealthDepositFactory,
      sdfArt.abi,
      ctx.provider
    );
    const depositProxy: string = await sdf.computeAddress(
      orderSalt,
      payment.stealthAddress
    );

    const record = {
      reference: ref,
      orderSalt,
      depositProxy,
      stealthAddress: payment.stealthAddress,
      ephemeralPublicKey: payment.ephemeralPublicKey,
      viewTag: payment.viewTag,
      network: ctx.net.name,
    };
    stealthOrderStore.set(`${ctx.net.name}:${orderSalt}`, record);

    res.json({
      ok: true,
      metaAddress: masterStealthMeta.metaAddress,
      ...record,
    });
  } catch (err: any) {
    res.status(400).json({ ok: false, error: err.message || String(err) });
  }
});

app.post("/api/stealth-receive/sweep", async (req, res) => {
  try {
    const { reference, asset, network } = (req.body || {}) as {
      reference?: string;
      asset?: "ETH" | "USDC";
      network?: string;
    };
    if (!reference?.trim()) {
      return res.status(400).json({ ok: false, error: "reference is required" });
    }
    const ctx = getRuntime(network);
    if (!ctx.deployment.stealthDepositFactory) {
      return res.status(400).json({
        ok: false,
        error: "StealthDepositFactory not deployed on this network yet.",
      });
    }
    const orderSalt = saltFromReference(reference);
    const record = stealthOrderStore.get(`${ctx.net.name}:${orderSalt}`);
    if (!record) {
      return res.status(404).json({
        ok: false,
        error: "Stealth order not found. Create it first via /api/stealth-receive/create.",
      });
    }

    const sdfArt = loadArtifact(
      "StealthDepositFactory.sol",
      "StealthDepositFactory"
    );
    const sdf = new ethers.Contract(
      ctx.deployment.stealthDepositFactory,
      sdfArt.abi,
      ctx.relayer
    );
    const tx =
      asset === "USDC"
        ? await sdf.deployAndSweepToken(
            orderSalt,
            record.stealthAddress,
            ctx.deployment.mockUsdc
          )
        : await sdf.deployAndSweepNative(orderSalt, record.stealthAddress);
    const receipt = await tx.wait();

    res.json({
      ok: true,
      depositProxy: record.depositProxy,
      stealthAddress: record.stealthAddress,
      txHash: tx.hash,
      gasUsed: receipt?.gasUsed?.toString() || null,
      explorerTx: ctx.net.explorerUrl
        ? `${ctx.net.explorerUrl}/tx/${tx.hash}`
        : null,
    });
  } catch (err: any) {
    res.status(400).json({ ok: false, error: err.message || String(err) });
  }
});

app.post("/api/stealth-receive/spend", async (req, res) => {
  try {
    const { reference, recipient, amount, network } = (req.body || {}) as {
      reference?: string;
      recipient?: string;
      amount?: string;
      network?: string;
    };
    if (!reference?.trim()) {
      return res.status(400).json({ ok: false, error: "reference is required" });
    }
    if (!recipient || !ethers.isAddress(recipient)) {
      return res
        .status(400)
        .json({ ok: false, error: "Valid recipient address is required" });
    }
    const ctx = getRuntime(network);
    const orderSalt = saltFromReference(reference);
    const record = stealthOrderStore.get(`${ctx.net.name}:${orderSalt}`);
    if (!record) {
      return res.status(404).json({
        ok: false,
        error: "Stealth order not found.",
      });
    }

    const recovered = recoverStealthPrivateKey(
      masterStealthMeta.spendingPrivateKey,
      masterStealthMeta.viewingPrivateKey,
      record.ephemeralPublicKey
    );
    const stealthWallet = new ethers.Wallet(
      recovered.stealthPrivateKey,
      ctx.provider
    );
    const tx = await stealthWallet.sendTransaction({
      to: recipient,
      value: ethers.parseEther(amount?.trim() || "0.0002"),
    });
    const receipt = await tx.wait();

    res.json({
      ok: true,
      fromStealthAddress: recovered.stealthAddress,
      recipient,
      txHash: tx.hash,
      gasUsed: receipt?.gasUsed?.toString() || null,
      explorerTx: ctx.net.explorerUrl
        ? `${ctx.net.explorerUrl}/tx/${tx.hash}`
        : null,
    });
  } catch (err: any) {
    res.status(400).json({ ok: false, error: err.message || String(err) });
  }
});

app.post("/api/stealth/demo", (_req, res) => {
  const meta = generateStealthMetaKeys();
  const payment = deriveStealthAddress(
    meta.spendingPublicKey,
    meta.viewingPublicKey
  );
  const recovered = recoverStealthPrivateKey(
    meta.spendingPrivateKey,
    meta.viewingPrivateKey,
    payment.ephemeralPublicKey
  );

  res.json({
    ok: true,
    metaAddress: meta.metaAddress,
    spendingPublicKey: meta.spendingPublicKey,
    viewingPublicKey: meta.viewingPublicKey,
    stealthAddress: payment.stealthAddress,
    ephemeralPublicKey: payment.ephemeralPublicKey,
    viewTag: payment.viewTag,
    recoveredAddress: recovered.stealthAddress,
    recoveredPrivateKey: recovered.stealthPrivateKey,
    verifiedMatch: recovered.stealthAddress === payment.stealthAddress,
  });
});

app.get("/api/sweeper/list", (req, res) => {
  const net = typeof req.query.network === "string" ? req.query.network : undefined;
  res.json({
    ok: true,
    enabled: sweeper.enabled,
    watched: sweeper.list(net),
  });
});

app.post("/api/sweeper/watch", async (req, res) => {
  try {
    const { reference, asset, network } = req.body as {
      reference?: string;
      asset?: "ETH" | "USDC";
      network?: string;
    };
    if (!reference?.trim()) {
      return res.status(400).json({ ok: false, error: "reference is required" });
    }
    const ctx = getRuntime(network);
    const salt = saltFromReference(reference);
    const proxyAddress: string = await ctx.depositFactory.computeAddress(salt);
    const entry = sweeper.watch({
      reference: reference.trim(),
      proxyAddress,
      asset: asset === "USDC" ? "USDC" : "ETH",
      network: ctx.net.name,
    });
    res.json({ ok: true, entry });
  } catch (err: any) {
    res.status(400).json({ ok: false, error: err.message || String(err) });
  }
});

app.post("/api/sweeper/scan", async (_req, res) => {
  const swept = await sweeper.scanAndSweepOnce();
  res.json({ ok: true, swept, watched: sweeper.list() });
});

app.post("/api/sweeper/toggle", (req, res) => {
  const { enabled } = req.body as { enabled?: boolean };
  sweeper.enabled = typeof enabled === "boolean" ? enabled : !sweeper.enabled;
  res.json({ ok: true, enabled: sweeper.enabled });
});

app.get("/api/sepolia/setup-status", async (_req, res) => {
  try {
    const net = getNetworkInfo("sepolia");
    const addrs = getExistingSepoliaAddresses();
    const deployment = loadDeployment("sepolia");

    let balances: Record<string, string> | null = null;
    if (addrs.configured && addrs.relayerAddress && addrs.mainVaultAddress) {
      try {
        const provider = createProvider(addrs.rpcUrl);
        const [relayerBal, vaultBal, hotBal, senderBal] = await Promise.all([
          provider.getBalance(addrs.relayerAddress),
          provider.getBalance(addrs.mainVaultAddress),
          provider.getBalance(addrs.hotAddress || addrs.relayerAddress),
          provider.getBalance(addrs.senderAddress || addrs.relayerAddress),
        ]);
        balances = {
          relayerEth: ethers.formatEther(relayerBal),
          mainVaultEth: ethers.formatEther(vaultBal),
          hotPayoutEth: ethers.formatEther(hotBal),
          demoSenderEth: ethers.formatEther(senderBal),
        };
      } catch {
        balances = null;
      }
    }

    res.json({
      ok: true,
      configured: addrs.configured,
      deployed: Boolean(deployment),
      rpcUrl: addrs.rpcUrl,
      explorerUrl: net.explorerUrl,
      addresses: {
        relayer: addrs.relayerAddress,
        mainVault: addrs.mainVaultAddress,
        hotPayout: addrs.hotAddress,
        demoSender: addrs.senderAddress,
      },
      balances,
      deployment,
    });
  } catch (err: any) {
    res.status(400).json({ ok: false, error: err.message || String(err) });
  }
});

app.post("/api/sepolia/init-wallets", async (req, res) => {
  try {
    const overrides = (req.body || {}) as SepoliaEnvOverrides;
    const setup = ensureSepoliaEnv(overrides);
    const provider = createProvider(setup.rpcUrl);

    let balances: Record<string, string> | null = null;
    try {
      const [relayerBal, vaultBal, hotBal, senderBal] = await Promise.all([
        provider.getBalance(setup.relayerAddress),
        provider.getBalance(setup.mainVaultAddress),
        provider.getBalance(setup.hotAddress),
        provider.getBalance(setup.senderAddress),
      ]);
      balances = {
        relayerEth: ethers.formatEther(relayerBal),
        mainVaultEth: ethers.formatEther(vaultBal),
        hotPayoutEth: ethers.formatEther(hotBal),
        demoSenderEth: ethers.formatEther(senderBal),
      };
    } catch {
      balances = null;
    }

    res.json({
      ok: true,
      createdNew: setup.createdNew,
      rpcUrl: setup.rpcUrl,
      addresses: {
        relayer: setup.relayerAddress,
        mainVault: setup.mainVaultAddress,
        hotPayout: setup.hotAddress,
        demoSender: setup.senderAddress,
      },
      balances,
    });
  } catch (err: any) {
    res.status(400).json({ ok: false, error: err.message || String(err) });
  }
});

app.post("/api/sepolia/deploy", async (_req, res) => {
  try {
    const steps: string[] = [];
    const deployment = await deployAllContracts("sepolia", (s) => steps.push(s));
    const net = getNetworkInfo("sepolia");
    res.json({
      ok: true,
      steps,
      deployment,
      explorerUrl: net.explorerUrl,
    });
  } catch (err: any) {
    res.status(400).json({ ok: false, error: err.message || String(err) });
  }
});

app.post("/api/sepolia/fund-roles", async (req, res) => {
  try {
    const { amountEth } = (req.body || {}) as { amountEth?: string };
    const net = getNetworkInfo("sepolia");
    const provider = createProvider(net.rpcUrl);
    const wallets = getRoleWallets("sepolia", provider);
    const topUp = ethers.parseEther(amountEth?.trim() || "0.004");
    const minNeeded = ethers.parseEther("0.002");

    const relayerBal = await provider.getBalance(wallets.relayer.address);
    if (relayerBal < topUp * 2n) {
      return res.status(400).json({
        ok: false,
        error: `Relayer balance (${ethers.formatEther(relayerBal)} ETH) is too low to fund Hot Payout & Demo Sender. Claim more Sepolia ETH from a faucet first.`,
      });
    }

    const txHashes: string[] = [];
    const hotBal = await provider.getBalance(wallets.hotPayout.address);
    if (
      wallets.hotPayout.address.toLowerCase() !==
        wallets.relayer.address.toLowerCase() &&
      hotBal < minNeeded
    ) {
      const tx = await wallets.relayer.sendTransaction({
        to: wallets.hotPayout.address,
        value: topUp,
      });
      await tx.wait();
      txHashes.push(tx.hash);
    }

    const senderBal = await provider.getBalance(wallets.sender.address);
    if (
      wallets.sender.address.toLowerCase() !==
        wallets.relayer.address.toLowerCase() &&
      senderBal < minNeeded
    ) {
      const tx = await wallets.relayer.sendTransaction({
        to: wallets.sender.address,
        value: topUp,
      });
      await tx.wait();
      txHashes.push(tx.hash);
    }

    res.json({
      ok: true,
      txHashes,
      explorerTxs: txHashes.map((h) => `${net.explorerUrl}/tx/${h}`),
    });
  } catch (err: any) {
    res.status(400).json({ ok: false, error: err.message || String(err) });
  }
});

const port = Number(process.env.PORT || 3000);
const host = process.env.HOST || "127.0.0.1";
app.listen(port, host, () => {
  console.log(`\nWeb3 Proxy Privacy Dashboard running at http://${host}:${port}`);
  console.log(`Active NETWORK=${process.env.NETWORK || "localhost"}\n`);
});
