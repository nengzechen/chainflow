// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import "@openzeppelin/contracts/access/AccessControl.sol";
import "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import "./InvoiceNFT.sol";
import "../identity/KYBRegistry.sol";
import "../governance/CFToken.sol";

/**
 * @title LendingPool
 * @notice Core contract that:
 *   1. Accepts liquidity from lenders (USDC deposits into tranches)
 *   2. Matches supplier financing requests against available liquidity
 *   3. Handles staged fund disbursement (30% on shipment, 70% on delivery)
 *   4. Manages repayments and auto-liquidation on default
 *
 * Interest model: fixed APR set at loan origination via AuctionEngine.
 * Protocol fee: 0.5% of interest earned goes to DAO treasury.
 */
contract LendingPool is AccessControl, ReentrancyGuard {
    using SafeERC20 for IERC20;

    bytes32 public constant AUCTION_ROLE    = keccak256("AUCTION_ROLE");
    bytes32 public constant LIQUIDATOR_ROLE = keccak256("LIQUIDATOR_ROLE");
    bytes32 public constant ORACLE_ROLE     = keccak256("ORACLE_ROLE");

    // ─── Configuration ────────────────────────────────────────────────────────
    IERC20       public immutable usdc;
    InvoiceNFT   public immutable invoiceNFT;
    KYBRegistry  public immutable kybRegistry;
    CFToken      public immutable cfToken;
    address      public           treasury;

    uint256 public constant PROTOCOL_FEE_BPS  = 50;   // 0.5%
    uint256 public constant BPS_DENOMINATOR   = 10_000;
    uint256 public constant SECONDS_PER_YEAR  = 365 days;
    uint256 public constant INITIAL_DISBURSE  = 30;    // 30% on shipment
    uint256 public constant FINAL_DISBURSE    = 70;    // 70% on delivery
    uint256 public constant GRACE_PERIOD      = 3 days;
    uint256 public constant CFT_REWARD_PER_ETH = 100e18; // CFT per $1000 financed

    // ─── Loan state ───────────────────────────────────────────────────────────
    enum LoanStatus { ACTIVE, REPAID, LIQUIDATED }

    struct Loan {
        uint256 tokenId;        // Invoice NFT id
        address supplier;
        address buyer;
        uint256 principal;      // Amount disbursed
        uint256 aprBps;         // Annual interest rate in basis points
        uint256 startTime;
        uint256 dueTime;
        uint256 disbursedFirst; // First 30% tranche disbursed
        uint256 disbursedFinal; // Remaining 70% disbursed
        uint256 totalRepaid;
        LoanStatus status;
    }

    uint256 private _loanIdCounter;
    mapping(uint256 => Loan)    private _loans;              // loanId → Loan
    mapping(uint256 => uint256) public  invoiceToLoan;       // tokenId → loanId
    mapping(address => uint256) public  totalBorrowed;       // supplier → total

    // ─── Liquidity pool ───────────────────────────────────────────────────────
    uint256 public totalDeposited;
    uint256 public totalLent;
    mapping(address => uint256) public lenderShares;
    uint256 public totalShares;
    uint256 public accInterestPerShare; // Accumulated interest in 1e18 precision
    mapping(address => uint256) public  lenderDebt; // snapshot for interest accounting

    // ─── Events ───────────────────────────────────────────────────────────────
    event Deposited(address indexed lender, uint256 amount, uint256 shares);
    event Withdrawn(address indexed lender, uint256 amount, uint256 shares);
    event LoanOriginated(
        uint256 indexed loanId,
        uint256 indexed tokenId,
        address indexed supplier,
        uint256 principal,
        uint256 aprBps
    );
    event FirstDisbursement(uint256 indexed loanId, uint256 amount);
    event FinalDisbursement(uint256 indexed loanId, uint256 amount);
    event Repayment(uint256 indexed loanId, uint256 amount, uint256 remaining);
    event LoanRepaid(uint256 indexed loanId);
    event LoanLiquidated(uint256 indexed loanId);

    // ─── Errors ───────────────────────────────────────────────────────────────
    error InsufficientLiquidity(uint256 requested, uint256 available);
    error LoanNotActive(uint256 loanId);
    error NotBuyer();
    error AlreadyLiquidated();
    error NotYetDefaulted();

    // ─── Constructor ──────────────────────────────────────────────────────────
    constructor(
        address admin,
        address usdc_,
        address invoiceNFT_,
        address kybRegistry_,
        address cfToken_,
        address treasury_
    ) {
        _grantRole(DEFAULT_ADMIN_ROLE, admin);
        usdc        = IERC20(usdc_);
        invoiceNFT  = InvoiceNFT(invoiceNFT_);
        kybRegistry = KYBRegistry(kybRegistry_);
        cfToken     = CFToken(cfToken_);
        treasury    = treasury_;
    }

    // ─── Liquidity management ─────────────────────────────────────────────────

    /**
     * @notice Deposit USDC into the pool and receive proportional shares.
     */
    function deposit(uint256 amount) external nonReentrant {
        require(amount > 0, "Zero deposit");
        usdc.safeTransferFrom(msg.sender, address(this), amount);

        uint256 shares;
        if (totalShares == 0 || totalDeposited == 0) {
            shares = amount;
        } else {
            shares = (amount * totalShares) / totalDeposited;
        }

        lenderShares[msg.sender] += shares;
        totalShares    += shares;
        totalDeposited += amount;
        lenderDebt[msg.sender] = (lenderShares[msg.sender] * accInterestPerShare) / 1e18;

        emit Deposited(msg.sender, amount, shares);
    }

    /**
     * @notice Withdraw USDC proportional to share holdings.
     */
    function withdraw(uint256 shares) external nonReentrant {
        require(shares > 0 && lenderShares[msg.sender] >= shares, "Insufficient shares");

        _claimInterest(msg.sender);

        uint256 amount = (shares * totalDeposited) / totalShares;
        uint256 available = usdc.balanceOf(address(this));
        if (amount > available) revert InsufficientLiquidity(amount, available);

        lenderShares[msg.sender] -= shares;
        totalShares    -= shares;
        totalDeposited -= amount;

        usdc.safeTransfer(msg.sender, amount);
        emit Withdrawn(msg.sender, amount, shares);
    }

    // ─── Loan origination (called by AuctionEngine) ───────────────────────────

    /**
     * @notice Originate a loan against an invoice NFT.
     *         Called by AuctionEngine after auction clears.
     */
    function originateLoan(
        uint256 tokenId,
        uint256 principal,
        uint256 aprBps
    ) external onlyRole(AUCTION_ROLE) nonReentrant returns (uint256 loanId) {
        require(aprBps > 0 && aprBps <= 5000, "APR out of range"); // max 50%

        InvoiceNFT.Invoice memory inv = invoiceNFT.getInvoice(tokenId);
        require(inv.status == InvoiceNFT.InvoiceStatus.ISSUED, "Invoice not available");

        uint256 available = usdc.balanceOf(address(this));
        if (principal > available) revert InsufficientLiquidity(principal, available);

        // Lock invoice NFT in this contract
        invoiceNFT.pledge(tokenId, address(this), principal);

        loanId = _loanIdCounter++;
        _loans[loanId] = Loan({
            tokenId:        tokenId,
            supplier:       inv.supplier,
            buyer:          inv.buyer,
            principal:      principal,
            aprBps:         aprBps,
            startTime:      block.timestamp,
            dueTime:        inv.dueAt,
            disbursedFirst: 0,
            disbursedFinal: 0,
            totalRepaid:    0,
            status:         LoanStatus.ACTIVE
        });

        invoiceToLoan[tokenId] = loanId;
        totalLent += principal;
        totalBorrowed[inv.supplier] += principal;

        // Disburse first tranche (30%) immediately
        _disburseFirst(loanId);

        // Mint CFT reward to supplier
        uint256 cftReward = (principal / 1000e6) * CFT_REWARD_PER_ETH;
        if (cftReward > 0) cfToken.mintReward(inv.supplier, cftReward);

        emit LoanOriginated(loanId, tokenId, inv.supplier, principal, aprBps);
    }

    /**
     * @notice Oracle triggers second disbursement (70%) on goods delivery.
     */
    function releaseOnDelivery(uint256 loanId) external onlyRole(ORACLE_ROLE) nonReentrant {
        Loan storage loan = _getLoanActive(loanId);
        require(loan.disbursedFinal == 0, "Already disbursed");

        InvoiceNFT.Invoice memory inv = invoiceNFT.getInvoice(loan.tokenId);
        require(inv.goodsDelivered, "Goods not confirmed");

        uint256 finalAmount = (loan.principal * FINAL_DISBURSE) / 100;
        loan.disbursedFinal = finalAmount;

        usdc.safeTransfer(loan.supplier, finalAmount);
        emit FinalDisbursement(loanId, finalAmount);
    }

    // ─── Repayment ────────────────────────────────────────────────────────────

    /**
     * @notice Buyer repays the loan (principal + accrued interest).
     *         Can be called partially; full settlement marks loan REPAID.
     */
    function repay(uint256 loanId, uint256 amount) external nonReentrant {
        Loan storage loan = _getLoanActive(loanId);
        if (msg.sender != loan.buyer) revert NotBuyer();

        uint256 totalOwed = _calcTotalOwed(loan);
        uint256 remaining = totalOwed - loan.totalRepaid;
        uint256 paying    = amount > remaining ? remaining : amount;

        usdc.safeTransferFrom(msg.sender, address(this), paying);
        loan.totalRepaid += paying;

        // Distribute protocol fee to treasury
        uint256 interest = totalOwed - loan.principal;
        if (interest > 0) {
            uint256 fee = (interest * PROTOCOL_FEE_BPS) / BPS_DENOMINATOR;
            if (fee > 0 && usdc.balanceOf(address(this)) >= fee) {
                usdc.safeTransfer(treasury, fee);
            }
        }

        emit Repayment(loanId, paying, totalOwed - loan.totalRepaid);

        if (loan.totalRepaid >= totalOwed) {
            loan.status = LoanStatus.REPAID;
            totalLent  -= loan.principal;
            totalDeposited += (totalOwed - loan.principal); // add interest to pool
            invoiceNFT.settle(loan.tokenId, loan.supplier);
            emit LoanRepaid(loanId);
        }
    }

    // ─── Liquidation ──────────────────────────────────────────────────────────

    /**
     * @notice Liquidate a defaulted loan (past due + grace period).
     */
    function liquidate(uint256 loanId) external onlyRole(LIQUIDATOR_ROLE) nonReentrant {
        Loan storage loan = _getLoanActive(loanId);
        if (block.timestamp <= loan.dueTime + GRACE_PERIOD) revert NotYetDefaulted();

        loan.status = LoanStatus.LIQUIDATED;
        totalLent  -= loan.principal;

        invoiceNFT.markDefault(loan.tokenId);
        kybRegistry.recordDefault(loan.buyer);

        emit LoanLiquidated(loanId);
    }

    // ─── Interest accounting ──────────────────────────────────────────────────

    function _claimInterest(address lender) internal {
        uint256 pending = (lenderShares[lender] * accInterestPerShare) / 1e18 - lenderDebt[lender];
        if (pending > 0) {
            usdc.safeTransfer(lender, pending);
        }
        lenderDebt[lender] = (lenderShares[lender] * accInterestPerShare) / 1e18;
    }

    function _disburseFirst(uint256 loanId) internal {
        Loan storage loan = _loans[loanId];
        uint256 firstAmount = (loan.principal * INITIAL_DISBURSE) / 100;
        loan.disbursedFirst = firstAmount;
        usdc.safeTransfer(loan.supplier, firstAmount);
        emit FirstDisbursement(loanId, firstAmount);
    }

    function _calcTotalOwed(Loan storage loan) internal view returns (uint256) {
        uint256 elapsed  = block.timestamp - loan.startTime;
        uint256 interest = (loan.principal * loan.aprBps * elapsed) / (BPS_DENOMINATOR * SECONDS_PER_YEAR);
        return loan.principal + interest;
    }

    function _getLoanActive(uint256 loanId) internal view returns (Loan storage) {
        Loan storage loan = _loans[loanId];
        if (loan.status != LoanStatus.ACTIVE) revert LoanNotActive(loanId);
        return loan;
    }

    // ─── Views ────────────────────────────────────────────────────────────────

    function getLoan(uint256 loanId) external view returns (Loan memory) {
        return _loans[loanId];
    }

    function getOutstandingDebt(uint256 loanId) external view returns (uint256) {
        Loan storage loan = _loans[loanId];
        if (loan.status != LoanStatus.ACTIVE) return 0;
        return _calcTotalOwed(loan) - loan.totalRepaid;
    }

    function availableLiquidity() external view returns (uint256) {
        return usdc.balanceOf(address(this));
    }

    function exchangeRate() external view returns (uint256) {
        if (totalShares == 0) return 1e18;
        return (totalDeposited * 1e18) / totalShares;
    }
}
