/**
 * Contract addresses and ABIs.
 * ABIs are trimmed to only the functions used by the frontend.
 */

export const ADDRESSES = {
  421614: { // Arbitrum Sepolia
    InvoiceNFT:     "0x0000000000000000000000000000000000000000",
    InvoiceFactory: "0x0000000000000000000000000000000000000000",
    KYBRegistry:    "0x0000000000000000000000000000000000000000",
    LendingPool:    "0x0000000000000000000000000000000000000000",
    AuctionEngine:  "0x0000000000000000000000000000000000000000",
    TrancheVault:   "0x0000000000000000000000000000000000000000",
    CFToken:        "0x0000000000000000000000000000000000000000",
    GovernorDAO:    "0x0000000000000000000000000000000000000000",
    USDC:           "0x75faf114eafb1BDbe2F0316DF893fd58CE46AA4d",
  },
  31337: { // Hardhat local — populated after local deploy
    InvoiceNFT:     "0x0000000000000000000000000000000000000000",
    InvoiceFactory: "0x0000000000000000000000000000000000000000",
    KYBRegistry:    "0x0000000000000000000000000000000000000000",
    LendingPool:    "0x0000000000000000000000000000000000000000",
    AuctionEngine:  "0x0000000000000000000000000000000000000000",
    TrancheVault:   "0x0000000000000000000000000000000000000000",
    CFToken:        "0x0000000000000000000000000000000000000000",
    GovernorDAO:    "0x0000000000000000000000000000000000000000",
    USDC:           "0x0000000000000000000000000000000000000000",
  },
} as const;

// ─── ABI fragments ────────────────────────────────────────────────────────────

export const INVOICE_FACTORY_ABI = [
  {
    name: "proposeInvoice",
    type: "function",
    stateMutability: "nonpayable",
    inputs: [
      { name: "buyer",        type: "address" },
      { name: "faceValue",    type: "uint256" },
      { name: "dueAt",        type: "uint256" },
      { name: "documentHash", type: "bytes32" },
      { name: "tokenURI_",    type: "string"  },
    ],
    outputs: [{ name: "pendingId", type: "uint256" }],
  },
  {
    name: "approveInvoice",
    type: "function",
    stateMutability: "nonpayable",
    inputs: [{ name: "pendingId", type: "uint256" }],
    outputs: [{ name: "tokenId", type: "uint256" }],
  },
  {
    name: "getPendingInvoice",
    type: "function",
    stateMutability: "view",
    inputs: [{ name: "pendingId", type: "uint256" }],
    outputs: [{
      type: "tuple",
      components: [
        { name: "supplier",      type: "address" },
        { name: "buyer",         type: "address" },
        { name: "faceValue",     type: "uint256" },
        { name: "dueAt",         type: "uint256" },
        { name: "documentHash",  type: "bytes32" },
        { name: "tokenURI",      type: "string"  },
        { name: "buyerApproved", type: "bool"    },
        { name: "createdAt",     type: "uint256" },
      ],
    }],
  },
] as const;

export const INVOICE_NFT_ABI = [
  {
    name: "getInvoice",
    type: "function",
    stateMutability: "view",
    inputs: [{ name: "tokenId", type: "uint256" }],
    outputs: [{
      type: "tuple",
      components: [
        { name: "supplier",       type: "address" },
        { name: "buyer",          type: "address" },
        { name: "faceValue",      type: "uint256" },
        { name: "issuedAt",       type: "uint256" },
        { name: "dueAt",          type: "uint256" },
        { name: "financedAmount", type: "uint256" },
        { name: "status",         type: "uint8"   },
        { name: "goodsDelivered", type: "bool"    },
        { name: "documentHash",   type: "bytes32" },
      ],
    }],
  },
  {
    name: "totalSupply",
    type: "function",
    stateMutability: "view",
    inputs: [],
    outputs: [{ type: "uint256" }],
  },
] as const;

