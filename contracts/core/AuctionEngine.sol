// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import "@openzeppelin/contracts/access/AccessControl.sol";
import "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import "./LendingPool.sol";
import "./InvoiceNFT.sol";
import "../identity/KYBRegistry.sol";

/**
 * @title AuctionEngine
 * @notice Dutch auction for invoice financing rates.
 *
 * Flow:
 *   1. Supplier calls `createAuction` specifying desired amount and max APR.
 *   2. Lenders submit bids (amount + APR they're willing to accept).
 *   3. After AUCTION_DURATION, anyone can call `settleAuction`.
 *   4. Bids are sorted ascending by APR; lowest rates fill first (pro-rata if partial).
 *   5. Clearing APR = highest accepted rate; all accepted lenders get that rate.
 *   6. Winning amount is forwarded to LendingPool.originateLoan().
 */
contract AuctionEngine is AccessControl, ReentrancyGuard {
    using SafeERC20 for IERC20;

    bytes32 public constant SETTLER_ROLE = keccak256("SETTLER_ROLE");

    // ─── Configuration ────────────────────────────────────────────────────────
    IERC20       public immutable usdc;
    LendingPool  public immutable lendingPool;
    InvoiceNFT   public immutable invoiceNFT;
    KYBRegistry  public immutable kybRegistry;

    uint256 public constant AUCTION_DURATION = 24 hours;
    uint256 public constant MIN_BID_AMOUNT   = 1_000 * 1e6;  // $1,000 USDC
    uint256 public constant MAX_APR_BPS      = 3000;         // 30% max

    // ─── Auction data ─────────────────────────────────────────────────────────
    enum AuctionStatus { OPEN, SETTLED, CANCELLED }

    struct Auction {
        uint256 tokenId;
        address supplier;
        uint256 requestedAmount;   // Total financing sought
        uint256 maxAprBps;         // Supplier's maximum acceptable rate
        uint256 startTime;
        uint256 endTime;
        uint256 filledAmount;
        uint256 clearingAprBps;
        AuctionStatus status;
    }

    struct Bid {
        address lender;
        uint256 amount;
        uint256 aprBps;    // Rate lender is willing to accept
        bool    accepted;
        bool    refunded;
    }

    uint256 private _auctionCounter;
    mapping(uint256 => Auction) private _auctions;
    mapping(uint256 => Bid[])   private _bids;
    mapping(uint256 => mapping(address => uint256)) public lenderBidIndex; // auctionId → lender → bid idx
    mapping(uint256 => uint256) public invoiceToAuction; // tokenId → auctionId

    // ─── Events ───────────────────────────────────────────────────────────────
    event AuctionCreated(
        uint256 indexed auctionId,
        uint256 indexed tokenId,
        address indexed supplier,
        uint256 requestedAmount,
        uint256 maxAprBps,
        uint256 endTime
    );
    event BidPlaced(uint256 indexed auctionId, address indexed lender, uint256 amount, uint256 aprBps);
    event AuctionSettled(uint256 indexed auctionId, uint256 filledAmount, uint256 clearingAprBps);
    event AuctionCancelled(uint256 indexed auctionId);
    event BidRefunded(uint256 indexed auctionId, address indexed lender, uint256 amount);

    // ─── Errors ───────────────────────────────────────────────────────────────
    error AuctionNotOpen(uint256 auctionId);
    error AuctionNotEnded(uint256 auctionId);
    error AuctionAlreadyExists(uint256 tokenId);
    error BidTooSmall();
    error APRTooHigh(uint256 submitted, uint256 max);
    error NotSupplier();

    constructor(
        address admin,
        address usdc_,
        address lendingPool_,
        address invoiceNFT_,
        address kybRegistry_
    ) {
        _grantRole(DEFAULT_ADMIN_ROLE, admin);
        _grantRole(SETTLER_ROLE, admin);
        usdc        = IERC20(usdc_);
        lendingPool = LendingPool(lendingPool_);
        invoiceNFT  = InvoiceNFT(invoiceNFT_);
        kybRegistry = KYBRegistry(kybRegistry_);
    }

    // ─── Auction creation ─────────────────────────────────────────────────────

    function createAuction(
        uint256 tokenId,
        uint256 requestedAmount,
        uint256 maxAprBps
    ) external nonReentrant returns (uint256 auctionId) {
        InvoiceNFT.Invoice memory inv = invoiceNFT.getInvoice(tokenId);
        if (msg.sender != inv.supplier) revert NotSupplier();
        if (inv.status != InvoiceNFT.InvoiceStatus.ISSUED) revert("Invoice not available");
        if (invoiceToAuction[tokenId] != 0) revert AuctionAlreadyExists(tokenId);
        require(requestedAmount > 0 && requestedAmount <= inv.faceValue, "Invalid amount");
        require(maxAprBps <= MAX_APR_BPS, "APR cap exceeded");

        auctionId = ++_auctionCounter;
        _auctions[auctionId] = Auction({
            tokenId:         tokenId,
            supplier:        msg.sender,
            requestedAmount: requestedAmount,
            maxAprBps:       maxAprBps,
            startTime:       block.timestamp,
            endTime:         block.timestamp + AUCTION_DURATION,
            filledAmount:    0,
            clearingAprBps:  0,
            status:          AuctionStatus.OPEN
        });

        invoiceToAuction[tokenId] = auctionId;

        emit AuctionCreated(auctionId, tokenId, msg.sender, requestedAmount, maxAprBps, block.timestamp + AUCTION_DURATION);
    }

    // ─── Bidding ──────────────────────────────────────────────────────────────

    /**
     * @notice Lender places a bid. USDC is escrowed in this contract.
     */
    function placeBid(
        uint256 auctionId,
        uint256 amount,
        uint256 aprBps
    ) external nonReentrant {
        Auction storage auction = _auctions[auctionId];
        if (auction.status != AuctionStatus.OPEN)        revert AuctionNotOpen(auctionId);
        if (block.timestamp >= auction.endTime)           revert AuctionNotOpen(auctionId);
        if (amount < MIN_BID_AMOUNT)                      revert BidTooSmall();
        if (aprBps > auction.maxAprBps)                   revert APRTooHigh(aprBps, auction.maxAprBps);

        usdc.safeTransferFrom(msg.sender, address(this), amount);

        lenderBidIndex[auctionId][msg.sender] = _bids[auctionId].length;
        _bids[auctionId].push(Bid({
            lender:   msg.sender,
            amount:   amount,
            aprBps:   aprBps,
            accepted: false,
            refunded: false
        }));

        emit BidPlaced(auctionId, msg.sender, amount, aprBps);
    }

    // ─── Settlement ───────────────────────────────────────────────────────────

    /**
     * @notice Settle the auction: sort bids by APR, fill lowest rates first,
     *         find clearing rate, send filled amount to LendingPool.
     */
    function settleAuction(uint256 auctionId) external nonReentrant {
        Auction storage auction = _auctions[auctionId];
        if (auction.status != AuctionStatus.OPEN)        revert AuctionNotOpen(auctionId);
        if (block.timestamp < auction.endTime)            revert AuctionNotEnded(auctionId);

        Bid[] storage bids = _bids[auctionId];
        uint256 n = bids.length;

        // Insertion sort ascending by APR (small n, gas acceptable)
        for (uint256 i = 1; i < n; i++) {
            Bid memory key = bids[i];
            int256 j = int256(i) - 1;
            while (j >= 0 && bids[uint256(j)].aprBps > key.aprBps) {
                bids[uint256(j + 1)] = bids[uint256(j)];
                j--;
            }
            bids[uint256(j + 1)] = key;
        }

        uint256 filled        = 0;
        uint256 clearingApr   = 0;
        uint256 requested     = auction.requestedAmount;

        for (uint256 i = 0; i < n; i++) {
            if (filled >= requested) break;
            uint256 canTake = requested - filled;
            uint256 take    = bids[i].amount < canTake ? bids[i].amount : canTake;
            bids[i].accepted = true;
            filled           += take;
            clearingApr       = bids[i].aprBps;

            // If partial fill of this bid, refund the rest
            if (take < bids[i].amount) {
                uint256 refund = bids[i].amount - take;
                usdc.safeTransfer(bids[i].lender, refund);
            }
        }

        auction.filledAmount   = filled;
        auction.clearingAprBps = clearingApr;
        auction.status         = AuctionStatus.SETTLED;

        // Refund rejected bids
        for (uint256 i = 0; i < n; i++) {
            if (!bids[i].accepted && !bids[i].refunded) {
                bids[i].refunded = true;
                usdc.safeTransfer(bids[i].lender, bids[i].amount);
                emit BidRefunded(auctionId, bids[i].lender, bids[i].amount);
            }
        }

        if (filled > 0) {
            // Transfer filled USDC to LendingPool and originate loan
            usdc.safeTransfer(address(lendingPool), filled);
            lendingPool.originateLoan(auction.tokenId, filled, clearingApr);
        }

        emit AuctionSettled(auctionId, filled, clearingApr);
    }

    /**
     * @notice Cancel an auction that has no bids or supplier withdraws before end.
     */
    function cancelAuction(uint256 auctionId) external nonReentrant {
        Auction storage auction = _auctions[auctionId];
        if (auction.status != AuctionStatus.OPEN)        revert AuctionNotOpen(auctionId);
        if (msg.sender != auction.supplier)               revert NotSupplier();

        auction.status = AuctionStatus.CANCELLED;

        // Refund all bids
        Bid[] storage bids = _bids[auctionId];
        for (uint256 i = 0; i < bids.length; i++) {
            if (!bids[i].refunded) {
                bids[i].refunded = true;
                usdc.safeTransfer(bids[i].lender, bids[i].amount);
                emit BidRefunded(auctionId, bids[i].lender, bids[i].amount);
            }
        }

        emit AuctionCancelled(auctionId);
    }

    // ─── Views ────────────────────────────────────────────────────────────────

    function getAuction(uint256 auctionId) external view returns (Auction memory) {
        return _auctions[auctionId];
    }

    function getBids(uint256 auctionId) external view returns (Bid[] memory) {
        return _bids[auctionId];
    }

    function totalAuctions() external view returns (uint256) {
        return _auctionCounter;
    }
}
