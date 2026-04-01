import { BigInt } from "@graphprotocol/graph-ts";
import {
  LoanOriginated,
  Repayment as RepaymentEvent,
  LoanRepaid,
  LoanLiquidated,
} from "../generated/LendingPool/LendingPool";
import { Loan, Repayment, Invoice, ProtocolStats } from "../generated/schema";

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

export function handleLoanOriginated(event: LoanOriginated): void {
  const id   = event.params.loanId.toString();
  const loan = new Loan(id);

  const invoice = Invoice.load(event.params.tokenId.toString());
  if (!invoice) return;

  loan.loanId        = event.params.loanId;
  loan.invoice       = invoice.id;
  loan.supplier      = event.params.supplier;
  loan.buyer         = invoice.buyer;
  loan.principal     = event.params.principal;
  loan.aprBps        = event.params.aprBps;
  loan.startTime     = event.block.timestamp;
  loan.dueTime       = invoice.dueAt;
  loan.disbursedFirst = BigInt.fromI32(0);
  loan.disbursedFinal = BigInt.fromI32(0);
  loan.totalRepaid   = BigInt.fromI32(0);
  loan.status        = "ACTIVE";
  loan.createdTxHash = event.transaction.hash;
  loan.save();

  invoice.loan = loan.id;
  invoice.save();

  const stats = getOrCreateStats();
  stats.totalLoansOriginated  = stats.totalLoansOriginated.plus(BigInt.fromI32(1));
  stats.totalActiveLoans      = stats.totalActiveLoans.plus(BigInt.fromI32(1));
  stats.totalVolumeFinanced   = stats.totalVolumeFinanced.plus(event.params.principal);
  stats.lastUpdated           = event.block.timestamp;
  stats.save();
}

export function handleRepayment(event: RepaymentEvent): void {
  const loanId = event.params.loanId.toString();
  const loan   = Loan.load(loanId);
  if (!loan) return;

  loan.totalRepaid = loan.totalRepaid.plus(event.params.amount);
  loan.save();

  const repayId = event.transaction.hash.toHexString() + "-" + event.logIndex.toString();
  const repay   = new Repayment(repayId);
  repay.loan      = loan.id;
  repay.payer     = event.transaction.from;
  repay.amount    = event.params.amount;
  repay.remaining = event.params.remaining;
  repay.timestamp = event.block.timestamp;
  repay.txHash    = event.transaction.hash;
  repay.save();
}

export function handleLoanRepaid(event: LoanRepaid): void {
  const loan = Loan.load(event.params.loanId.toString());
  if (!loan) return;
  loan.status = "REPAID";
  loan.save();

  const stats = getOrCreateStats();
  stats.totalActiveLoans = stats.totalActiveLoans.minus(BigInt.fromI32(1));
  // Approximate interest = totalRepaid - principal
  if (loan.totalRepaid.gt(loan.principal)) {
    stats.totalInterestPaid = stats.totalInterestPaid.plus(
      loan.totalRepaid.minus(loan.principal)
    );
  }
  stats.save();
}

export function handleLoanLiquidated(event: LoanLiquidated): void {
  const loan = Loan.load(event.params.loanId.toString());
  if (!loan) return;
  loan.status = "LIQUIDATED";
  loan.save();

  const stats = getOrCreateStats();
  stats.totalActiveLoans = stats.totalActiveLoans.minus(BigInt.fromI32(1));
  stats.save();
}
