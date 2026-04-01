// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {FunctionsClient} from "@chainlink/contracts/src/v0.8/functions/v1_0_0/FunctionsClient.sol";
import {FunctionsRequest} from "@chainlink/contracts/src/v0.8/functions/v1_0_0/libraries/FunctionsRequest.sol";
import "@openzeppelin/contracts/access/AccessControl.sol";
import "../core/InvoiceNFT.sol";
import "../core/LendingPool.sol";

/**
 * @title LogisticsConsumer
 * @notice Chainlink Functions consumer that queries off-chain logistics APIs
 *         (e.g. FedEx, Maersk, custom IoT gateway) to confirm goods delivery,
 *         then triggers LendingPool.releaseOnDelivery().
 *
 * Flow:
 *   1. Relay backend calls requestDeliveryCheck(loanId, trackingNumber).
 *   2. Chainlink DON executes the JS source code off-chain.
 *   3. fulfillRequest() receives the result and updates on-chain state.
 */
contract LogisticsConsumer is FunctionsClient, AccessControl {
    using FunctionsRequest for FunctionsRequest.Request;

    bytes32 public constant RELAY_ROLE = keccak256("RELAY_ROLE");

    InvoiceNFT  public immutable invoiceNFT;
    LendingPool public immutable lendingPool;

    bytes32 public donId;
    uint64  public subscriptionId;
    uint32  public constant GAS_LIMIT = 300_000;

    // pending request tracking
    mapping(bytes32 => uint256) public requestToLoanId;
    mapping(bytes32 => uint256) public requestToTokenId;

    // JS source for Chainlink Functions (stored on-chain for auditability)
    string public logisticsSource;

    event DeliveryCheckRequested(bytes32 indexed requestId, uint256 indexed loanId, string trackingNumber);
    event DeliveryConfirmed(bytes32 indexed requestId, uint256 indexed loanId, uint256 indexed tokenId);
    event DeliveryCheckFailed(bytes32 indexed requestId, string reason);
    event SourceUpdated();

    error RequestNotFound(bytes32 requestId);

    constructor(
        address admin,
        address router,          // Chainlink Functions router address
        bytes32 donId_,
        uint64  subscriptionId_,
        address invoiceNFT_,
        address lendingPool_
    ) FunctionsClient(router) {
        _grantRole(DEFAULT_ADMIN_ROLE, admin);
        _grantRole(RELAY_ROLE, admin);
        donId          = donId_;
        subscriptionId = subscriptionId_;
        invoiceNFT     = InvoiceNFT(invoiceNFT_);
        lendingPool    = LendingPool(lendingPool_);

        // Default JS source: queries a mock logistics endpoint
        logisticsSource = "const tracking = args[0];"
            "const res = await Functions.makeHttpRequest({"
            "  url: `https://logistics-api.chainflow.io/delivery/${tracking}`,"
            "  headers: { 'x-api-key': secrets.LOGISTICS_API_KEY }"
            "});"
            "if (res.error) throw Error('Request failed');"
            "return Functions.encodeUint256(res.data.delivered ? 1 : 0);";
    }

    /**
     * @notice Initiate a Chainlink Functions request to check delivery status.
     */
    function requestDeliveryCheck(
        uint256 loanId,
        uint256 tokenId,
        string calldata trackingNumber,
        bytes calldata encryptedSecretsUrls
    ) external onlyRole(RELAY_ROLE) returns (bytes32 requestId) {
        FunctionsRequest.Request memory req;
        req.initializeRequestForInlineSource(FunctionsRequest.Location.Inline, logisticsSource);

        if (encryptedSecretsUrls.length > 0) {
            req.addSecretsReference(encryptedSecretsUrls);
        }

        string[] memory args = new string[](1);
        args[0] = trackingNumber;
        req.setArgs(args);

        requestId = _sendRequest(req.encodeCBOR(), subscriptionId, GAS_LIMIT, donId);

        requestToLoanId[requestId]  = loanId;
        requestToTokenId[requestId] = tokenId;

        emit DeliveryCheckRequested(requestId, loanId, trackingNumber);
    }

    /**
     * @notice Chainlink Functions callback.
     */
    function fulfillRequest(
        bytes32 requestId,
        bytes memory response,
        bytes memory err
    ) internal override {
        uint256 loanId  = requestToLoanId[requestId];
        uint256 tokenId = requestToTokenId[requestId];

        if (loanId == 0) revert RequestNotFound(requestId);

        if (err.length > 0) {
            emit DeliveryCheckFailed(requestId, string(err));
            return;
        }

        uint256 delivered = abi.decode(response, (uint256));
        if (delivered == 1) {
            invoiceNFT.confirmDelivery(tokenId);
            lendingPool.releaseOnDelivery(loanId);
            emit DeliveryConfirmed(requestId, loanId, tokenId);
        }
    }

    function updateSource(string calldata newSource) external onlyRole(DEFAULT_ADMIN_ROLE) {
        logisticsSource = newSource;
        emit SourceUpdated();
    }

    function updateSubscription(uint64 newSubId) external onlyRole(DEFAULT_ADMIN_ROLE) {
        subscriptionId = newSubId;
    }
}
