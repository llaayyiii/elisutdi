// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test} from "forge-std/Test.sol";
import {AnchorRegistry} from "../src/AnchorRegistry.sol";

contract AnchorRegistryTest is Test {
    AnchorRegistry reg;
    address job = address(0xA9C);

    function setUp() public {
        reg = new AnchorRegistry(address(this), job);
    }

    function test_anchorAndLatest() public {
        vm.startPrank(job);
        reg.anchor(100, keccak256("b100"));
        reg.anchor(200, keccak256("b200"));
        vm.stopPrank();
        (uint256 n, bytes32 h) = reg.latest();
        assertEq(n, 200);
        assertEq(h, keccak256("b200"));
        assertEq(reg.anchors(100), keccak256("b100"));
        assertEq(reg.anchoredAt(200), block.timestamp);
    }

    function test_strictlyIncreasing() public {
        vm.startPrank(job);
        reg.anchor(100, keccak256("b100"));
        vm.expectRevert(AnchorRegistry.NotIncreasing.selector);
        reg.anchor(100, keccak256("rewrite"));
        vm.expectRevert(AnchorRegistry.NotIncreasing.selector);
        reg.anchor(50, keccak256("older"));
        vm.expectRevert(AnchorRegistry.EmptyHash.selector);
        reg.anchor(101, bytes32(0));
        vm.stopPrank();
    }

    function test_onlyAnchorer() public {
        vm.prank(address(0xBAD));
        vm.expectRevert();
        reg.anchor(1, keccak256("x"));
    }

    function test_typoRecoveredByCorrectionWithoutRewritingHistory() public {
        vm.startPrank(job);
        reg.anchor(100, keccak256("b100"));
        reg.anchor(type(uint256).max, keccak256("typo")); // would block every later anchor
        vm.expectRevert(AnchorRegistry.NotIncreasing.selector);
        reg.anchor(200, keccak256("b200"));
        vm.stopPrank();

        vm.expectRevert(AnchorRegistry.ReasonRequired.selector);
        reg.correctLatest(100, bytes32(0));
        vm.prank(job);
        vm.expectRevert();
        reg.correctLatest(100, keccak256("salah ketik nomor blok"));

        reg.correctLatest(100, keccak256("salah ketik nomor blok"));
        vm.prank(job);
        reg.anchor(200, keccak256("b200"));
        assertEq(reg.latestBlock(), 200);
        assertEq(reg.anchors(type(uint256).max), keccak256("typo"), "bad entry is kept, not erased");
    }

    function test_correctionNeverAllowsOverwrite() public {
        vm.startPrank(job);
        reg.anchor(100, keccak256("b100"));
        reg.anchor(200, keccak256("b200"));
        vm.stopPrank();
        reg.correctLatest(50, keccak256("koreksi"));
        vm.prank(job);
        vm.expectRevert(AnchorRegistry.AlreadyAnchored.selector);
        reg.anchor(100, keccak256("rewrite"));
        assertEq(reg.anchors(100), keccak256("b100"));
    }
}
