"use client";

import { useState } from "react";
import { useAccount, useChainId, useReadContract, useWriteContract, useWaitForTransactionReceipt } from "wagmi";
import { parseUnits } from "viem";
import { ADDRESSES, AUCTION_ENGINE_ABI, ERC20_ABI } from "@/lib/contracts";
import { formatUSDC, formatAPR, formatDate, AUCTION_STATUS_LABELS } from "@/lib/utils";
import { cn } from "@/lib/utils";

export default function AuctionsPage() {
  const { isConnected } = useAccount();
  const chainId = useChainId();
  const addrs   = ADDRESSES[chainId as keyof typeof ADDRESSES] ?? ADDRESSES[421614];

  const { data: totalAuctions } = useReadContract({
    address: addrs.AuctionEngine as `0x${string}`,
    abi: AUCTION_ENGINE_ABI,
    functionName: "totalAuctions",
  });

  const auctionIds = totalAuctions
    ? Array.from({ length: Math.min(Number(totalAuctions), 20) }, (_, i) => BigInt(i + 1))
    : [];

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold">Financing Auctions</h1>
        <p className="text-gray-400 text-sm mt-1">
          Bid on invoice-backed financing. Lowest APR wins.
        </p>
      </div>

      {auctionIds.length === 0 ? (
        <div className="text-center py-16 text-gray-500">No active auctions.</div>
      ) : (
        <div className="space-y-4">
          {auctionIds.map((id) => (
            <AuctionCard key={id.toString()} auctionId={id} addrs={addrs} isConnected={isConnected} />
          ))}
        </div>
      )}
    </div>
  );
}

function AuctionCard({
  auctionId,
  addrs,
  isConnected,
}: {
  auctionId: bigint;
  addrs: (typeof ADDRESSES)[421614];
  isConnected: boolean;
}) {
  const [bidAmount, setBidAmount] = useState("");
  const [bidApr, setBidApr] = useState("");
  const [showBid, setShowBid] = useState(false);

  const { data: auction } = useReadContract({
    address: addrs.AuctionEngine as `0x${string}`,
    abi: AUCTION_ENGINE_ABI,
    functionName: "getAuction",
    args: [auctionId],
  });

  const { writeContract: approve, data: approveTx } = useWriteContract();
  const { writeContract: bid, data: bidTx, isPending } = useWriteContract();
  const { writeContract: settle } = useWriteContract();

  const { isSuccess: approveOk } = useWaitForTransactionReceipt({ hash: approveTx });
  const { isSuccess: bidOk }     = useWaitForTransactionReceipt({ hash: bidTx });

  if (!auction) return null;

  const isOpen   = auction.status === 0;
  const now      = BigInt(Math.floor(Date.now() / 1000));
  const canSettle = isOpen && now >= auction.endTime;
  const fillPct  = auction.requestedAmount > 0n
    ? Number((auction.filledAmount * 100n) / auction.requestedAmount)
    : 0;

  function handleBid() {
    const amount = parseUnits(bidAmount, 6);
    const aprBps = BigInt(Math.round(parseFloat(bidApr) * 100));

    // Step 1: approve USDC
    approve({
      address: addrs.USDC as `0x${string}`,
      abi: ERC20_ABI,
      functionName: "approve",
      args: [addrs.AuctionEngine as `0x${string}`, amount],
    });
  }

  // After approve succeeds, place bid
  if (approveOk && bidAmount && bidApr && !bidOk) {
    const amount = parseUnits(bidAmount, 6);
    const aprBps = BigInt(Math.round(parseFloat(bidApr) * 100));
    bid({
      address: addrs.AuctionEngine as `0x${string}`,
      abi: AUCTION_ENGINE_ABI,
      functionName: "placeBid",
      args: [auctionId, amount, aprBps],
    });
  }

  return (
    <div className="card space-y-4">
      <div className="flex items-start justify-between">
        <div>
          <div className="flex items-center gap-2">
            <span className="text-sm font-mono text-gray-400">Auction #{auctionId.toString()}</span>
            <span className={cn(
              "badge",
              isOpen ? "bg-green-900/50 text-green-400" : "bg-gray-800 text-gray-400"
            )}>
              {AUCTION_STATUS_LABELS[auction.status]}
            </span>
          </div>
          <p className="text-xs text-gray-500 mt-1">
            Invoice #{auction.tokenId.toString()} · Ends {formatDate(auction.endTime)}
          </p>
        </div>
        <div className="text-right">
          <p className="font-bold text-lg text-white">{formatUSDC(auction.requestedAmount)}</p>
          <p className="text-xs text-gray-500">Max APR: {formatAPR(auction.maxAprBps)}</p>
        </div>
      </div>

      {/* Fill progress */}
      <div>
        <div className="flex justify-between text-xs text-gray-500 mb-1">
          <span>Filled</span>
          <span>{formatUSDC(auction.filledAmount)} ({fillPct}%)</span>
        </div>
        <div className="h-1.5 bg-gray-800 rounded-full overflow-hidden">
          <div
            className="h-full bg-indigo-500 rounded-full transition-all"
            style={{ width: `${fillPct}%` }}
          />
        </div>
      </div>

      {/* Actions */}
      {isOpen && isConnected && (
        <div>
          {!showBid ? (
            <button onClick={() => setShowBid(true)} className="btn-primary text-sm">
              Place Bid
            </button>
          ) : (
            <div className="space-y-3 border-t border-gray-800 pt-3">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="text-xs text-gray-400 mb-1 block">Amount (USDC)</label>
                  <input
                    className="input text-sm"
                    type="number"
                    placeholder="1000"
                    value={bidAmount}
                    onChange={(e) => setBidAmount(e.target.value)}
                  />
                </div>
                <div>
                  <label className="text-xs text-gray-400 mb-1 block">APR (%)</label>
                  <input
                    className="input text-sm"
                    type="number"
                    step="0.01"
                    max={(Number(auction.maxAprBps) / 100).toString()}
                    placeholder="10.00"
                    value={bidApr}
                    onChange={(e) => setBidApr(e.target.value)}
                  />
                </div>
              </div>
              <div className="flex gap-2">
                <button onClick={handleBid} disabled={isPending} className="btn-primary text-sm flex-1">
                  {approveOk ? (isPending ? "Bidding..." : "Submit Bid") : "Approve & Bid"}
                </button>
                <button onClick={() => setShowBid(false)} className="btn-secondary text-sm">
                  Cancel
                </button>
              </div>
              {bidOk && <p className="text-green-400 text-sm">Bid placed!</p>}
            </div>
          )}
        </div>
      )}

      {canSettle && (
        <button
          onClick={() => settle({
            address: addrs.AuctionEngine as `0x${string}`,
            abi: AUCTION_ENGINE_ABI,
            functionName: "settleAuction",
            args: [auctionId],
          })}
          className="btn-secondary text-sm w-full"
        >
          Settle Auction
        </button>
      )}

      {auction.status === 1 && (
        <div className="text-sm text-gray-400 border-t border-gray-800 pt-3">
          Settled · Clearing APR: <span className="text-indigo-400">{formatAPR(auction.clearingAprBps)}</span>
          · Filled: {formatUSDC(auction.filledAmount)}
        </div>
      )}
    </div>
  );
}
