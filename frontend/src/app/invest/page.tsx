"use client";

import { useState } from "react";
import { useAccount, useChainId, useReadContract, useWriteContract, useWaitForTransactionReceipt } from "wagmi";
import { parseUnits } from "viem";
import { ADDRESSES, LENDING_POOL_ABI, ERC20_ABI } from "@/lib/contracts";
import { formatUSDC } from "@/lib/utils";

const TRANCHE_INFO = [
  {
    label: "Senior",
    color: "indigo",
    pct: 60,
    desc: "First-loss protection. Lowest risk, stable ~6–8% APY.",
    risk: "Low",
  },
  {
    label: "Mezzanine",
    color: "purple",
    pct: 25,
    desc: "Moderate risk/reward. Target ~10–14% APY.",
    risk: "Medium",
  },
  {
    label: "Junior",
    color: "pink",
    pct: 15,
    desc: "Highest risk, highest upside. Target ~18–25% APY.",
    risk: "High",
  },
];

export default function InvestPage() {
  const { address, isConnected } = useAccount();
  const chainId  = useChainId();
  const addrs    = ADDRESSES[chainId as keyof typeof ADDRESSES] ?? ADDRESSES[421614];

  const [depositAmount, setDepositAmount] = useState("");
  const [withdrawShares, setWithdrawShares] = useState("");

  const { data: liquidity }  = useReadContract({
    address: addrs.LendingPool as `0x${string}`,
    abi: LENDING_POOL_ABI,
    functionName: "availableLiquidity",
  });

  const { data: exchangeRate } = useReadContract({
    address: addrs.LendingPool as `0x${string}`,
    abi: LENDING_POOL_ABI,
    functionName: "exchangeRate",
  });

  const { data: myShares } = useReadContract({
    address: addrs.LendingPool as `0x${string}`,
    abi: LENDING_POOL_ABI,
    functionName: "lenderShares",
    args: address ? [address] : undefined,
    query: { enabled: isConnected },
  });

  const { data: usdcBalance } = useReadContract({
    address: addrs.USDC as `0x${string}`,
    abi: ERC20_ABI,
    functionName: "balanceOf",
    args: address ? [address] : undefined,
    query: { enabled: isConnected },
  });

  const { writeContract: approve, data: approveTx } = useWriteContract();
  const { writeContract: deposit, data: depositTx, isPending: isDepositing } = useWriteContract();
  const { writeContract: withdraw, isPending: isWithdrawing } = useWriteContract();

  const { isSuccess: approveOk } = useWaitForTransactionReceipt({ hash: approveTx });
  const { isSuccess: depositOk } = useWaitForTransactionReceipt({ hash: depositTx });

  const myShareValue = myShares && exchangeRate
    ? (myShares * exchangeRate) / BigInt(1e18)
    : 0n;

  function handleDeposit() {
    const amount = parseUnits(depositAmount, 6);
    if (!approveOk) {
      approve({
        address: addrs.USDC as `0x${string}`,
        abi: ERC20_ABI,
        functionName: "approve",
        args: [addrs.LendingPool as `0x${string}`, amount],
      });
    } else {
      deposit({
        address: addrs.LendingPool as `0x${string}`,
        abi: LENDING_POOL_ABI,
        functionName: "deposit",
        args: [amount],
      });
    }
  }

  function handleWithdraw() {
    withdraw({
      address: addrs.LendingPool as `0x${string}`,
      abi: LENDING_POOL_ABI,
      functionName: "withdraw",
      args: [parseUnits(withdrawShares, 6)],
    });
  }

  return (
    <div className="space-y-8">
      <div>
        <h1 className="text-2xl font-bold">Invest</h1>
        <p className="text-gray-400 text-sm mt-1">
          Deposit USDC to earn yield from invoice-backed financing.
        </p>
      </div>

      {/* Pool stats */}
      <div className="grid grid-cols-3 gap-4">
        <div className="stat-card">
          <p className="text-xs text-gray-500 uppercase tracking-wide">Pool Liquidity</p>
          <p className="text-xl font-bold">{liquidity ? formatUSDC(liquidity) : "—"}</p>
        </div>
        <div className="stat-card">
          <p className="text-xs text-gray-500 uppercase tracking-wide">Your Deposit</p>
          <p className="text-xl font-bold">{myShareValue ? formatUSDC(myShareValue) : "—"}</p>
        </div>
        <div className="stat-card">
          <p className="text-xs text-gray-500 uppercase tracking-wide">Your Wallet</p>
          <p className="text-xl font-bold">{usdcBalance ? formatUSDC(usdcBalance) : "—"}</p>
        </div>
      </div>

      {/* Tranche info */}
      <div>
        <h2 className="font-semibold mb-3">Risk Tranches</h2>
        <div className="grid md:grid-cols-3 gap-4">
          {TRANCHE_INFO.map((t) => (
            <div key={t.label} className={`card border-${t.color}-800/50`}>
              <div className="flex items-center justify-between mb-2">
                <span className={`font-semibold text-${t.color}-400`}>{t.label}</span>
                <span className="badge bg-gray-800 text-gray-400">{t.pct}% allocation</span>
              </div>
              <p className="text-sm text-gray-400 mb-3">{t.desc}</p>
              <div className="flex justify-between text-xs">
                <span className="text-gray-500">Risk</span>
                <span className={`text-${t.color}-400`}>{t.risk}</span>
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* Deposit / Withdraw */}
      {isConnected ? (
        <div className="grid md:grid-cols-2 gap-6">
          <div className="card space-y-4">
            <h3 className="font-semibold">Deposit USDC</h3>
            <input
              className="input"
              type="number"
              placeholder="Amount in USDC"
              min="100"
              value={depositAmount}
              onChange={(e) => setDepositAmount(e.target.value)}
            />
            {depositOk ? (
              <p className="text-green-400 text-sm">Deposit successful!</p>
            ) : (
              <button
                onClick={handleDeposit}
                disabled={isDepositing || !depositAmount}
                className="btn-primary w-full"
              >
                {!approveOk ? "Approve USDC" : isDepositing ? "Depositing..." : "Deposit"}
              </button>
            )}
          </div>

          <div className="card space-y-4">
            <h3 className="font-semibold">Withdraw</h3>
            <div className="text-sm text-gray-400">
              Your shares: <span className="text-white">{myShares?.toString() ?? "0"}</span>
            </div>
            <input
              className="input"
              type="number"
              placeholder="Shares to withdraw"
              value={withdrawShares}
              onChange={(e) => setWithdrawShares(e.target.value)}
            />
            <button
              onClick={handleWithdraw}
              disabled={isWithdrawing || !withdrawShares}
              className="btn-secondary w-full"
            >
              {isWithdrawing ? "Withdrawing..." : "Withdraw"}
            </button>
          </div>
        </div>
      ) : (
        <div className="text-center py-10 text-gray-500">
          Connect your wallet to deposit or withdraw.
        </div>
      )}
    </div>
  );
}
