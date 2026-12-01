# Web3 Proxy Wallet Hiding (Testnet POC)

> See [docs/PROXY_WALLET_ARCHITECTURE.md](docs/PROXY_WALLET_ARCHITECTURE.md) and [ARCHITECTURE.md](ARCHITECTURE.md) for the system overview, Mermaid flowcharts, and multi-chain (EVM / Tron / Solana) blueprint.

A complete **Ethereum Testnet** implementation demonstrating how to hide a main wallet's address and balance for both **Receive** and **Send** flows, using:

1. **Receive Hiding (`CREATE2` + ERC-1167 Minimal Proxy Sweep Factory)**
   - [`DepositFactory.sol`](contracts/DepositFactory.sol) + [`DepositForwarder.sol`](contracts/DepositForwarder.sol)
   - Generates a brand-new counterfactual deposit address (`0x...`) off-chain at **zero gas** for every transaction/invoice.
   - Senders send ETH or ERC-20 (`MockERC20` tUSDC) to that fresh address without ever seeing `MAIN_VAULT_ADDRESS`.
   - When funds arrive, the relayer calls `deployAndSweepNative(salt)` (or `deployAndSweepToken`) to deploy a tiny ERC-1167 minimal proxy at that exact address and sweep funds to the Main Vault in one atomic transaction.

2. **Send Hiding (Hot Payout Separation + One-Time Outbound Proxies)**
   - [`PayoutFactory.sol`](contracts/PayoutFactory.sol) + [`PayoutProxy.sol`](contracts/PayoutProxy.sol)
   - Maintains strict separation between **Main Vault (Cold)** and **Hot Payout Wallet (Outbound)**.
   - Dispatches ETH or ERC-20 payments through a fresh one-time `CREATE2` proxy (`0xFreshOutboundProxy...`) so recipients never see your Main Vault address or its balance.

3. **True Cryptographic Unlinkability (`ERC-5564` Stealth Addresses)**
   - [`src/stealth.ts`](src/stealth.ts) implements ECDH secp256k1 stealth meta-addresses, one-time stealth address derivation, view tags, and recipient private-key recovery.

---

## Quick Start (Local Hardhat Node)

```bash
# 1. Install dependencies
npm install

# 2. Compile contracts & run automated test suite
npm run compile
npm test

# 3. Start local Hardhat blockchain in Terminal 1
npm run node

# 4. Deploy contracts & run CLI end-to-end demo in Terminal 2
npm run deploy:local
npm run demo:local

# 5. Launch the interactive Web UI Dashboard
npm run ui
# Open http://localhost:3000
```

---

## Deploying & Running on Ethereum Sepolia Testnet (with Faucet ETH)

### Step 1: Prepare Testnet Wallets
Create **3 fresh test accounts** in MetaMask (never reuse mainnet keys):
1. **Relayer / Deployer Wallet** — pays gas to deploy contracts and sweep deposits.
2. **Main Vault Address** — receives swept ETH/tokens (keep its private key offline/separate; never send outbound from it).
3. **Hot Payout Wallet** — holds a small amount of Sepolia ETH for outbound payments.

### Step 2: Claim Free Sepolia ETH from Faucets
Send Sepolia ETH (0.05–0.2 ETH is plenty) to your **Relayer** and **Hot Payout** wallets using any active faucet:
- **Google Cloud Web3 Sepolia Faucet:** https://cloud.google.com/application/web3/faucet/ethereum/sepolia
- **Alchemy Sepolia Faucet:** https://www.alchemy.com/faucets/ethereum-sepolia
- **QuickNode Sepolia Faucet:** https://faucet.quicknode.com/ethereum/sepolia
- **Sepolia PoW Faucet (no account required):** https://sepolia-faucet.pk910.de/

*(Bonus demo: Once `DepositFactory` is deployed, you can also paste a freshly generated deposit proxy address directly into a Sepolia faucet and sweep the faucet ETH straight into your Main Vault!)*

### Step 3: Configure `.env`
```bash
cp .env.example .env
```
Fill in:
```env
NETWORK=sepolia
SEPOLIA_RPC_URL=https://ethereum-sepolia-rpc.publicnode.com
RELAYER_PRIVATE_KEY=0x...
MAIN_VAULT_ADDRESS=0x...
HOT_PAYOUT_PRIVATE_KEY=0x...
DEMO_SENDER_PRIVATE_KEY=0x...
```

### Step 4: Deploy & Run Live on Sepolia
```bash
# Deploy DepositForwarder, DepositFactory, PayoutFactory, and MockERC20 (tUSDC)
npm run deploy:sepolia

# Run the live Sepolia Receive + Send + Stealth CLI demo (prints Etherscan links)
npm run demo:sepolia

# Or open the Web UI and switch the top-right dropdown to "Ethereum Sepolia"
npm run ui
```

---

## Privacy & Security Notes (Important for Production)
- **Before & During Deposit:** `CREATE2` hides `MAIN_VAULT_ADDRESS` completely from the sender (no on-chain contract or link exists until swept).
- **After Sweep:** Standard EVM transfers are public—once `deployAndSweepNative` runs, anyone watching that specific deposit address on Etherscan can trace the sweep transaction to `MAIN_VAULT_ADDRESS`.
- **Breaking On-Chain Links:** That is why outbound sends use a separately funded **Hot Payout Wallet** + one-time `PayoutProxy` (never `MAIN_VAULT_ADDRESS`), and why **ERC-5564 Stealth Addresses** (included in the lab) or ZK privacy pools are used when strict on-chain unlinkability is required.
