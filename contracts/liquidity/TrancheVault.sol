// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import "@openzeppelin/contracts/token/ERC1155/ERC1155.sol";
import "@openzeppelin/contracts/access/AccessControl.sol";
import "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";

/**
 * @title TrancheVault
 * @notice Fractionalizes invoice-backed positions into three risk tranches,
 *         enabling retail investors to participate with risk-adjusted returns.
 *
 * Tranche structure (per loan):
 *   - SENIOR   (id 0): First-loss protection, lowest yield,  ~60% of principal
 *   - MEZZ     (id 1): Mezzanine, moderate risk/reward,      ~25% of principal
 *   - JUNIOR   (id 2): Highest risk, highest potential yield, ~15% of principal
 *
 * Each tranche is an ERC-1155 token.  tokenId = loanId * 3 + trancheIndex.
 * Yield waterfall: Senior paid first, then Mezz, Junior gets residual.
 */
contract TrancheVault is ERC1155, AccessControl, ReentrancyGuard {
    using SafeERC20 for IERC20;

    bytes32 public constant MANAGER_ROLE = keccak256("MANAGER_ROLE");

    IERC20 public immutable usdc;

    uint256 public constant SENIOR_BPS = 6000;  // 60%
    uint256 public constant MEZZ_BPS   = 2500;  // 25%
    uint256 public constant JUNIOR_BPS = 1500;  // 15%
    uint256 public constant BPS_DENOM  = 10_000;

    uint256 public constant SENIOR_APR_BPS_BOOST = 0;    // base
    uint256 public constant MEZZ_APR_BPS_BOOST   = 200;  // +2% over senior
    uint256 public constant JUNIOR_APR_BPS_BOOST  = 500; // +5% over senior

    struct TrancheInfo {
        uint256 loanId;
        uint8   tranche;        // 0=Senior, 1=Mezz, 2=Junior
        uint256 principal;      // USDC deposited into this tranche
        uint256 totalShares;
        uint256 yieldAccrued;
        uint256 yieldClaimed;
        bool    isActive;
    }

    // tokenId = loanId * 3 + tranche
    mapping(uint256 => TrancheInfo) public trancheInfo; // tokenId → info
    mapping(uint256 => uint256[3])  public loanTranches; // loanId → [seniorId, mezzId, juniorId]

    event TranchesCreated(uint256 indexed loanId, uint256[3] tokenIds, uint256[3] principals);
    event TrancheDeposit(uint256 indexed tokenId, address indexed investor, uint256 amount, uint256 shares);
    event YieldDistributed(uint256 indexed loanId, uint256 totalYield);
    event YieldClaimed(uint256 indexed tokenId, address indexed investor, uint256 amount);

    error TrancheNotActive(uint256 tokenId);
    error ZeroAmount();

    constructor(address admin, address usdc_, string memory uri_)
        ERC1155(uri_)
    {
        _grantRole(DEFAULT_ADMIN_ROLE, admin);
        _grantRole(MANAGER_ROLE, admin);
        usdc = IERC20(usdc_);
    }

    // ─── Tranche setup ────────────────────────────────────────────────────────

    /**
     * @notice Called by MANAGER (LendingPool) when a loan is originated.
     *         Creates three tranche slots and opens them for deposit.
     */
    function createTranches(
        uint256 loanId,
        uint256 totalPrincipal
    ) external onlyRole(MANAGER_ROLE) returns (uint256[3] memory tokenIds) {
        uint256[3] memory principals = [
            (totalPrincipal * SENIOR_BPS) / BPS_DENOM,
            (totalPrincipal * MEZZ_BPS)   / BPS_DENOM,
            (totalPrincipal * JUNIOR_BPS) / BPS_DENOM
        ];

        for (uint8 i = 0; i < 3; i++) {
            tokenIds[i] = loanId * 3 + i;
            trancheInfo[tokenIds[i]] = TrancheInfo({
                loanId:       loanId,
                tranche:      i,
                principal:    principals[i],
                totalShares:  0,
                yieldAccrued: 0,
                yieldClaimed: 0,
                isActive:     true
            });
        }

        loanTranches[loanId] = tokenIds;
        emit TranchesCreated(loanId, tokenIds, principals);
    }

    // ─── Investing ────────────────────────────────────────────────────────────

    /**
     * @notice Investor buys into a tranche by depositing USDC.
     *         Receives ERC-1155 shares proportional to deposit.
     */
    function deposit(uint256 tokenId, uint256 amount) external nonReentrant {
        if (amount == 0) revert ZeroAmount();
        TrancheInfo storage info = trancheInfo[tokenId];
        if (!info.isActive) revert TrancheNotActive(tokenId);
        require(info.totalShares + amount <= info.principal, "Tranche full");

        usdc.safeTransferFrom(msg.sender, address(this), amount);

        uint256 shares = amount; // 1:1 at deposit (yield distributed separately)
        info.totalShares += shares;
        _mint(msg.sender, tokenId, shares, "");

        emit TrancheDeposit(tokenId, msg.sender, amount, shares);
    }

    // ─── Yield distribution (waterfall) ──────────────────────────────────────

    /**
     * @notice Called when loan repayment arrives. Distributes yield via waterfall.
     *         Senior gets paid first (up to their principal + yield), then Mezz, then Junior.
     */
    function distributeYield(
        uint256 loanId,
        uint256 totalRepayment,
        uint256 totalPrincipal
    ) external onlyRole(MANAGER_ROLE) nonReentrant {
        uint256 totalYield     = totalRepayment > totalPrincipal ? totalRepayment - totalPrincipal : 0;
        uint256[3] memory ids  = loanTranches[loanId];

        // Waterfall allocation
        uint256 remaining = totalYield;
        uint256[3] memory yieldAlloc;

        for (uint8 i = 0; i < 3; i++) {
            TrancheInfo storage t = trancheInfo[ids[i]];
            if (t.totalShares == 0) continue;

            // Each tranche entitled to: principal_share × base_APR × boost
            uint256 share = (t.totalShares * 10_000) / totalPrincipal;
            uint256 entitled = (totalYield * share) / 10_000;
            uint256 boost = i == 0 ? 0 : (i == 1 ? MEZZ_APR_BPS_BOOST : JUNIOR_APR_BPS_BOOST);
            entitled = entitled + (entitled * boost) / BPS_DENOM;

            uint256 allocated = entitled < remaining ? entitled : remaining;
            yieldAlloc[i]     = allocated;
            remaining        -= allocated;
            t.yieldAccrued   += allocated;
        }

        // Any residual goes to Junior
        if (remaining > 0) {
            trancheInfo[ids[2]].yieldAccrued += remaining;
        }

        emit YieldDistributed(loanId, totalYield);
    }

    /**
     * @notice Investor claims their yield proportional to shares held.
     */
    function claimYield(uint256 tokenId) external nonReentrant {
        TrancheInfo storage info = trancheInfo[tokenId];
        uint256 shares      = balanceOf(msg.sender, tokenId);
        require(shares > 0, "No shares");

        uint256 totalClaim  = (info.yieldAccrued * shares) / info.totalShares;
        uint256 alreadyClaimed = (info.yieldClaimed * shares) / info.totalShares; // simplified
        uint256 claimable   = totalClaim > alreadyClaimed ? totalClaim - alreadyClaimed : 0;

        require(claimable > 0, "Nothing to claim");
        info.yieldClaimed += claimable;

        usdc.safeTransfer(msg.sender, claimable);
        emit YieldClaimed(tokenId, msg.sender, claimable);
    }

    // ─── ERC-165 ──────────────────────────────────────────────────────────────
    function supportsInterface(
        bytes4 interfaceId
    ) public view override(ERC1155, AccessControl) returns (bool) {
        return super.supportsInterface(interfaceId);
    }
}
