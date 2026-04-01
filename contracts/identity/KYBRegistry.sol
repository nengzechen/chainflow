// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import "@openzeppelin/contracts/access/AccessControl.sol";
import "@openzeppelin/contracts/token/ERC721/ERC721.sol";

/**
 * @title KYBRegistry
 * @notice Issues non-transferable Soulbound Tokens (SBT) to KYB-verified enterprises.
 *         Each SBT carries a credit tier (1–5) that determines financing limits.
 *         Verification is performed off-chain (Chainlink Functions) and submitted
 *         by a designated VERIFIER_ROLE address.
 */
contract KYBRegistry is ERC721, AccessControl {
    bytes32 public constant VERIFIER_ROLE = keccak256("VERIFIER_ROLE");
    bytes32 public constant REVOKER_ROLE  = keccak256("REVOKER_ROLE");

    enum CreditTier { NONE, TIER1, TIER2, TIER3, TIER4, TIER5 }

    struct EntityProfile {
        string  name;           // Legal company name
        string  jurisdiction;   // ISO 3166-1 alpha-2 country code
        uint8   creditTier;     // 1 (lowest) – 5 (highest)
        uint256 creditLimit;    // Max outstanding financing in USDC (6-dec)
        uint256 verifiedAt;
        uint256 expiresAt;      // KYB re-verification required after this timestamp
        bool    active;
        uint256 totalDefaulted; // Running count of defaults (affects future creditTier)
    }

    uint256 private _tokenIdCounter;
    mapping(address => uint256)         private _addressToTokenId;
    mapping(uint256 => EntityProfile)   private _profiles;
    mapping(address => uint256)         public  outstandingFinancing; // track live exposure

    // Credit tier → max financing per invoice (USDC)
    mapping(uint8 => uint256) public tierFinancingCap;

    event EntityVerified(address indexed entity, uint256 tokenId, uint8 creditTier);
    event EntityRevoked(address indexed entity, uint256 tokenId, string reason);
    event CreditTierUpdated(address indexed entity, uint8 oldTier, uint8 newTier);
    event DefaultRecorded(address indexed entity, uint256 count);

    error AlreadyVerified(address entity);
    error NotVerified(address entity);
    error SoulboundTransferForbidden();
    error KYBExpired(address entity);

    constructor(address admin) ERC721("ChainFlow KYB", "CFKYB") {
        _grantRole(DEFAULT_ADMIN_ROLE, admin);
        _grantRole(VERIFIER_ROLE, admin);
        _grantRole(REVOKER_ROLE, admin);

        // Default financing caps per tier (USDC, 6 decimals)
        tierFinancingCap[1] = 50_000  * 1e6;   //  $50k
        tierFinancingCap[2] = 200_000 * 1e6;   // $200k
        tierFinancingCap[3] = 500_000 * 1e6;   // $500k
        tierFinancingCap[4] = 2_000_000 * 1e6; // $2M
        tierFinancingCap[5] = 10_000_000 * 1e6;// $10M
    }

    // ─── Verification ─────────────────────────────────────────────────────────

    function verify(
        address entity,
        string calldata name_,
        string calldata jurisdiction_,
        uint8  creditTier_,
        uint256 kybValidityDays
    ) external onlyRole(VERIFIER_ROLE) returns (uint256 tokenId) {
        if (_addressToTokenId[entity] != 0) revert AlreadyVerified(entity);
        require(creditTier_ >= 1 && creditTier_ <= 5, "Invalid tier");

        tokenId = ++_tokenIdCounter;
        _addressToTokenId[entity] = tokenId;
        _profiles[tokenId] = EntityProfile({
            name:             name_,
            jurisdiction:     jurisdiction_,
            creditTier:       creditTier_,
            creditLimit:      tierFinancingCap[creditTier_],
            verifiedAt:       block.timestamp,
            expiresAt:        block.timestamp + kybValidityDays * 1 days,
            active:           true,
            totalDefaulted:   0
        });

        _safeMint(entity, tokenId);
        emit EntityVerified(entity, tokenId, creditTier_);
    }

    function revoke(address entity, string calldata reason) external onlyRole(REVOKER_ROLE) {
        uint256 tokenId = _requireVerified(entity);
        _profiles[tokenId].active = false;
        emit EntityRevoked(entity, tokenId, reason);
    }

    function updateCreditTier(
        address entity,
        uint8 newTier
    ) external onlyRole(VERIFIER_ROLE) {
        require(newTier >= 1 && newTier <= 5, "Invalid tier");
        uint256 tokenId = _requireVerified(entity);
        EntityProfile storage p = _profiles[tokenId];
        uint8 oldTier = p.creditTier;
        p.creditTier   = newTier;
        p.creditLimit  = tierFinancingCap[newTier];
        emit CreditTierUpdated(entity, oldTier, newTier);
    }

    /// @notice Called by LendingPool to record a default; auto-downgrades tier.
    function recordDefault(address entity) external onlyRole(REVOKER_ROLE) {
        uint256 tokenId = _requireVerified(entity);
        EntityProfile storage p = _profiles[tokenId];
        p.totalDefaulted++;
        if (p.creditTier > 1) {
            p.creditTier--;
            p.creditLimit = tierFinancingCap[p.creditTier];
        }
        emit DefaultRecorded(entity, p.totalDefaulted);
    }

    // ─── Soulbound guard ──────────────────────────────────────────────────────

    function _update(
        address to,
        uint256 tokenId,
        address auth
    ) internal override returns (address) {
        address from = _ownerOf(tokenId);
        // Allow mint (from == address(0)) but block all transfers
        if (from != address(0) && to != address(0)) {
            revert SoulboundTransferForbidden();
        }
        return super._update(to, tokenId, auth);
    }

    // ─── Views ────────────────────────────────────────────────────────────────

    function isVerified(address entity) public view returns (bool) {
        uint256 tokenId = _addressToTokenId[entity];
        if (tokenId == 0) return false;
        EntityProfile storage p = _profiles[tokenId];
        return p.active && block.timestamp <= p.expiresAt;
    }

    function getProfile(address entity) external view returns (EntityProfile memory) {
        uint256 tokenId = _addressToTokenId[entity];
        require(tokenId != 0, "Not registered");
        return _profiles[tokenId];
    }

    function getCreditLimit(address entity) external view returns (uint256) {
        if (!isVerified(entity)) revert NotVerified(entity);
        uint256 tokenId = _addressToTokenId[entity];
        return _profiles[tokenId].creditLimit;
    }

    function _requireVerified(address entity) internal view returns (uint256 tokenId) {
        tokenId = _addressToTokenId[entity];
        if (tokenId == 0) revert NotVerified(entity);
    }

    function supportsInterface(
        bytes4 interfaceId
    ) public view override(ERC721, AccessControl) returns (bool) {
        return super.supportsInterface(interfaceId);
    }
}
