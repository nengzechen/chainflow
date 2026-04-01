// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import "@openzeppelin/contracts/token/ERC721/ERC721.sol";
import "@openzeppelin/contracts/token/ERC721/extensions/ERC721URIStorage.sol";
import "@openzeppelin/contracts/access/AccessControl.sol";
import "@openzeppelin/contracts/utils/ReentrancyGuard.sol";

/**
 * @title InvoiceNFT
 * @notice ERC-721 token representing a verified trade invoice.
 *         Each NFT encodes a state machine: ISSUED → PLEDGED → SETTLED (or DEFAULTED).
 *         Once an invoice is pledged as collateral it cannot be transferred, preventing
 *         double-pledging — the root cause of most supply-chain finance fraud.
 */
contract InvoiceNFT is ERC721URIStorage, AccessControl, ReentrancyGuard {
    // ─── Roles ────────────────────────────────────────────────────────────────
    bytes32 public constant MINTER_ROLE  = keccak256("MINTER_ROLE");
    bytes32 public constant LENDER_ROLE  = keccak256("LENDER_ROLE");  // LendingPool
    bytes32 public constant ORACLE_ROLE  = keccak256("ORACLE_ROLE");  // LogisticsConsumer

    // ─── State machine ────────────────────────────────────────────────────────
    enum InvoiceStatus {
        ISSUED,     // Created, not yet financed
        PLEDGED,    // Locked as collateral in LendingPool
        SETTLED,    // Fully repaid and released
        DEFAULTED   // Buyer failed to pay; marked by liquidator
    }

    // ─── Invoice data ─────────────────────────────────────────────────────────
    struct Invoice {
        address supplier;       // Invoice issuer (receives financing)
        address buyer;          // Obligor (must repay at maturity)
        uint256 faceValue;      // Full invoice amount in USDC (6-decimal)
        uint256 issuedAt;       // Unix timestamp
        uint256 dueAt;          // Maturity timestamp
        uint256 financedAmount; // Amount actually borrowed against this invoice
        InvoiceStatus status;
        bool    goodsDelivered; // Confirmed by oracle / buyer
        bytes32 documentHash;   // IPFS CID hash of supporting documents
    }

    // ─── Storage ──────────────────────────────────────────────────────────────
    uint256 private _nextTokenId;
    mapping(uint256 => Invoice) private _invoices;

    // ─── Events ───────────────────────────────────────────────────────────────
    event InvoiceMinted(
        uint256 indexed tokenId,
        address indexed supplier,
        address indexed buyer,
        uint256 faceValue,
        uint256 dueAt
    );
    event InvoicePledged(uint256 indexed tokenId, uint256 financedAmount);
    event InvoiceSettled(uint256 indexed tokenId);
    event InvoiceDefaulted(uint256 indexed tokenId);
    event GoodsDeliveryConfirmed(uint256 indexed tokenId);

    // ─── Errors ───────────────────────────────────────────────────────────────
    error NotInvoiceOwner();
    error InvalidStatus(InvoiceStatus current, InvoiceStatus required);
    error InvalidDueDate();
    error ZeroFaceValue();
    error TransferLockedWhilePledged();

    // ─── Constructor ──────────────────────────────────────────────────────────
    constructor(address admin) ERC721("ChainFlow Invoice", "CFI") {
        _grantRole(DEFAULT_ADMIN_ROLE, admin);
        _grantRole(MINTER_ROLE, admin);
    }

    // ─── Minting ──────────────────────────────────────────────────────────────

    /**
     * @notice Mint a new invoice NFT.  Callable only by addresses with MINTER_ROLE
     *         (i.e. the InvoiceFactory contract after KYB verification).
     */
    function mint(
        address supplier,
        address buyer,
        uint256 faceValue,
        uint256 dueAt,
        bytes32 documentHash,
        string calldata tokenURI_
    ) external onlyRole(MINTER_ROLE) returns (uint256 tokenId) {
        if (faceValue == 0) revert ZeroFaceValue();
        if (dueAt <= block.timestamp) revert InvalidDueDate();

        tokenId = _nextTokenId++;
        _invoices[tokenId] = Invoice({
            supplier:       supplier,
            buyer:          buyer,
            faceValue:      faceValue,
            issuedAt:       block.timestamp,
            dueAt:          dueAt,
            financedAmount: 0,
            status:         InvoiceStatus.ISSUED,
            goodsDelivered: false,
            documentHash:   documentHash
        });

        _safeMint(supplier, tokenId);
        _setTokenURI(tokenId, tokenURI_);

        emit InvoiceMinted(tokenId, supplier, buyer, faceValue, dueAt);
    }

    // ─── State transitions ────────────────────────────────────────────────────

    /**
     * @notice Lock the invoice as collateral.  Called by LendingPool.
     *         Transfers custody to the lending pool contract.
     */
    function pledge(
        uint256 tokenId,
        address lendingPool,
        uint256 financedAmount
    ) external onlyRole(LENDER_ROLE) nonReentrant {
        Invoice storage inv = _invoices[tokenId];
        if (inv.status != InvoiceStatus.ISSUED)
            revert InvalidStatus(inv.status, InvoiceStatus.ISSUED);

        inv.status         = InvoiceStatus.PLEDGED;
        inv.financedAmount = financedAmount;

        // Transfer NFT custody to the lending pool (acts as escrow)
        address owner_ = ownerOf(tokenId);
        _transfer(owner_, lendingPool, tokenId);

        emit InvoicePledged(tokenId, financedAmount);
    }

    /**
     * @notice Mark the invoice as settled and return it to the supplier.
     *         Called by LendingPool upon full repayment.
     */
    function settle(uint256 tokenId, address supplier) external onlyRole(LENDER_ROLE) {
        Invoice storage inv = _invoices[tokenId];
        if (inv.status != InvoiceStatus.PLEDGED)
            revert InvalidStatus(inv.status, InvoiceStatus.PLEDGED);

        inv.status = InvoiceStatus.SETTLED;
        _transfer(ownerOf(tokenId), supplier, tokenId);

        emit InvoiceSettled(tokenId);
    }

    /**
     * @notice Mark the invoice as defaulted.  Called by Liquidator.
     */
    function markDefault(uint256 tokenId) external onlyRole(LENDER_ROLE) {
        Invoice storage inv = _invoices[tokenId];
        if (inv.status != InvoiceStatus.PLEDGED)
            revert InvalidStatus(inv.status, InvoiceStatus.PLEDGED);

        inv.status = InvoiceStatus.DEFAULTED;
        emit InvoiceDefaulted(tokenId);
    }

    /**
     * @notice Oracle callback: goods have been confirmed delivered.
     *         This enables partial fund release in the LendingPool.
     */
    function confirmDelivery(uint256 tokenId) external onlyRole(ORACLE_ROLE) {
        _invoices[tokenId].goodsDelivered = true;
        emit GoodsDeliveryConfirmed(tokenId);
    }

    // ─── Transfer guard ───────────────────────────────────────────────────────

    /// @dev Block transfers while invoice is pledged (prevents double-pledging).
    function _update(
        address to,
        uint256 tokenId,
        address auth
    ) internal override returns (address) {
        InvoiceStatus status = _invoices[tokenId].status;
        // Allow LENDER_ROLE contracts to transfer (pledge/settle/default flows)
        if (status == InvoiceStatus.PLEDGED && !hasRole(LENDER_ROLE, _msgSender())) {
            revert TransferLockedWhilePledged();
        }
        return super._update(to, tokenId, auth);
    }

    // ─── Views ────────────────────────────────────────────────────────────────

    function getInvoice(uint256 tokenId) external view returns (Invoice memory) {
        return _invoices[tokenId];
    }

    function totalSupply() external view returns (uint256) {
        return _nextTokenId;
    }

    // ─── ERC-165 ──────────────────────────────────────────────────────────────
    function supportsInterface(
        bytes4 interfaceId
    ) public view override(ERC721URIStorage, AccessControl) returns (bool) {
        return super.supportsInterface(interfaceId);
    }
}
