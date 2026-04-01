import { BigInt } from "@graphprotocol/graph-ts";
import {
  AuctionCreated,
  BidPlaced,
  AuctionSettled,
  AuctionCancelled,
} from "../generated/AuctionEngine/AuctionEngine";
import { Auction, Bid, Invoice } from "../generated/schema";

export function handleAuctionCreated(event: AuctionCreated): void {
  const id      = event.params.auctionId.toString();
  const auction = new Auction(id);

  const invoice = Invoice.load(event.params.tokenId.toString());
  if (!invoice) return;

  auction.auctionId       = event.params.auctionId;
  auction.invoice         = invoice.id;
  auction.supplier        = event.params.supplier;
  auction.requestedAmount = event.params.requestedAmount;
  auction.maxAprBps       = event.params.maxAprBps;
  auction.startTime       = event.block.timestamp;
  auction.endTime         = event.params.endTime;
  auction.filledAmount    = BigInt.fromI32(0);
  auction.clearingAprBps  = BigInt.fromI32(0);
  auction.status          = "OPEN";
  auction.createdTxHash   = event.transaction.hash;
  auction.save();

  invoice.auction = auction.id;
  invoice.save();
}

export function handleBidPlaced(event: BidPlaced): void {
  const auctionId = event.params.auctionId.toString();
  const auction   = Auction.load(auctionId);
  if (!auction) return;

  const bidId = auctionId + "-" + event.params.lender.toHexString();
  const bid   = new Bid(bidId);
  bid.auction   = auction.id;
  bid.lender    = event.params.lender;
  bid.amount    = event.params.amount;
  bid.aprBps    = event.params.aprBps;
  bid.accepted  = false;
  bid.refunded  = false;
  bid.timestamp = event.block.timestamp;
  bid.txHash    = event.transaction.hash;
  bid.save();
}

export function handleAuctionSettled(event: AuctionSettled): void {
  const auction = Auction.load(event.params.auctionId.toString());
  if (!auction) return;
  auction.status         = "SETTLED";
  auction.filledAmount   = event.params.filledAmount;
  auction.clearingAprBps = event.params.clearingAprBps;
  auction.save();
}

export function handleAuctionCancelled(event: AuctionCancelled): void {
  const auction = Auction.load(event.params.auctionId.toString());
  if (!auction) return;
  auction.status = "CANCELLED";
  auction.save();
}
