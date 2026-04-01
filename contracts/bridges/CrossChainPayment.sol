// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {IRouterClient} from "@chainlink/contracts/src/v0.8/ccip/interfaces/IRouterClient.sol";
import {Client} from "@chainlink/contracts/src/v0.8/ccip/libraries/Client.sol";
import {CCIPReceiver} from "@chainlink/contracts/src/v0.8/ccip/applications/CCIPReceiver.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import "@openzeppelin/contracts/access/AccessControl.sol";

/**
 * @title CrossChainPayment
 * @notice Enables cross-chain invoice repayments via Chainlink CCIP.
 *
 * Scenario:
 *   - Buyer is on Polygon, LendingPool is on Arbitrum.
 *   - Buyer calls sendRepayment() on Polygon → CCIP bridges USDC → Arbitrum.
 *   - Arbitrum instance calls LendingPool.repay() automatically.
 *
 * Supported chains (selector IDs):
 *   - Arbitrum Sepolia: 3478487238524512106
 *   - Polygon Amoy:     16281711391670634445
 *   - Ethereum Sepolia: 16015286601757825753
 */
contract CrossChainPayment is CCIPReceiver, AccessControl {
    using SafeERC20 for IERC20;

    bytes32 public constant ADMIN_ROLE = keccak256("ADMIN_ROLE");

    IRouterClient public immutable ccipRouter;
    IERC20        public immutable linkToken;   // LINK for CCIP fees
    IERC20        public immutable usdc;

    // Destination chain selector → receiver contract address
    mapping(uint64 => address) public chainReceivers;
    // Source chain selector → allowed senders
    mapping(uint64 => address) public allowedSenders;

    event PaymentSent(
        bytes32 indexed messageId,
        uint64  indexed destChainSelector,
        address indexed receiver,
        uint256 loanId,
        uint256 amount
    );
    event PaymentReceived(
        bytes32 indexed messageId,
        uint64  indexed srcChainSelector,
        uint256 loanId,
        uint256 amount
    );

    error UnsupportedChain(uint64 chainSelector);
    error UnauthorizedSender(uint64 srcChain, address sender);
    error InsufficientLinkBalance(uint256 required, uint256 available);

    constructor(
        address admin,
        address router_,
        address link_,
        address usdc_
    ) CCIPReceiver(router_) {
        _grantRole(DEFAULT_ADMIN_ROLE, admin);
        _grantRole(ADMIN_ROLE, admin);
        ccipRouter = IRouterClient(router_);
        linkToken  = IERC20(link_);
        usdc       = IERC20(usdc_);
    }

    // ─── Sending (source chain) ───────────────────────────────────────────────

    /**
     * @notice Send a repayment cross-chain.
     *         The caller must have approved this contract for `amount` USDC.
     */
    function sendRepayment(
        uint64  destChainSelector,
        uint256 loanId,
        uint256 amount
    ) external returns (bytes32 messageId) {
        address receiver = chainReceivers[destChainSelector];
        if (receiver == address(0)) revert UnsupportedChain(destChainSelector);

        usdc.safeTransferFrom(msg.sender, address(this), amount);
        usdc.approve(address(ccipRouter), amount);

        // Build CCIP message
        Client.EVMTokenAmount[] memory tokenAmounts = new Client.EVMTokenAmount[](1);
        tokenAmounts[0] = Client.EVMTokenAmount({ token: address(usdc), amount: amount });

        Client.EVM2AnyMessage memory message = Client.EVM2AnyMessage({
            receiver:         abi.encode(receiver),
            data:             abi.encode(loanId, msg.sender),
            tokenAmounts:     tokenAmounts,
            extraArgs:        Client._argsToBytes(Client.EVMExtraArgsV1({ gasLimit: 300_000 })),
            feeToken:         address(linkToken)
        });

        uint256 fee = ccipRouter.getFee(destChainSelector, message);
        uint256 linkBal = linkToken.balanceOf(address(this));
        if (linkBal < fee) revert InsufficientLinkBalance(fee, linkBal);

        linkToken.approve(address(ccipRouter), fee);
        messageId = ccipRouter.ccipSend(destChainSelector, message);

        emit PaymentSent(messageId, destChainSelector, receiver, loanId, amount);
    }

    // ─── Receiving (destination chain) ───────────────────────────────────────

    function _ccipReceive(
        Client.Any2EVMMessage memory message
    ) internal override {
        uint64  srcSelector = message.sourceChainSelector;
        address srcSender   = abi.decode(message.sender, (address));

        if (allowedSenders[srcSelector] != srcSender)
            revert UnauthorizedSender(srcSelector, srcSender);

        (uint256 loanId, /* address buyer */) = abi.decode(message.data, (uint256, address));
        uint256 amount = message.destTokenAmounts[0].amount;

        // Forward to LendingPool — stored separately per deployment
        // (address set post-deployment to avoid circular dependencies)
        address pool = chainReceivers[0]; // slot 0 = local LendingPool
        if (pool != address(0)) {
            usdc.approve(pool, amount);
            (bool ok,) = pool.call(
                abi.encodeWithSignature("repay(uint256,uint256)", loanId, amount)
            );
            require(ok, "repay call failed");
        }

        emit PaymentReceived(message.messageId, srcSelector, loanId, amount);
    }

    // ─── Admin ────────────────────────────────────────────────────────────────

    function setChainReceiver(
        uint64  chainSelector,
        address receiver
    ) external onlyRole(ADMIN_ROLE) {
        chainReceivers[chainSelector] = receiver;
    }

    function setAllowedSender(
        uint64  chainSelector,
        address sender
    ) external onlyRole(ADMIN_ROLE) {
        allowedSenders[chainSelector] = sender;
    }

    function withdrawLink(address to) external onlyRole(ADMIN_ROLE) {
        linkToken.safeTransfer(to, linkToken.balanceOf(address(this)));
    }

    // Top up LINK for fees
    receive() external payable {}
}
