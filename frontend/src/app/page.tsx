"use client";

import { useAccount, useReadContract, useChainId } from "wagmi";
import { ADDRESSES, LENDING_POOL_ABI, INVOICE_NFT_ABI, AUCTION_ENGINE_ABI, CFT_ABI } from "@/lib/contracts";
import { formatUSDC, formatCFT } from "@/lib/utils";
import { AreaChart, Area, XAxis, YAxis, Tooltip, ResponsiveContainer } from "recharts";
import Link from "next/link";

// Mock TVL history for chart (replace with The Graph data)
const tvlData = [
  { date: "Jan", tvl: 0 },
  { date: "Feb", tvl: 1200000 },
  { date: "Mar", tvl: 3400000 },
  { date: "Apr", tvl: 5100000 },
  { date: "May", tvl: 8700000 },
  { date: "Jun", tvl: 12400000 },
];

export default function DashboardPage() {
  const { address, isConnected } = useAccount();
  const chainId = useChainId();
  const addrs = ADDRESSES[chainId as keyof typeof ADDRESSES] ?? ADDRESSES[421614];

  const { data: liquidity } = useReadContract({
    address: addrs.LendingPool as `0x${string}`,
    abi: LENDING_POOL_ABI,
    functionName: "availableLiquidity",
  });

  const { data: totalInvoices } = useReadContract({
    address: addrs.InvoiceNFT as `0x${string}`,
    abi: INVOICE_NFT_ABI,
    functionName: "totalSupply",
  });

  const { data: totalAuctions } = useReadContract({
    address: addrs.AuctionEngine as `0x${string}`,
    abi: AUCTION_ENGINE_ABI,
    functionName: "totalAuctions",
  });

  const { data: cftBalance } = useReadContract({
    address: addrs.CFToken as `0x${string}`,
    abi: CFT_ABI,
    functionName: "balanceOf",
    args: address ? [address] : undefined,
    query: { enabled: isConnected },
  });

  return (
    <div className="space-y-8">
      {/* Hero */}
      <div className="text-center py-10 space-y-4">
        <h1 className="text-4xl font-bold bg-gradient-to-r from-indigo-400 to-purple-400 bg-clip-text text-transparent">
          Decentralized Supply Chain Finance
        </h1>
        <p className="text-gray-400 max-w-xl mx-auto">
          Finance your invoices instantly. Earn yield on verified trade receivables.
          All on-chain, transparent, and composable.
        </p>
        {!isConnected && (
          <p className="text-sm text-indigo-400">Connect wallet to get started →</p>
        )}
      </div>

      {/* Stats grid */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <StatCard
          label="Available Liquidity"
          value={liquidity ? formatUSDC(liquidity) : "—"}
          sub="USDC in pool"
        />
        <StatCard
          label="Total Invoices"
          value={totalInvoices?.toString() ?? "—"}
          sub="NFTs minted"
        />
        <StatCard
          label="Total Auctions"
          value={totalAuctions?.toString() ?? "—"}
          sub="financing rounds"
        />
        <StatCard
          label="Your CFT"
          value={cftBalance ? formatCFT(cftBalance) : isConnected ? "0 CFT" : "—"}
          sub="governance tokens"
        />
      </div>

      {/* TVL chart */}
      <div className="card">
        <h2 className="font-semibold text-lg mb-4">Total Value Locked</h2>
        <ResponsiveContainer width="100%" height={200}>
          <AreaChart data={tvlData}>
            <defs>
              <linearGradient id="tvlGrad" x1="0" y1="0" x2="0" y2="1">
                <stop offset="5%"  stopColor="#6366f1" stopOpacity={0.3} />
                <stop offset="95%" stopColor="#6366f1" stopOpacity={0}   />
              </linearGradient>
            </defs>
            <XAxis dataKey="date" stroke="#4b5563" tick={{ fill: "#9ca3af", fontSize: 12 }} />
            <YAxis stroke="#4b5563" tick={{ fill: "#9ca3af", fontSize: 12 }}
              tickFormatter={(v) => `$${(v / 1e6).toFixed(1)}M`} />
            <Tooltip
              contentStyle={{ backgroundColor: "#111827", border: "1px solid #374151" }}
              labelStyle={{ color: "#e5e7eb" }}
              formatter={(v: number) => [`$${(v / 1e6).toFixed(2)}M`, "TVL"]}
            />
            <Area type="monotone" dataKey="tvl" stroke="#6366f1" fill="url(#tvlGrad)" strokeWidth={2} />
          </AreaChart>
        </ResponsiveContainer>
      </div>

      {/* Quick actions */}
      <div className="grid md:grid-cols-3 gap-4">
        <ActionCard
          title="Create Invoice"
          desc="Suppliers: tokenize your trade receivables and access instant financing."
          href="/invoices/new"
          cta="New Invoice"
        />
        <ActionCard
          title="Browse Auctions"
          desc="Lenders: bid on invoice-backed financing at your preferred rate."
          href="/auctions"
          cta="View Auctions"
        />
        <ActionCard
          title="Earn Yield"
          desc="Invest in risk-adjusted tranches and earn stable USDC yield."
          href="/invest"
          cta="Start Earning"
        />
      </div>
    </div>
  );
}

function StatCard({ label, value, sub }: { label: string; value: string; sub: string }) {
  return (
    <div className="stat-card">
      <p className="text-xs text-gray-500 uppercase tracking-wide">{label}</p>
      <p className="text-2xl font-bold text-white">{value}</p>
      <p className="text-xs text-gray-500">{sub}</p>
    </div>
  );
}

function ActionCard({ title, desc, href, cta }: {
  title: string; desc: string; href: string; cta: string;
}) {
  return (
    <div className="card flex flex-col gap-3">
      <h3 className="font-semibold text-white">{title}</h3>
      <p className="text-sm text-gray-400 flex-1">{desc}</p>
      <Link href={href} className="btn-primary text-center text-sm">{cta}</Link>
    </div>
  );
}
