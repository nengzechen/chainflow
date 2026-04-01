import { Hono } from "hono";
import { zValidator } from "@hono/zod-validator";
import { z } from "zod";
import { createWalletClient, createPublicClient, http } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { arbitrumSepolia } from "viem/chains";

/**
 * KYB Routes
 *
 * POST /kyb/submit   — Entity submits KYB application
 * GET  /kyb/status   — Check KYB status by address
 * POST /kyb/verify   — Admin approves a KYB application (calls KYBRegistry.verify)
 *
 * In production: integrate with Sumsub / Onfido / manual review workflow.
 */

const submitSchema = z.object({
  address:      z.string().regex(/^0x[0-9a-fA-F]{40}$/),
  companyName:  z.string().min(2).max(200),
  jurisdiction: z.string().length(2).toUpperCase(),
  registrationNumber: z.string().min(1),
  website:      z.string().url().optional(),
  contactEmail: z.string().email(),
  creditTier:   z.number().int().min(1).max(5).optional(),
});

// In-memory store (replace with Postgres in production)
const applications = new Map<string, {
  address: string;
  status: "pending" | "approved" | "rejected";
  data: z.infer<typeof submitSchema>;
  submittedAt: string;
  reviewedAt?: string;
  rejectionReason?: string;
}>();

export const kybRoutes = new Hono();

kybRoutes.post(
  "/submit",
  zValidator("json", submitSchema),
  async (c) => {
    const body = c.req.valid("json");

    if (applications.has(body.address.toLowerCase())) {
      const existing = applications.get(body.address.toLowerCase())!;
      if (existing.status === "pending") {
        return c.json({ error: "Application already pending" }, 409);
      }
    }

    applications.set(body.address.toLowerCase(), {
      address:     body.address,
      status:      "pending",
      data:        body,
      submittedAt: new Date().toISOString(),
    });

    console.log(`KYB application submitted for ${body.address} (${body.companyName})`);

    return c.json({
      message: "KYB application submitted. Review typically takes 1–3 business days.",
      applicationId: body.address.toLowerCase(),
    }, 201);
  }
);

kybRoutes.get("/status/:address", async (c) => {
  const address = c.req.param("address").toLowerCase();
  const app = applications.get(address);

  if (!app) {
    return c.json({ status: "not_found" }, 404);
  }

  return c.json({
    address:     app.address,
    status:      app.status,
    submittedAt: app.submittedAt,
    reviewedAt:  app.reviewedAt,
  });
});

// Admin endpoint — secured by private key in production (use ADMIN_API_KEY middleware)
const verifySchema = z.object({
  address:         z.string().regex(/^0x[0-9a-fA-F]{40}$/),
  approve:         z.boolean(),
  creditTier:      z.number().int().min(1).max(5).optional(),
  kybValidityDays: z.number().int().min(30).max(730).default(365),
  rejectionReason: z.string().optional(),
});

kybRoutes.post(
  "/verify",
  zValidator("json", verifySchema),
  async (c) => {
    const body  = c.req.valid("json");
    const key   = body.address.toLowerCase();
    const app   = applications.get(key);

    if (!app) return c.json({ error: "Application not found" }, 404);

    if (!body.approve) {
      app.status          = "rejected";
      app.reviewedAt      = new Date().toISOString();
      app.rejectionReason = body.rejectionReason;
      applications.set(key, app);
      return c.json({ message: "Application rejected" });
    }

    // Call KYBRegistry.verify on-chain
    const PRIVATE_KEY   = process.env.VERIFIER_PRIVATE_KEY as `0x${string}` | undefined;
    const REGISTRY_ADDR = process.env.KYB_REGISTRY_ADDRESS as `0x${string}` | undefined;

    if (!PRIVATE_KEY || !REGISTRY_ADDR) {
      // Simulation mode for development
      app.status     = "approved";
      app.reviewedAt = new Date().toISOString();
      applications.set(key, app);
      return c.json({ message: "Approved (simulation — set VERIFIER_PRIVATE_KEY to go on-chain)" });
    }

    const account = privateKeyToAccount(PRIVATE_KEY);
    const client  = createWalletClient({ account, chain: arbitrumSepolia, transport: http() });

    const KYB_ABI = [{
      name: "verify",
      type: "function",
      inputs: [
        { name: "entity",          type: "address" },
        { name: "name_",           type: "string"  },
        { name: "jurisdiction_",   type: "string"  },
        { name: "creditTier_",     type: "uint8"   },
        { name: "kybValidityDays", type: "uint256" },
      ],
      outputs: [{ name: "tokenId", type: "uint256" }],
    }] as const;

    const txHash = await client.writeContract({
      address: REGISTRY_ADDR,
      abi:     KYB_ABI,
      functionName: "verify",
      args: [
        body.address as `0x${string}`,
        app.data.companyName,
        app.data.jurisdiction,
        body.creditTier ?? app.data.creditTier ?? 2,
        BigInt(body.kybValidityDays),
      ],
    });

    app.status     = "approved";
    app.reviewedAt = new Date().toISOString();
    applications.set(key, app);

    return c.json({ message: "Entity verified on-chain", txHash });
  }
);
