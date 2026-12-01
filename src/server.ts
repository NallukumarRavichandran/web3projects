import "dotenv/config";
import express from "express";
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

app.post("/api/stealth/send-and-recover", async (req, res) => {
  try {
    const { amountEth, network } = (req.body || {}) as {
      amountEth?: string;
      network?: string;
    };
    const ctx = getRuntime(network);
    const valueWei = ethers.parseEther(
      amountEth?.trim() || (ctx.net.name === "sepolia" ? "0.0005" : "0.05")
    );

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

    const fundTx = await ctx.sender.sendTransaction({
      to: payment.stealthAddress,
      value: valueWei,
    });
    await fundTx.wait();

    const stealthSigner = new ethers.Wallet(
      recovered.stealthPrivateKey,
      ctx.provider
    );
    const feeData = await ctx.provider.getFeeData();
    const gasPrice =
      feeData.maxFeePerGas || feeData.gasPrice || ethers.parseUnits("2", "gwei");
    const gasCost = 21000n * gasPrice;
    const balance = await ctx.provider.getBalance(payment.stealthAddress);

    if (balance <= gasCost) {
      throw new Error(
        `Stealth balance (${ethers.formatEther(balance)} ETH) is too small to cover sweep gas (${ethers.formatEther(gasCost)} ETH).`
      );
    }

    const sweepAmount = balance - gasCost;
    const sweepTx = await stealthSigner.sendTransaction({
      to: ctx.deployment.mainVault,
      value: sweepAmount,
      gasLimit: 21000n,
      maxFeePerGas: feeData.maxFeePerGas || undefined,
      maxPriorityFeePerGas: feeData.maxPriorityFeePerGas || undefined,
    });
    await sweepTx.wait();

    res.json({
      ok: true,
      metaAddress: meta.metaAddress,
      stealthAddress: payment.stealthAddress,
      viewTag: payment.viewTag,
      fundTxHash: fundTx.hash,
      sweepTxHash: sweepTx.hash,
      sweptEth: ethers.formatEther(sweepAmount),
      explorerFundTx: ctx.net.explorerUrl
        ? `${ctx.net.explorerUrl}/tx/${fundTx.hash}`
        : null,
      explorerSweepTx: ctx.net.explorerUrl
        ? `${ctx.net.explorerUrl}/tx/${sweepTx.hash}`
        : null,
    });
  } catch (err: any) {
    res.status(400).json({ ok: false, error: err.message || String(err) });
  }
});

const host = process.env.HOST || "127.0.0.1";
const port = Number(process.env.PORT || 3000);
app.listen(port, host, () => {
  console.log(`\nWeb3 Proxy Privacy Dashboard running at http://${host}:${port}`);
  console.log(`Active NETWORK=${process.env.NETWORK || "localhost"}\n`);
});
