"use client";

import { useState } from "react";
import Link from "next/link";
import { useAccount, useChainId, useReadContract } from "wagmi";
import { ADDRESSES, INVOICE_NFT_ABI } from "@/lib/contracts";
import { formatUSDC, formatDate, INVOICE_STATUS_LABELS, INVOICE_STATUS_COLORS } from "@/lib/utils";
import { cn } from "@/lib/utils";

type TabType = "all" | "mine";

export default function InvoicesPage() {
  const { address, isConnected } = useAccount();
  const chainId = useChainId();
  const addrs   = ADDRESSES[chainId as keyof typeof ADDRESSES] ?? ADDRESSES[421614];
  const [tab, setTab] = useState<TabType>("all");

  const { data: totalSupply } = useReadContract({
    address: addrs.InvoiceNFT as `0x${string}`,
    abi: INVOICE_NFT_ABI,
    functionName: "totalSupply",
  });

  // In production: query via The Graph for paginated results
  const invoiceIds = totalSupply
    ? Array.from({ length: Math.min(Number(totalSupply), 20) }, (_, i) => BigInt(i))
    : [];

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold">Invoices</h1>
          <p className="text-gray-400 text-sm mt-1">{totalSupply?.toString() ?? "—"} total NFTs on-chain</p>
        </div>
        {isConnected && (
          <Link href="/invoices/new" className="btn-primary text-sm">
            + New Invoice
          </Link>
        )}
      </div>

      {/* Tabs */}
      <div className="flex gap-2 border-b border-gray-800 pb-0">
        {(["all", "mine"] as TabType[]).map((t) => (
          <button
            key={t}
            onClick={() => setTab(t)}
            className={cn(
              "px-4 py-2 text-sm font-medium border-b-2 transition-colors capitalize -mb-px",
              tab === t
                ? "border-indigo-500 text-indigo-400"
                : "border-transparent text-gray-400 hover:text-gray-200"
            )}
          >
            {t === "all" ? "All Invoices" : "My Invoices"}
          </button>
        ))}
      </div>

      {/* Invoice list */}
      {invoiceIds.length === 0 ? (
        <div className="text-center py-16 text-gray-500">
          <p>No invoices found.</p>
          {isConnected && (
            <Link href="/invoices/new" className="text-indigo-400 hover:underline mt-2 inline-block">
              Create the first one →
            </Link>
          )}
        </div>
      ) : (
        <div className="space-y-3">
          {invoiceIds.map((id) => (
            <InvoiceRow key={id.toString()} tokenId={id} address={addrs} userAddress={address} tab={tab} />
          ))}
        </div>
      )}
    </div>
  );
}

function InvoiceRow({
  tokenId,
  address: addrs,
  userAddress,
  tab,
}: {
  tokenId: bigint;
  address: (typeof ADDRESSES)[421614];
  userAddress?: string;
  tab: TabType;
}) {
  const { data: invoice } = useReadContract({
    address: addrs.InvoiceNFT as `0x${string}`,
    abi: INVOICE_NFT_ABI,
    functionName: "getInvoice",
    args: [tokenId],
  });

  if (!invoice) return null;
  if (tab === "mine" && invoice.supplier.toLowerCase() !== userAddress?.toLowerCase()) return null;

  return (
    <Link
      href={`/invoices/${tokenId}`}
      className="card flex items-center gap-4 hover:border-gray-700 transition-colors cursor-pointer"
    >
      <div className="flex-1 min-w-0">
        <div className="flex items-center gap-2">
          <span className="text-sm font-mono text-gray-400">#{tokenId.toString()}</span>
          <span className={cn("badge", "bg-gray-800", INVOICE_STATUS_COLORS[invoice.status])}>
            {INVOICE_STATUS_LABELS[invoice.status]}
          </span>
          {invoice.goodsDelivered && (
            <span className="badge bg-green-900/50 text-green-400">Delivered</span>
          )}
        </div>
        <p className="text-sm text-gray-500 mt-1 truncate">
          Buyer: {invoice.buyer.slice(0, 10)}...
        </p>
      </div>
      <div className="text-right">
        <p className="font-semibold text-white">{formatUSDC(invoice.faceValue)}</p>
        <p className="text-xs text-gray-500">Due {formatDate(invoice.dueAt)}</p>
      </div>
    </Link>
  );
}
