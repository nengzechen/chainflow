import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";
import { formatUnits } from "viem";

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

export function formatUSDC(amount: bigint): string {
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    minimumFractionDigits: 2,
  }).format(Number(formatUnits(amount, 6)));
}

export function formatCFT(amount: bigint): string {
  return new Intl.NumberFormat("en-US", {
    maximumFractionDigits: 2,
  }).format(Number(formatUnits(amount, 18))) + " CFT";
}

export function formatAPR(bps: bigint): string {
  return (Number(bps) / 100).toFixed(2) + "%";
}

export function formatDate(ts: bigint): string {
  return new Date(Number(ts) * 1000).toLocaleDateString("en-US", {
    year: "numeric",
    month: "short",
    day: "numeric",
  });
}

export function formatAddress(addr: string): string {
  return `${addr.slice(0, 6)}...${addr.slice(-4)}`;
}

export function getDaysUntil(ts: bigint): number {
  const diff = Number(ts) * 1000 - Date.now();
  return Math.max(0, Math.floor(diff / (1000 * 60 * 60 * 24)));
}

export const INVOICE_STATUS_LABELS = ["Issued", "Pledged", "Settled", "Defaulted"] as const;
export const LOAN_STATUS_LABELS    = ["Active", "Repaid", "Liquidated"] as const;
export const AUCTION_STATUS_LABELS = ["Open", "Settled", "Cancelled"] as const;

export const INVOICE_STATUS_COLORS = [
  "text-blue-400",
  "text-yellow-400",
  "text-green-400",
  "text-red-400",
] as const;

export const TIER_LABELS = ["", "Tier 1", "Tier 2", "Tier 3", "Tier 4", "Tier 5"] as const;
export const TIER_COLORS = [
  "",
  "text-gray-400",
  "text-blue-400",
  "text-green-400",
  "text-purple-400",
  "text-yellow-400",
] as const;
