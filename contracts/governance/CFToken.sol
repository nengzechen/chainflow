// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import "@openzeppelin/contracts/token/ERC20/extensions/ERC20Burnable.sol";
import "@openzeppelin/contracts/token/ERC20/extensions/ERC20Votes.sol";
import "@openzeppelin/contracts/token/ERC20/extensions/ERC20Permit.sol";
import "@openzeppelin/contracts/access/AccessControl.sol";

/**
 * @title CFToken
 * @notice ChainFlow governance and utility token (CFT).
 *
 * Total supply: 100,000,000 CFT
 *
 * Allocation (minted at launch to vesting contracts, except community):
 *   - Ecosystem Incentives:  40M  — 4-year linear via RewardVesting
 *   - Team & Advisors:       15M  — 1y cliff + 3y vest
 *   - Investors:             20M  — 6m cliff + 2y vest
 *   - DAO Treasury:          20M  — controlled by GovernorDAO
 *   - Community Airdrop:      5M  — direct mint at TGE
 *
 * Utility:
 *   - Protocol fee discount (tiered by balance)
 *   - Governance votes via ERC20Votes
 *   - Staking rewards from protocol revenue
 */
contract CFToken is ERC20, ERC20Burnable, ERC20Permit, ERC20Votes, AccessControl {
    bytes32 public constant MINTER_ROLE  = keccak256("MINTER_ROLE");  // LendingPool rewards
    bytes32 public constant PAUSER_ROLE  = keccak256("PAUSER_ROLE");

    uint256 public constant MAX_SUPPLY   = 100_000_000 * 1e18;
    uint256 public totalMintedRewards;

    // Fee discount tiers (hold X CFT → get Y% discount)
    struct DiscountTier {
        uint256 minBalance; // CFT in 1e18
        uint256 discountBps;
    }

    DiscountTier[4] public discountTiers;

    event RewardMinted(address indexed to, uint256 amount);

    error MaxSupplyExceeded();

    constructor(address admin) ERC20("ChainFlow Token", "CFT") ERC20Permit("ChainFlow Token") {
        _grantRole(DEFAULT_ADMIN_ROLE, admin);
        _grantRole(MINTER_ROLE, admin);

        // Fee discount tiers
        discountTiers[0] = DiscountTier({ minBalance: 1_000  * 1e18, discountBps: 500  }); // 5%
        discountTiers[1] = DiscountTier({ minBalance: 10_000 * 1e18, discountBps: 1000 }); // 10%
        discountTiers[2] = DiscountTier({ minBalance: 50_000 * 1e18, discountBps: 2000 }); // 20%
        discountTiers[3] = DiscountTier({ minBalance: 100_000* 1e18, discountBps: 3000 }); // 30%
    }

    // ─── Minting ──────────────────────────────────────────────────────────────

    /**
     * @notice Initial allocation — called once during deployment.
     */
    function allocate(address to, uint256 amount) external onlyRole(DEFAULT_ADMIN_ROLE) {
        if (totalSupply() + amount > MAX_SUPPLY) revert MaxSupplyExceeded();
        _mint(to, amount);
    }

    /**
     * @notice Mint ecosystem rewards (called by LendingPool).
     *         Capped by remaining supply headroom.
     */
    function mintReward(address to, uint256 amount) external onlyRole(MINTER_ROLE) {
        if (totalSupply() + amount > MAX_SUPPLY) return; // silently skip if cap reached
        totalMintedRewards += amount;
        _mint(to, amount);
        emit RewardMinted(to, amount);
    }

    // ─── Fee discount ─────────────────────────────────────────────────────────

    function getFeeDiscount(address account) external view returns (uint256 discountBps) {
        uint256 balance = balanceOf(account);
        for (int256 i = int256(discountTiers.length) - 1; i >= 0; i--) {
            if (balance >= discountTiers[uint256(i)].minBalance) {
                return discountTiers[uint256(i)].discountBps;
            }
        }
    }

    // ─── ERC20Votes overrides ─────────────────────────────────────────────────

    function _update(
        address from,
        address to,
        uint256 value
    ) internal override(ERC20, ERC20Votes) {
        super._update(from, to, value);
    }

    function nonces(
        address owner
    ) public view override(ERC20Permit, Nonces) returns (uint256) {
        return super.nonces(owner);
    }
}
