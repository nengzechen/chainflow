import { Hono } from "hono";
import { createPublicClient, http } from "viem";
import { arbitrumSepolia } from "viem/chains";

/**
 * Invoice Routes — read-layer over on-chain data + enrichment.
 *
 * GET /invoices             — List recent invoices (paginated, from The Graph)
 * GET /invoices/:tokenId    — Get enriched invoice detail
 * GET /invoices/:tokenId/audit-trail — Full event history
 */

const INVOICE_NFT_ABI = [
  {
    name: "getInvoice",
    type: "function",
    stateMutability: "view",
    inputs:  [{ name: "tokenId", type: "uint256" }],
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

const STATUS_LABELS = ["ISSUED", "PLEDGED", "SETTLED", "DEFAULTED"];

function getClient() {
  const rpc = process.env.ARBITRUM_SEPOLIA_RPC ?? "https://sepolia-rollup.arbitrum.io/rpc";
  return createPublicClient({ chain: arbitrumSepolia, transport: http(rpc) });
}

function getContractAddress() {
  return (process.env.INVOICE_NFT_ADDRESS ?? "0x0000000000000000000000000000000000000000") as `0x${string}`;
}

export const invoiceRoutes = new Hono();

invoiceRoutes.get("/", async (c) => {
  const page  = parseInt(c.req.query("page")  ?? "1");
  const limit = Math.min(parseInt(c.req.query("limit") ?? "10"), 50);

  try {
    const client = getClient();
    const total  = await client.readContract({
      address:      getContractAddress(),
      abi:          INVOICE_NFT_ABI,
      functionName: "totalSupply",
    });

    const totalN    = Number(total);
    const startId   = Math.max(0, totalN - page * limit);
    const endId     = Math.max(0, totalN - (page - 1) * limit);
    const tokenIds  = Array.from({ length: endId - startId }, (_, i) => BigInt(startId + i)).reverse();

    const invoices = await Promise.all(
      tokenIds.map(async (id) => {
        const inv = await client.readContract({
          address:      getContractAddress(),
          abi:          INVOICE_NFT_ABI,
          functionName: "getInvoice",
          args:         [id],
        });
        return {
          tokenId:        id.toString(),
          supplier:       inv.supplier,
          buyer:          inv.buyer,
          faceValue:      inv.faceValue.toString(),
          issuedAt:       inv.issuedAt.toString(),
          dueAt:          inv.dueAt.toString(),
          financedAmount: inv.financedAmount.toString(),
          status:         STATUS_LABELS[inv.status] ?? "UNKNOWN",
          goodsDelivered: inv.goodsDelivered,
        };
      })
    );

    return c.json({
      data:       invoices,
      pagination: { page, limit, total: totalN, pages: Math.ceil(totalN / limit) },
    });
  } catch (err) {
    return c.json({ error: "Failed to fetch invoices", detail: String(err) }, 502);
  }
});

invoiceRoutes.get("/:tokenId", async (c) => {
  const tokenId = BigInt(c.req.param("tokenId"));

  try {
    const client = getClient();
    const inv    = await client.readContract({
      address:      getContractAddress(),
      abi:          INVOICE_NFT_ABI,
      functionName: "getInvoice",
      args:         [tokenId],
    });

    return c.json({
      tokenId:        tokenId.toString(),
      supplier:       inv.supplier,
      buyer:          inv.buyer,
      faceValue:      inv.faceValue.toString(),
      issuedAt:       new Date(Number(inv.issuedAt) * 1000).toISOString(),
      dueAt:          new Date(Number(inv.dueAt)    * 1000).toISOString(),
      financedAmount: inv.financedAmount.toString(),
      status:         STATUS_LABELS[inv.status] ?? "UNKNOWN",
      goodsDelivered: inv.goodsDelivered,
      documentHash:   inv.documentHash,
    });
  } catch {
    return c.json({ error: "Invoice not found" }, 404);
  }
});
