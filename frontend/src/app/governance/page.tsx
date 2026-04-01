"use client";

import { useAccount, useChainId, useReadContract } from "wagmi";
import { ADDRESSES, CFT_ABI } from "@/lib/contracts";
import { formatCFT } from "@/lib/utils";

const MOCK_PROPOSALS = [
  {
    id: "1",
    title: "Increase Junior Tranche APR Boost from 5% to 7%",
    status: "Active",
    votes: { for: 2_400_000, against: 800_000 },
    ends: "2026-04-08",
  },
  {
    id: "2",
    title: "Add SGX-verified Singaporean suppliers to KYB fast-track",
    status: "Succeeded",
    votes: { for: 5_100_000, against: 200_000 },
    ends: "2026-03-25",
  },
  {
    id: "3",
    title: "Reduce platform fee from 0.5% to 0.3%",
    status: "Defeated",
    votes: { for: 1_000_000, against: 3_200_000 },
    ends: "2026-03-18",
  },
];

const STATUS_COLORS: Record<string, string> = {
  Active:    "bg-green-900/50 text-green-400",
  Succeeded: "bg-indigo-900/50 text-indigo-400",
  Defeated:  "bg-red-900/50 text-red-400",
  Queued:    "bg-yellow-900/50 text-yellow-400",
};

export default function GovernancePage() {
  const { address, isConnected } = useAccount();
  const chainId  = useChainId();
  const addrs    = ADDRESSES[chainId as keyof typeof ADDRESSES] ?? ADDRESSES[421614];

  const { data: cftBalance } = useReadContract({
    address: addrs.CFToken as `0x${string}`,
    abi: CFT_ABI,
    functionName: "balanceOf",
    args: address ? [address] : undefined,
    query: { enabled: isConnected },
  });

  return (
    <div className="space-y-8">
      <div className="flex items-start justify-between">
        <div>
          <h1 className="text-2xl font-bold">Governance</h1>
          <p className="text-gray-400 text-sm mt-1">
            CFT holders vote on protocol parameters and treasury allocation.
          </p>
        </div>
        {isConnected && (
          <div className="card text-right">
            <p className="text-xs text-gray-500">Voting Power</p>
            <p className="font-bold text-indigo-400">{cftBalance ? formatCFT(cftBalance) : "0 CFT"}</p>
          </div>
        )}
      </div>

      {/* Governance parameters */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
        {[
          { label: "Voting Delay",    value: "1 day"     },
          { label: "Voting Period",   value: "5 days"    },
          { label: "Quorum",          value: "4%"        },
          { label: "Timelock",        value: "2 days"    },
        ].map(({ label, value }) => (
          <div key={label} className="stat-card">
            <p className="text-xs text-gray-500">{label}</p>
            <p className="font-semibold text-white">{value}</p>
          </div>
        ))}
      </div>

      {/* Proposals */}
      <div>
        <div className="flex items-center justify-between mb-4">
          <h2 className="font-semibold text-lg">Proposals</h2>
          <button className="btn-secondary text-sm" disabled={!isConnected}>
            + New Proposal
          </button>
        </div>

        <div className="space-y-4">
          {MOCK_PROPOSALS.map((p) => {
            const total     = p.votes.for + p.votes.against;
            const forPct    = Math.round((p.votes.for / total) * 100);
            const againstPct = 100 - forPct;

            return (
              <div key={p.id} className="card space-y-3">
                <div className="flex items-start justify-between gap-4">
                  <div>
                    <p className="font-medium text-white">{p.title}</p>
                    <p className="text-xs text-gray-500 mt-0.5">
                      #{p.id} · Ends {p.ends}
                    </p>
                  </div>
                  <span className={`badge whitespace-nowrap ${STATUS_COLORS[p.status] ?? ""}`}>
                    {p.status}
                  </span>
                </div>

                {/* Vote bar */}
                <div>
                  <div className="flex text-xs text-gray-500 mb-1 justify-between">
                    <span>For {forPct}% ({(p.votes.for / 1e6).toFixed(1)}M CFT)</span>
                    <span>Against {againstPct}% ({(p.votes.against / 1e6).toFixed(1)}M CFT)</span>
                  </div>
                  <div className="h-2 bg-gray-800 rounded-full overflow-hidden flex">
                    <div className="bg-green-500 h-full" style={{ width: `${forPct}%` }} />
                    <div className="bg-red-500 h-full"   style={{ width: `${againstPct}%` }} />
                  </div>
                </div>

                {p.status === "Active" && isConnected && (
                  <div className="flex gap-2 pt-1">
                    <button className="btn-primary text-sm flex-1">Vote For</button>
                    <button className="btn-secondary text-sm flex-1">Vote Against</button>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
