import { serve } from "@hono/node-server";
import { Hono } from "hono";
import { cors } from "hono/cors";
import { logger } from "hono/logger";
import { prettyJSON } from "hono/pretty-json";

import { kybRoutes }      from "./routes/kyb.js";
import { invoiceRoutes }  from "./routes/invoices.js";
import { ipfsRoutes }     from "./routes/ipfs.js";
import { healthRoutes }   from "./routes/health.js";

const app = new Hono();

// ── Middleware ─────────────────────────────────────────────────────────────────
app.use("*", logger());
app.use("*", prettyJSON());
app.use("*", cors({
  origin: process.env.FRONTEND_URL ?? "http://localhost:3000",
  allowMethods: ["GET", "POST", "PUT", "DELETE", "OPTIONS"],
  allowHeaders: ["Content-Type", "Authorization"],
}));

// ── Routes ────────────────────────────────────────────────────────────────────
app.route("/health",   healthRoutes);
app.route("/kyb",      kybRoutes);
app.route("/invoices", invoiceRoutes);
app.route("/ipfs",     ipfsRoutes);

app.notFound((c) => c.json({ error: "Not found" }, 404));
app.onError((err, c) => {
  console.error(err);
  return c.json({ error: err.message }, 500);
});

const port = parseInt(process.env.PORT ?? "3001");
console.log(`ChainFlow API running on http://localhost:${port}`);

serve({ fetch: app.fetch, port });

export default app;
