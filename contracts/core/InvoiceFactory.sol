// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import "@openzeppelin/contracts/access/AccessControl.sol";
import "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import "./InvoiceNFT.sol";
import "../identity/KYBRegistry.sol";

/**
 * @title InvoiceFactory
 * @notice Entry-point for suppliers to create invoice NFTs.
 *         Enforces KYB checks on both supplier and buyer before minting.
 *         Dual-signature model: both parties must sign off before the NFT
 *         is minted, eliminating phantom invoices.
 */
contract InvoiceFactory is AccessControl, ReentrancyGuard {
    bytes32 public constant OPERATOR_ROLE = keccak256("OPERATOR_ROLE");

    InvoiceNFT    public immutable invoiceNFT;
    KYBRegistry   public immutable kybRegistry;

    // Pending invoices awaiting buyer counter-signature
    struct PendingInvoice {
        address supplier;
        address buyer;
        uint256 faceValue;
        uint256 dueAt;
        bytes32 documentHash;
        string  tokenURI;
        bool    buyerApproved;
        uint256 createdAt;
    }

    uint256 private _pendingNonce;
    mapping(uint256 => PendingInvoice) private _pending;
    mapping(uint256 => uint256)        public  invoiceIdToPendingId; // NFT tokenId → pendingId

    uint256 public constant APPROVAL_WINDOW = 7 days;

    // Platform fee: 0.1% of face value in basis points
    uint256 public platformFeeBps = 10;
    address public feeRecipient;

    event InvoiceProposed(
        uint256 indexed pendingId,
        address indexed supplier,
        address indexed buyer,
        uint256 faceValue,
        uint256 dueAt
    );
    event InvoiceApproved(uint256 indexed pendingId, uint256 indexed tokenId);
    event InvoiceRejected(uint256 indexed pendingId);
    event PlatformFeeUpdated(uint256 newBps);

    error NotKYBVerified(address entity);
    error NotBuyer();
    error AlreadyApproved();
    error ApprovalWindowExpired();
    error PendingNotFound();

    constructor(
        address admin,
        address invoiceNFT_,
        address kybRegistry_,
        address feeRecipient_
    ) {
        _grantRole(DEFAULT_ADMIN_ROLE, admin);
        _grantRole(OPERATOR_ROLE, admin);
        invoiceNFT   = InvoiceNFT(invoiceNFT_);
        kybRegistry  = KYBRegistry(kybRegistry_);
        feeRecipient = feeRecipient_;
    }

    /**
     * @notice Supplier proposes an invoice. Buyer must counter-sign within APPROVAL_WINDOW.
     */
    function proposeInvoice(
        address buyer,
        uint256 faceValue,
        uint256 dueAt,
        bytes32 documentHash,
        string calldata tokenURI_
    ) external nonReentrant returns (uint256 pendingId) {
        address supplier = msg.sender;

        if (!kybRegistry.isVerified(supplier)) revert NotKYBVerified(supplier);
        if (!kybRegistry.isVerified(buyer))    revert NotKYBVerified(buyer);
        if (faceValue == 0) revert("Zero face value");
        if (dueAt <= block.timestamp + 1 days) revert("Due date too soon");

        pendingId = _pendingNonce++;
        _pending[pendingId] = PendingInvoice({
            supplier:     supplier,
            buyer:        buyer,
            faceValue:    faceValue,
            dueAt:        dueAt,
            documentHash: documentHash,
            tokenURI:     tokenURI_,
            buyerApproved: false,
            createdAt:    block.timestamp
        });

        emit InvoiceProposed(pendingId, supplier, buyer, faceValue, dueAt);
    }

    /**
     * @notice Buyer counter-signs the invoice, minting the NFT.
     */
    function approveInvoice(uint256 pendingId) external nonReentrant returns (uint256 tokenId) {
        PendingInvoice storage p = _pending[pendingId];
        if (p.supplier == address(0))           revert PendingNotFound();
        if (msg.sender != p.buyer)              revert NotBuyer();
        if (p.buyerApproved)                    revert AlreadyApproved();
        if (block.timestamp > p.createdAt + APPROVAL_WINDOW) revert ApprovalWindowExpired();

        p.buyerApproved = true;

        tokenId = invoiceNFT.mint(
            p.supplier,
            p.buyer,
            p.faceValue,
            p.dueAt,
            p.documentHash,
            p.tokenURI
        );

        invoiceIdToPendingId[tokenId] = pendingId;
        emit InvoiceApproved(pendingId, tokenId);
    }

    /**
     * @notice Buyer or supplier can reject a pending invoice.
     */
    function rejectInvoice(uint256 pendingId) external {
        PendingInvoice storage p = _pending[pendingId];
        if (p.supplier == address(0)) revert PendingNotFound();
        if (msg.sender != p.buyer && msg.sender != p.supplier) revert NotBuyer();

        delete _pending[pendingId];
        emit InvoiceRejected(pendingId);
    }

    function getPendingInvoice(uint256 pendingId) external view returns (PendingInvoice memory) {
        return _pending[pendingId];
    }

    function setPlatformFee(uint256 bps) external onlyRole(DEFAULT_ADMIN_ROLE) {
        require(bps <= 100, "Max 1%");
        platformFeeBps = bps;
        emit PlatformFeeUpdated(bps);
    }
}
