import { Hono } from "hono";
import { zValidator } from "@hono/zod-validator";
import { z } from "zod";

/**
 * IPFS Routes — upload invoice metadata and documents via Pinata.
 *
 * POST /ipfs/metadata  — Upload invoice JSON metadata, returns IPFS CID
 * POST /ipfs/document  — Upload raw document (PDF/image), returns CID + hash
 */

const metadataSchema = z.object({
  invoiceNumber: z.string(),
  supplier:      z.object({ address: z.string(), name: z.string() }),
  buyer:         z.object({ address: z.string(), name: z.string() }),
  faceValue:     z.string(),
  currency:      z.string().default("USDC"),
  issuedAt:      z.string(),
  dueAt:         z.string(),
  lineItems:     z.array(z.object({
    description: z.string(),
    quantity:    z.number(),
    unitPrice:   z.string(),
    total:       z.string(),
  })).optional(),
  terms:         z.string().optional(),
});

export const ipfsRoutes = new Hono();

ipfsRoutes.post(
  "/metadata",
  zValidator("json", metadataSchema),
  async (c) => {
    const body     = c.req.valid("json");
    const PINATA_KEY    = process.env.PINATA_API_KEY;
    const PINATA_SECRET = process.env.PINATA_SECRET_KEY;

    if (!PINATA_KEY || !PINATA_SECRET) {
      // Dev mode: return mock CID
      const mockCid = `Qm${Buffer.from(JSON.stringify(body)).toString("base64").slice(0, 44)}`;
      return c.json({ cid: mockCid, url: `ipfs://${mockCid}` });
    }

    const payload = {
      pinataContent: {
        name:        `ChainFlow Invoice #${body.invoiceNumber}`,
        description: `Trade invoice from ${body.supplier.name} to ${body.buyer.name}`,
        image:       "ipfs://QmChainFlowLogo",  // placeholder
        attributes:  [
          { trait_type: "Face Value",  value: body.faceValue     },
          { trait_type: "Currency",    value: body.currency       },
          { trait_type: "Due Date",    value: body.dueAt          },
          { trait_type: "Supplier",    value: body.supplier.name  },
          { trait_type: "Buyer",       value: body.buyer.name     },
        ],
        ...body,
      },
      pinataMetadata: {
        name: `chainflow-invoice-${body.invoiceNumber}.json`,
      },
    };

    const res = await fetch("https://api.pinata.cloud/pinning/pinJSONToIPFS", {
      method: "POST",
      headers: {
        "Content-Type":    "application/json",
        "pinata_api_key":    PINATA_KEY,
        "pinata_secret_api_key": PINATA_SECRET,
      },
      body: JSON.stringify(payload),
    });

    if (!res.ok) {
      return c.json({ error: "IPFS upload failed" }, 502);
    }

    const data = await res.json() as { IpfsHash: string };
    return c.json({
      cid: data.IpfsHash,
      url: `ipfs://${data.IpfsHash}`,
    }, 201);
  }
);

ipfsRoutes.get("/gateway/:cid", async (c) => {
  const cid = c.req.param("cid");
  // Proxy through public gateway
  const res = await fetch(`https://ipfs.io/ipfs/${cid}`);
  if (!res.ok) return c.json({ error: "Not found" }, 404);
  const data = await res.json();
  return c.json(data);
});
