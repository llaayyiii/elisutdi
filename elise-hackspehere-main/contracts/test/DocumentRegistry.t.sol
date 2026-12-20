// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test} from "forge-std/Test.sol";
import {AcademicAnchor} from "../src/AcademicAnchor.sol";
import {DocumentRegistry} from "../src/DocumentRegistry.sol";

contract DocumentRegistryTest is Test {
    AcademicAnchor anchor;
    DocumentRegistry docs;
    address campus = address(0xCA);
    address otherCampus = address(0xCB);
    address guardian = address(0x6A);
    bytes32 constant PROG = keccak256("UNIV-A/IF");
    bytes32 constant OTHER = keccak256("UNIV-B/SI");
    // test hashes are constants; computing keccak256() between vm.prank and the call would consume the prank
    bytes32 constant FILE = keccak256("sk-yudisium.pdf bytes");
    bytes32 constant ANOTHER = keccak256("another file");
    bytes32 constant REF = keccak256("yudisium:UNIV-A/IF:20251:2305110001");
    uint8 constant SK = 2;

    event DocumentRecorded(bytes32 indexed sha256Hash, bytes32 indexed programId, uint8 kind, bytes32 ref, address issuer);
    event DocumentRevoked(bytes32 indexed sha256Hash, bytes32 indexed programId, bytes32 reasonHash);

    function setUp() public {
        anchor = new AcademicAnchor(address(this));
        anchor.registerProgram(PROG, campus);
        anchor.registerProgram(OTHER, otherCampus);
        anchor.grantRole(anchor.GUARDIAN(), guardian);
        docs = new DocumentRegistry(anchor);
    }

    function _record(address who, bytes32 program, bytes32 file) internal {
        vm.prank(who);
        docs.record(program, file, SK, REF);
    }

    function test_recordStoresEverything() public {
        vm.warp(1_700_000_000);
        vm.expectEmit(address(docs));
        emit DocumentRecorded(FILE, PROG, SK, REF, campus);
        _record(campus, PROG, FILE);

        DocumentRegistry.Document memory d = docs.document(PROG, FILE);
        assertEq(d.programId, PROG);
        assertEq(d.kind, SK);
        assertEq(d.issuer, campus);
        assertEq(d.recordedAt, 1_700_000_000);
        assertEq(d.ref, REF);
        assertFalse(d.revoked);
        assertEq(d.reasonHash, bytes32(0));

        DocumentRegistry.Document[] memory all = docs.recordsOf(FILE);
        assertEq(all.length, 1);
        assertEq(all[0].programId, PROG);
    }

    function test_unknownHashReadsEmpty() public view {
        assertEq(docs.document(PROG, FILE).recordedAt, 0);
        assertEq(docs.recordsOf(FILE).length, 0);
    }

    function test_onlyProgramKeyRecords() public {
        vm.prank(otherCampus);
        vm.expectRevert(DocumentRegistry.NotProgramIssuer.selector);
        docs.record(PROG, FILE, SK, REF);
        vm.expectRevert(DocumentRegistry.NotProgramIssuer.selector);
        docs.record(keccak256("NOPE"), FILE, SK, REF); // unregistered program has no issuer
    }

    /// If documents were keyed by hash alone, whoever recorded first would own the file and the rightful
    /// campus's record would revert. Keyed by (program, hash), a squat can't block anyone, and recordsOf
    /// shows both claims so the verifier can flag the conflict.
    function test_anotherCampusCannotSquatAFile() public {
        vm.warp(1_700_000_000);
        _record(otherCampus, OTHER, FILE); // campus B front-runs with campus A's file hash
        vm.warp(1_700_000_060);
        _record(campus, PROG, FILE); // campus A still records its own document

        DocumentRegistry.Document[] memory all = docs.recordsOf(FILE);
        assertEq(all.length, 2, "both claims are visible");
        assertEq(all[0].programId, OTHER);
        assertEq(all[1].programId, PROG);
        assertEq(docs.document(PROG, FILE).issuer, campus, "A's record is intact");
    }

    function test_eachProgramRecordsAHashOnce() public {
        _record(campus, PROG, FILE);
        vm.prank(campus);
        vm.expectRevert(DocumentRegistry.AlreadyRecorded.selector);
        docs.record(PROG, FILE, 4, keccak256("transcript:elsewhere"));
        assertEq(docs.document(PROG, FILE).ref, REF, "can't be re-attached to another context");
        assertEq(docs.recordsOf(FILE).length, 1);
    }

    function test_rotatedOutKeyLosesRights() public {
        _record(campus, PROG, FILE);
        address next = address(0xCC);
        anchor.rotateIssuer(PROG, next);

        vm.startPrank(campus);
        vm.expectRevert(DocumentRegistry.NotProgramIssuer.selector);
        docs.record(PROG, ANOTHER, SK, REF);
        vm.expectRevert(DocumentRegistry.NotProgramIssuer.selector);
        docs.revoke(PROG, FILE, keccak256("leaked key"));
        vm.stopPrank();

        // the new key inherits revocation of documents recorded under the old one
        vm.prank(next);
        docs.revoke(PROG, FILE, keccak256("recorded with a leaked key"));
        assertTrue(docs.document(PROG, FILE).revoked);
        assertEq(docs.document(PROG, FILE).issuer, campus, "history keeps the original recorder");
    }

    function test_pausedAnchorStopsWrites() public {
        _record(campus, PROG, FILE);
        vm.prank(guardian);
        anchor.pause();
        vm.startPrank(campus);
        vm.expectRevert(DocumentRegistry.AnchorPaused.selector);
        docs.record(PROG, ANOTHER, SK, REF);
        vm.expectRevert(DocumentRegistry.AnchorPaused.selector);
        docs.revoke(PROG, FILE, keccak256("x"));
        vm.stopPrank();
    }

    function test_rejectsZeroHashAndBadKind() public {
        vm.startPrank(campus);
        vm.expectRevert(DocumentRegistry.EmptyHash.selector);
        docs.record(PROG, bytes32(0), SK, REF);
        vm.expectRevert(DocumentRegistry.BadKind.selector);
        docs.record(PROG, FILE, 0, REF);
        vm.expectRevert(DocumentRegistry.BadKind.selector);
        docs.record(PROG, FILE, 6, REF);
        for (uint8 k = 1; k <= 5; k++) {
            docs.record(PROG, keccak256(abi.encode(k)), k, REF);
        }
        vm.stopPrank();
        assertEq(docs.document(PROG, keccak256(abi.encode(uint8(5)))).kind, 5);
    }

    function test_revokeRules() public {
        _record(campus, PROG, FILE);
        _record(otherCampus, OTHER, FILE);

        // B can't revoke A's record of the same file, only its own
        vm.prank(otherCampus);
        vm.expectRevert(DocumentRegistry.NotProgramIssuer.selector);
        docs.revoke(PROG, FILE, keccak256("not mine"));

        vm.startPrank(campus);
        vm.expectRevert(DocumentRegistry.ReasonRequired.selector);
        docs.revoke(PROG, FILE, bytes32(0));
        vm.expectRevert(DocumentRegistry.UnknownDocument.selector);
        docs.revoke(PROG, ANOTHER, keccak256("x"));

        bytes32 reason = keccak256("SK diganti No. 12/2026");
        vm.expectEmit(address(docs));
        emit DocumentRevoked(FILE, PROG, reason);
        docs.revoke(PROG, FILE, reason);
        vm.expectRevert(DocumentRegistry.AlreadyRevoked.selector);
        docs.revoke(PROG, FILE, keccak256("again"));
        // revoked stays recorded: it can't be re-recorded under a new context either
        vm.expectRevert(DocumentRegistry.AlreadyRecorded.selector);
        docs.record(PROG, FILE, SK, keccak256("fresh start"));
        vm.stopPrank();

        DocumentRegistry.Document memory d = docs.document(PROG, FILE);
        assertTrue(d.revoked);
        assertEq(d.reasonHash, reason);
        assertFalse(docs.document(OTHER, FILE).revoked, "B's own record is untouched");
    }
}
