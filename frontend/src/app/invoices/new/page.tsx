"use client";

import { useState } from "react";
import { useAccount, useChainId, useWriteContract, useWaitForTransactionReceipt } from "wagmi";
import { parseUnits, keccak256, toUtf8Bytes } from "viem";
import { ADDRESSES, INVOICE_FACTORY_ABI } from "@/lib/contracts";
import { useRouter } from "next/navigation";

export default function NewInvoicePage() {
  const { address, isConnected } = useAccount();
  const chainId  = useChainId();
  const router   = useRouter();
  const addrs    = ADDRESSES[chainId as keyof typeof ADDRESSES] ?? ADDRESSES[421614];

  const [form, setForm] = useState({
    buyer:     "",
    faceValue: "",
    dueDate:   "",
    docNote:   "",
  });

  const { writeContract, data: txHash, isPending } = useWriteContract();
  const { isLoading: isConfirming, isSuccess } = useWaitForTransactionReceipt({ hash: txHash });

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();

    const dueAt   = BigInt(Math.floor(new Date(form.dueDate).getTime() / 1000));
    const amount  = parseUnits(form.faceValue, 6);
    const docHash = keccak256(toUtf8Bytes(form.docNote || "chainflow-invoice"));

    writeContract({
      address:      addrs.InvoiceFactory as `0x${string}`,
      abi:          INVOICE_FACTORY_ABI,
      functionName: "proposeInvoice",
      args:         [form.buyer as `0x${string}`, amount, dueAt, docHash, ""],
    });
  }

  if (isSuccess) {
    setTimeout(() => router.push("/invoices"), 2000);
  }

  if (!isConnected) {
    return (
      <div className="text-center py-16 text-gray-400">
        Connect your wallet to create an invoice.
      </div>
    );
  }

  return (
    <div className="max-w-lg mx-auto space-y-6">
      <div>
        <h1 className="text-2xl font-bold">New Invoice</h1>
        <p className="text-gray-400 text-sm mt-1">
          Propose a trade invoice. The buyer must counter-sign within 7 days.
        </p>
      </div>

      <form onSubmit={handleSubmit} className="card space-y-4">
        <div>
          <label className="block text-sm text-gray-400 mb-1">Buyer Address</label>
          <input
            className="input"
            placeholder="0x..."
            value={form.buyer}
            onChange={(e) => setForm({ ...form, buyer: e.target.value })}
            required
            pattern="^0x[0-9a-fA-F]{40}$"
          />
        </div>

        <div>
          <label className="block text-sm text-gray-400 mb-1">Face Value (USDC)</label>
          <input
            className="input"
            type="number"
            min="1000"
            step="0.01"
            placeholder="10000.00"
            value={form.faceValue}
            onChange={(e) => setForm({ ...form, faceValue: e.target.value })}
            required
          />
        </div>

        <div>
          <label className="block text-sm text-gray-400 mb-1">Due Date</label>
          <input
            className="input"
            type="date"
            min={new Date(Date.now() + 2 * 86400000).toISOString().split("T")[0]}
            value={form.dueDate}
            onChange={(e) => setForm({ ...form, dueDate: e.target.value })}
            required
          />
        </div>

        <div>
          <label className="block text-sm text-gray-400 mb-1">Document Reference</label>
          <input
            className="input"
            placeholder="PO number, IPFS CID, or description"
            value={form.docNote}
            onChange={(e) => setForm({ ...form, docNote: e.target.value })}
          />
          <p className="text-xs text-gray-600 mt-1">Hashed on-chain — buyer can verify authenticity.</p>
        </div>

        {isSuccess ? (
          <div className="text-green-400 text-sm text-center py-2">
            Invoice proposed! Redirecting...
          </div>
        ) : (
          <button
            type="submit"
            disabled={isPending || isConfirming}
            className="btn-primary w-full"
          >
            {isPending ? "Confirm in wallet..." : isConfirming ? "Submitting..." : "Propose Invoice"}
          </button>
        )}
      </form>

      <div className="card text-sm text-gray-500 space-y-2">
        <p className="font-medium text-gray-400">How it works</p>
        <ol className="list-decimal list-inside space-y-1">
          <li>You propose the invoice (requires KYB verification)</li>
          <li>Buyer counter-signs on-chain within 7 days</li>
          <li>Invoice NFT is minted to your wallet</li>
          <li>Create a financing auction on the NFT</li>
        </ol>
      </div>
    </div>
  );
}