export const LENDING_POOL_ABI = [
  {
    name: "deposit",
    type: "function",
    stateMutability: "nonpayable",
    inputs: [{ name: "amount", type: "uint256" }],
    outputs: [],
  },
  {
    name: "withdraw",
    type: "function",
    stateMutability: "nonpayable",
    inputs: [{ name: "shares", type: "uint256" }],
    outputs: [],
  },
  {
    name: "repay",
    type: "function",
    stateMutability: "nonpayable",
    inputs: [
      { name: "loanId", type: "uint256" },
      { name: "amount", type: "uint256" },
    ],
    outputs: [],
  },
  {
    name: "getLoan",
    type: "function",
    stateMutability: "view",
    inputs: [{ name: "loanId", type: "uint256" }],
    outputs: [{
      type: "tuple",
      components: [
        { name: "tokenId",        type: "uint256" },
        { name: "supplier",       type: "address" },
        { name: "buyer",          type: "address" },
        { name: "principal",      type: "uint256" },
        { name: "aprBps",         type: "uint256" },
        { name: "startTime",      type: "uint256" },
        { name: "dueTime",        type: "uint256" },
        { name: "disbursedFirst", type: "uint256" },
        { name: "disbursedFinal", type: "uint256" },
        { name: "totalRepaid",    type: "uint256" },
        { name: "status",         type: "uint8"   },
      ],
    }],
  },
  {
    name: "getOutstandingDebt",
    type: "function",
    stateMutability: "view",
    inputs: [{ name: "loanId", type: "uint256" }],
    outputs: [{ type: "uint256" }],
  },
  {
    name: "availableLiquidity",
    type: "function",
    stateMutability: "view",
    inputs: [],
    outputs: [{ type: "uint256" }],
  },
  {
    name: "lenderShares",
    type: "function",
    stateMutability: "view",
    inputs: [{ name: "account", type: "address" }],
    outputs: [{ type: "uint256" }],
  },
  {
    name: "exchangeRate",
    type: "function",
    stateMutability: "view",
    inputs: [],
    outputs: [{ type: "uint256" }],
  },
] as const;

export const AUCTION_ENGINE_ABI = [
  {
    name: "createAuction",
    type: "function",
    stateMutability: "nonpayable",
    inputs: [
      { name: "tokenId",         type: "uint256" },
      { name: "requestedAmount", type: "uint256" },
      { name: "maxAprBps",       type: "uint256" },
    ],
    outputs: [{ name: "auctionId", type: "uint256" }],
  },
  {
    name: "placeBid",
    type: "function",
    stateMutability: "nonpayable",
    inputs: [
      { name: "auctionId", type: "uint256" },
      { name: "amount",    type: "uint256" },
      { name: "aprBps",    type: "uint256" },
    ],
    outputs: [],
  },
  {
    name: "settleAuction",
    type: "function",
    stateMutability: "nonpayable",
    inputs: [{ name: "auctionId", type: "uint256" }],
    outputs: [],
  },
  {
    name: "getAuction",
    type: "function",
    stateMutability: "view",
    inputs: [{ name: "auctionId", type: "uint256" }],
    outputs: [{
      type: "tuple",
      components: [
        { name: "tokenId",         type: "uint256" },
        { name: "supplier",        type: "address" },
        { name: "requestedAmount", type: "uint256" },
        { name: "maxAprBps",       type: "uint256" },
        { name: "startTime",       type: "uint256" },
        { name: "endTime",         type: "uint256" },
        { name: "filledAmount",    type: "uint256" },
        { name: "clearingAprBps",  type: "uint256" },
        { name: "status",          type: "uint8"   },
      ],
    }],
  },
  {
    name: "totalAuctions",
    type: "function",
    stateMutability: "view",
    inputs: [],
    outputs: [{ type: "uint256" }],
  },
] as const;

export const KYB_REGISTRY_ABI = [
  {
    name: "isVerified",
    type: "function",
    stateMutability: "view",
    inputs: [{ name: "entity", type: "address" }],
    outputs: [{ type: "bool" }],
  },
  {
    name: "getProfile",
    type: "function",
    stateMutability: "view",
    inputs: [{ name: "entity", type: "address" }],
    outputs: [{
      type: "tuple",
      components: [
        { name: "name",           type: "string"  },
        { name: "jurisdiction",   type: "string"  },
        { name: "creditTier",     type: "uint8"   },
        { name: "creditLimit",    type: "uint256" },
        { name: "verifiedAt",     type: "uint256" },
        { name: "expiresAt",      type: "uint256" },
        { name: "active",         type: "bool"    },
        { name: "totalDefaulted", type: "uint256" },
      ],
    }],
  },
] as const;

export const CFT_ABI = [
  {
    name: "balanceOf",
    type: "function",
    stateMutability: "view",
    inputs: [{ name: "account", type: "address" }],
    outputs: [{ type: "uint256" }],
  },
  {
    name: "getFeeDiscount",
    type: "function",
    stateMutability: "view",
    inputs: [{ name: "account", type: "address" }],
    outputs: [{ type: "uint256" }],
  },
] as const;

export const ERC20_ABI = [
  {
    name: "approve",
    type: "function",
    stateMutability: "nonpayable",
    inputs: [
      { name: "spender", type: "address" },
      { name: "amount",  type: "uint256" },
    ],
    outputs: [{ type: "bool" }],
  },
  {
    name: "balanceOf",
    type: "function",
    stateMutability: "view",
    inputs: [{ name: "account", type: "address" }],
    outputs: [{ type: "uint256" }],
  },
  {
    name: "allowance",
    type: "function",
    stateMutability: "view",
    inputs: [
      { name: "owner",   type: "address" },
      { name: "spender", type: "address" },
    ],
    outputs: [{ type: "uint256" }],
  },
] as const;
