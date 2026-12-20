// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {AccessControl} from "@openzeppelin/contracts/access/AccessControl.sol";

/// Lives on a public chain. Periodically records the consortium's block hash so anyone can check
/// consortium history was never rewritten. Anchors are never overwritten.
///
/// The admin (a GovernanceCouncil on the public chain) can only move the `latestBlock` pointer back
/// after a bad anchor (e.g. a typo'd huge block number that would otherwise block every later
/// anchor). Earlier anchors stay readable, and the correction is an event with a reason hash.
contract AnchorRegistry is AccessControl {
    bytes32 public constant ANCHORER = keccak256("ANCHORER");

    mapping(uint256 blockNumber => bytes32) public anchors;
    mapping(uint256 blockNumber => uint64) public anchoredAt;
    uint256 public latestBlock;

    event Anchored(uint256 indexed blockNumber, bytes32 blockHash);
    event LatestCorrected(uint256 indexed previous, uint256 indexed next, bytes32 reasonHash);

    error NotIncreasing();
    error EmptyHash();
    error ReasonRequired();
    error AlreadyAnchored();

    constructor(address admin, address anchorer) {
        _grantRole(DEFAULT_ADMIN_ROLE, admin);
        _grantRole(ANCHORER, anchorer);
    }

    function anchor(uint256 blockNumber, bytes32 blockHash) external onlyRole(ANCHORER) {
        if (blockNumber <= latestBlock) revert NotIncreasing();
        if (blockHash == bytes32(0)) revert EmptyHash();
        if (anchors[blockNumber] != bytes32(0)) revert AlreadyAnchored(); // never overwrite, even after a correction
        anchors[blockNumber] = blockHash;
        anchoredAt[blockNumber] = uint64(block.timestamp);
        latestBlock = blockNumber;
        emit Anchored(blockNumber, blockHash);
    }

    /// Point `latestBlock` back to an earlier height so anchoring can resume after a bad entry.
    function correctLatest(uint256 next, bytes32 reasonHash) external onlyRole(DEFAULT_ADMIN_ROLE) {
        if (next >= latestBlock) revert NotIncreasing();
        if (reasonHash == bytes32(0)) revert ReasonRequired();
        emit LatestCorrected(latestBlock, next, reasonHash);
        latestBlock = next;
    }

    function latest() external view returns (uint256 blockNumber, bytes32 blockHash) {
        return (latestBlock, anchors[latestBlock]);
    }
}
