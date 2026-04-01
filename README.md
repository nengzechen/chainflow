# ChainFlow — Decentralized Supply Chain Finance Protocol

> **Invoice-backed financing on Arbitrum — transparent, composable, trustless.**

ChainFlow eliminates the three root causes of supply chain finance friction:
| Problem | Solution |
|---------|----------|
| Invoice fraud / double-pledging | ERC-721 NFT state machine (ISSUED → PLEDGED → SETTLED) |
| SME financing gap | Dutch auction market — any lender can bid at their preferred rate |
| Slow cross-border settlement | Chainlink CCIP multi-chain repayment; T+0 via smart contract |

---

## Architecture

```
┌─────────────────────────────────────────────────────┐
│              Next.js 14 DApp (frontend/)              │
│  Dashboard │ Invoices │ Auctions │ Invest │ DAO       │
└────────────────────────┬────────────────────────────┘
                         │ wagmi / viem / RainbowKit
┌────────────────────────▼────────────────────────────┐
│           Hono API (backend/)                         │
│  KYB Review │ IPFS Upload │ Invoice Index             │
└───────┬─────────────────────────────────┬────────────┘
        │ The Graph (subgraph/)           │ Chainlink
┌───────▼───────────────┐    ┌───────────▼────────────┐
│  Smart Contracts       │    │  Off-chain Compute      │
│  Arbitrum / zkSync     │    │  Functions (logistics)  │
│                        │    │  CCIP (cross-chain)     │
│  InvoiceNFT            │    │  Automation (maturity)  │
│  InvoiceFactory        │    └────────────────────────┘
│  KYBRegistry (SBT)     │
│  LendingPool           │
│  AuctionEngine         │
│  CFToken + GovernorDAO │
│  TrancheVault (ERC1155)│
│  LogisticsConsumer     │
│  CrossChainPayment     │
└───────────────────────┘
```

---

## Contracts

| Contract | Description |
|----------|-------------|
| `InvoiceNFT` | ERC-721 with state machine. Transfer-locked while pledged. |
| `InvoiceFactory` | Dual-signature invoice creation (supplier + buyer). |
| `KYBRegistry` | Soulbound Token (SBT) for KYB-verified enterprises. Dynamic credit tiers. |
| `LendingPool` | Core lending: deposits, loan origination, staged disbursement, repayment. |
| `AuctionEngine` | Dutch auction for financing rates — lowest APR fills first. |
| `CFToken` | ERC-20Votes governance + utility token. Fee discounts, staking rewards. |
| `GovernorDAO` | On-chain governance with 5-day voting, 4% quorum, 2-day timelock. |
| `TrancheVault` | ERC-1155 risk tranches (Senior/Mezz/Junior) with yield waterfall. |
| `LogisticsConsumer` | Chainlink Functions — queries logistics APIs to trigger fund release. |
| `CrossChainPayment` | Chainlink CCIP — enables cross-chain invoice repayment. |

---

## Token Economics (CFT)

```
Total Supply: 100,000,000 CFT

Ecosystem Incentives  40%  — 4-year linear (LendingPool rewards)
Investors             20%  — 6m cliff + 2y vest
DAO Treasury          20%  — GovernorDAO controlled
Team & Advisors       15%  — 1y cliff + 3y vest
Community Airdrop      5%  — TGE
```

**Utility:** governance votes · protocol fee discounts (up to 30%) · staking yield

---

## Quickstart

### Prerequisites
- Node.js 20+
- pnpm / npm

### 1. Install & compile contracts

```bash
npm install
npx hardhat compile
```

### 2. Run tests

```bash
npx hardhat test
# With gas report:
REPORT_GAS=true npx hardhat test
# With coverage:
npx hardhat coverage
```

### 3. Local deployment

```bash
# Terminal 1 — local node
npx hardhat node

# Terminal 2 — deploy
npx hardhat run scripts/deploy.ts --network localhost
```

### 4. Frontend

```bash
cd frontend
npm install
cp .env.example .env.local   # fill in WalletConnect projectId
npm run dev
# → http://localhost:3000
```

### 5. Backend API

```bash
cd backend
npm install
cp ../.env.example .env      # fill in PINATA keys, RPC, etc.
npm run dev
# → http://localhost:3001
```

### 6. The Graph (local)

```bash
cd subgraph
# Install graph-cli, update contract addresses in subgraph.yaml
graph codegen && graph build
graph deploy --studio chainflow
```

---

## Environment Variables

Copy `.env.example` to `.env` and fill in:

| Variable | Description |
|----------|-------------|
| `PRIVATE_KEY` | Deployer private key |
| `ARBITRUM_SEPOLIA_RPC` | Arbitrum Sepolia RPC URL |
| `ARBISCAN_API_KEY` | For contract verification |
| `PINATA_API_KEY` / `PINATA_SECRET_KEY` | IPFS storage |
| `CHAINLINK_FUNCTIONS_SUBSCRIPTION_ID` | For LogisticsConsumer |

---

## Roadmap

- **Phase 1** (Weeks 1–8): Core contracts + KYB
- **Phase 2** (Weeks 9–18): LendingPool + AuctionEngine + frontend
- **Phase 3** (Weeks 19–26): TrancheVault + DAO + cross-chain
- **Phase 4** (Weeks 27–32): Audit + testnet + mainnet launch

---

## License

MIT
