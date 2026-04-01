import { BigInt, Bytes } from "@graphprotocol/graph-ts";
import {
  InvoiceMinted,
  InvoicePledged,
  InvoiceSettled,
  InvoiceDefaulted,
  GoodsDeliveryConfirmed,
} from "../generated/InvoiceNFT/InvoiceNFT";
import { Invoice, ProtocolStats } from "../generated/schema";

function getOrCreateStats(): ProtocolStats {
  let stats = ProtocolStats.load("global");
  if (!stats) {
    stats = new ProtocolStats("global");
    stats.totalInvoices          = BigInt.fromI32(0);
    stats.totalLoansOriginated   = BigInt.fromI32(0);
    stats.totalVolumeFinanced    = BigInt.fromI32(0);
    stats.totalInterestPaid      = BigInt.fromI32(0);
    stats.totalActiveLoans       = BigInt.fromI32(0);
    stats.lastUpdated            = BigInt.fromI32(0);
  }
  return stats;
}

export function handleInvoiceMinted(event: InvoiceMinted): void {
  const id      = event.params.tokenId.toString();
  const invoice = new Invoice(id);

  invoice.tokenId        = event.params.tokenId;
  invoice.supplier       = event.params.supplier;
  invoice.buyer          = event.params.buyer;
  invoice.faceValue      = event.params.faceValue;
  invoice.financedAmount = BigInt.fromI32(0);
  invoice.issuedAt       = event.block.timestamp;
  invoice.dueAt          = event.params.dueAt;
  invoice.status         = "ISSUED";
  invoice.goodsDelivered = false;
  invoice.documentHash   = Bytes.fromHexString("0x00");
  invoice.createdTxHash  = event.transaction.hash;
  invoice.save();

  const stats = getOrCreateStats();
  stats.totalInvoices  = stats.totalInvoices.plus(BigInt.fromI32(1));
  stats.lastUpdated    = event.block.timestamp;
  stats.save();
}

export function handleInvoicePledged(event: InvoicePledged): void {
  const invoice = Invoice.load(event.params.tokenId.toString());
  if (!invoice) return;
  invoice.status         = "PLEDGED";
  invoice.financedAmount = event.params.financedAmount;
  invoice.save();
}

export function handleInvoiceSettled(event: InvoiceSettled): void {
  const invoice = Invoice.load(event.params.tokenId.toString());
  if (!invoice) return;
  invoice.status = "SETTLED";
  invoice.save();
}

export function handleInvoiceDefaulted(event: InvoiceDefaulted): void {
  const invoice = Invoice.load(event.params.tokenId.toString());
  if (!invoice) return;
  invoice.status = "DEFAULTED";
  invoice.save();
}

export function handleDeliveryConfirmed(event: GoodsDeliveryConfirmed): void {
  const invoice = Invoice.load(event.params.tokenId.toString());
  if (!invoice) return;
  invoice.goodsDelivered = true;
  invoice.save();
}
