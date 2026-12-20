// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {AnchorTest} from "./utils/AnchorTest.sol";
import {AcademicAnchor} from "../src/AcademicAnchor.sol";
import {DiplomaSBT} from "../src/DiplomaSBT.sol";

contract DiplomaSBTTest is AnchorTest {
    AcademicAnchor anchor;
    DiplomaSBT sbt;
    address campus = address(0xCA);
    address pddikti = address(0xDD);
    address guardian = address(0x6A);
    address graduate = address(0x6AD);
    address other = address(0xB0B);
    bytes32 constant PROG = keccak256("UNIV-A/IF");
    uint32 constant SEM = 20262;
    bytes32 constant VC = keccak256("diploma-vc");
    bytes32 constant NIM_A = keccak256("nim-a|salt");
    bytes32 constant NIM_B = keccak256("nim-b|salt");

    // semester report with four leaves: A's graduation + one course, B's graduation + one course
    bytes32 gradA;
    bytes32 courseA;
    bytes32 gradB;
    bytes32 courseB;
    bytes32 root;

    function _record(bytes32 nimHash, string memory code, uint8 credits, string memory letter, uint16 score)
        internal
        pure
        returns (AcademicAnchor.Record memory)
    {
        return AcademicAnchor.Record(nimHash, code, credits, letter, score, 1);
    }

    function _grad(bytes32 nimHash) internal pure returns (AcademicAnchor.Record memory) {
        return _record(nimHash, "YUDISIUM", 0, "LULUS", 350); // IPK 3.50
    }

    function _course(bytes32 nimHash) internal pure returns (AcademicAnchor.Record memory) {
        return _record(nimHash, "IF2201", 3, "A", 8850);
    }

    function _pair(bytes32 a, bytes32 b) internal pure returns (bytes32) {
        return a < b ? keccak256(abi.encode(a, b)) : keccak256(abi.encode(b, a));
    }

    function _proof(bytes32 a, bytes32 b) internal pure returns (bytes32[] memory p) {
        p = new bytes32[](2);
        (p[0], p[1]) = (a, b);
    }

    function _proofGradA() internal view returns (bytes32[] memory) {
        return _proof(courseA, _pair(gradB, courseB));
    }

    function _proofGradB() internal view returns (bytes32[] memory) {
        return _proof(courseB, _pair(gradA, courseA));
    }

    function setUp() public {
        anchor = new AcademicAnchor(address(this));
        anchor.registerProgram(PROG, campus);
        anchor.grantRole(anchor.AUTHORITY(), pddikti);
        anchor.grantRole(anchor.GUARDIAN(), guardian);
        sbt = new DiplomaSBT(address(this), anchor);

        gradA = anchor.leafOf(_grad(NIM_A));
        courseA = anchor.leafOf(_course(NIM_A));
        gradB = anchor.leafOf(_grad(NIM_B));
        courseB = anchor.leafOf(_course(NIM_B));
        root = _pair(_pair(gradA, courseA), _pair(gradB, courseB));

        _commit(anchor, campus, PROG, SEM, root, 4, 0);
    }

    function _align() internal {
        _attest(anchor, pddikti, PROG, SEM, root, 4, 0);
        _revealCampus(anchor, campus, PROG, SEM, root, 4);
        _revealPddikti(anchor, pddikti, PROG, SEM, root, 4);
    }

    function _mint(address holder, bytes32 vc) internal returns (uint256) {
        vm.prank(campus);
        return sbt.mint(holder, vc, PROG, SEM, _grad(NIM_A), _proofGradA());
    }

    function test_mintOnlyWhenAligned() public {
        vm.prank(campus);
        vm.expectRevert(DiplomaSBT.NotAligned.selector);
        sbt.mint(graduate, VC, PROG, SEM, _grad(NIM_A), _proofGradA());

        _align();
        vm.expectEmit(true, true, true, true);
        emit DiplomaSBT.DiplomaMinted(1, graduate, PROG, SEM, VC, root);
        uint256 id = _mint(graduate, VC);

        assertEq(sbt.ownerOf(id), graduate);
        assertTrue(sbt.locked(id));
        DiplomaSBT.Credential memory c = sbt.credential(id);
        assertEq(c.credentialHash, VC);
        assertEq(c.sourceRoot, root);
        assertEq(c.subject, NIM_A, "bound to the graduation record");
        assertEq(c.issuer, campus, "records the key that minted");
        assertEq(c.semesterId, SEM);
        assertFalse(c.revoked);
        assertEq(sbt.activeDiploma(graduate, PROG), id);
        assertEq(sbt.activeBySubject(PROG, NIM_A), id);
    }

    function test_onlyAGraduationRecordCanBackADiploma() public {
        _align();
        // a real record from the report, but a course, not a YUDISIUM/LULUS decision
        vm.prank(campus);
        vm.expectRevert(DiplomaSBT.NotGraduation.selector);
        sbt.mint(graduate, VC, PROG, SEM, _course(NIM_A), _proof(gradA, _pair(gradB, courseB)));

        AcademicAnchor.Record memory notPassed = _grad(NIM_A);
        notPassed.letterGrade = "DO";
        vm.prank(campus);
        vm.expectRevert(DiplomaSBT.NotGraduation.selector);
        sbt.mint(graduate, VC, PROG, SEM, notPassed, _proofGradA());
    }

    function test_graduationMustBeInTheAgreedReport() public {
        _align();
        // someone nobody reported as graduated
        vm.prank(campus);
        vm.expectRevert(DiplomaSBT.NotInReport.selector);
        sbt.mint(graduate, VC, PROG, SEM, _grad(keccak256("ghost")), _proofGradA());

        // the right student but a doctored GPA
        AcademicAnchor.Record memory inflated = _grad(NIM_A);
        inflated.scoreX100 = 400;
        vm.prank(campus);
        vm.expectRevert(DiplomaSBT.NotInReport.selector);
        sbt.mint(graduate, VC, PROG, SEM, inflated, _proofGradA());
    }

    function test_mintBlockedWhileDiscrepancy() public {
        _align();
        _commit(anchor, campus, PROG, SEM, keccak256("revised"), 4, keccak256("revisi"));
        vm.prank(campus);
        vm.expectRevert(DiplomaSBT.NotAligned.selector);
        sbt.mint(graduate, VC, PROG, SEM, _grad(NIM_A), _proofGradA());
    }

    function test_onlyProgramIssuerMints() public {
        _align();
        vm.prank(address(0xBAD));
        vm.expectRevert(DiplomaSBT.NotProgramIssuer.selector);
        sbt.mint(graduate, VC, PROG, SEM, _grad(NIM_A), _proofGradA());
    }

    function test_rotatedOutKeyCannotMintOrRevokeButIssuerStaysOnRecord() public {
        _align();
        uint256 id = _mint(graduate, VC);
        anchor.rotateIssuer(PROG, address(0xCC));

        vm.startPrank(campus);
        vm.expectRevert(DiplomaSBT.NotProgramIssuer.selector);
        sbt.mint(other, keccak256("other-vc"), PROG, SEM, _grad(NIM_B), _proofGradB());
        vm.expectRevert(DiplomaSBT.NotProgramIssuer.selector);
        sbt.revoke(id, keccak256("x"));
        vm.stopPrank();

        assertEq(sbt.credential(id).issuer, campus, "verifiers can still check the VC against the key that issued it");
        vm.prank(address(0xCC));
        uint256 second = sbt.mint(other, keccak256("other-vc"), PROG, SEM, _grad(NIM_B), _proofGradB());
        assertEq(sbt.credential(second).issuer, address(0xCC));
    }

    function test_pausedAnchorStopsMintAndRevoke() public {
        _align();
        uint256 id = _mint(graduate, VC);
        vm.prank(guardian);
        anchor.pause();

        vm.startPrank(campus);
        vm.expectRevert(DiplomaSBT.AnchorPaused.selector);
        sbt.mint(other, keccak256("other-vc"), PROG, SEM, _grad(NIM_B), _proofGradB());
        vm.expectRevert(DiplomaSBT.AnchorPaused.selector);
        sbt.revoke(id, keccak256("x"));
        vm.stopPrank();
    }

    function test_credentialHashMintedOnce() public {
        _align();
        _mint(graduate, VC);
        vm.prank(campus);
        vm.expectRevert(DiplomaSBT.CredentialUsed.selector);
        sbt.mint(other, VC, PROG, SEM, _grad(NIM_B), _proofGradB());

        vm.prank(campus);
        vm.expectRevert(DiplomaSBT.EmptyCredential.selector);
        sbt.mint(other, bytes32(0), PROG, SEM, _grad(NIM_B), _proofGradB());
    }

    function test_oneActiveDiplomaPerGraduateUntilRevoked() public {
        _align();
        uint256 first = _mint(graduate, VC);

        // same graduation record to a second wallet
        vm.prank(campus);
        vm.expectRevert(DiplomaSBT.AlreadyHasDiploma.selector);
        sbt.mint(other, keccak256("second-vc"), PROG, SEM, _grad(NIM_A), _proofGradA());
        // same wallet, someone else's graduation record
        vm.prank(campus);
        vm.expectRevert(DiplomaSBT.AlreadyHasDiploma.selector);
        sbt.mint(graduate, keccak256("second-vc"), PROG, SEM, _grad(NIM_B), _proofGradB());

        vm.prank(campus);
        sbt.revoke(first, keccak256("salah cetak"));
        assertEq(sbt.activeDiploma(graduate, PROG), 0);
        assertEq(sbt.activeBySubject(PROG, NIM_A), 0);

        uint256 reissued = _mint(graduate, keccak256("second-vc"));
        assertEq(sbt.activeBySubject(PROG, NIM_A), reissued);
        assertEq(sbt.ownerOf(first), graduate, "revoked token stays as a record");
    }

    function test_soulbound() public {
        _align();
        uint256 id = _mint(graduate, VC);

        vm.startPrank(graduate);
        vm.expectRevert(DiplomaSBT.Soulbound.selector);
        sbt.transferFrom(graduate, other, id);
        vm.expectRevert(DiplomaSBT.Soulbound.selector);
        sbt.safeTransferFrom(graduate, other, id);
        vm.expectRevert(DiplomaSBT.Soulbound.selector);
        sbt.approve(other, id);
        vm.expectRevert(DiplomaSBT.Soulbound.selector);
        sbt.setApprovalForAll(other, true);
        vm.stopPrank();
    }

    function test_revokeRecordedNotBurned() public {
        _align();
        uint256 id = _mint(graduate, VC);

        vm.prank(address(0xBAD));
        vm.expectRevert(DiplomaSBT.NotProgramIssuer.selector);
        sbt.revoke(id, keccak256("x"));

        vm.prank(campus);
        sbt.revoke(id, keccak256("ijazah dibatalkan"));
        DiplomaSBT.Credential memory c = sbt.credential(id);
        assertTrue(c.revoked);
        assertEq(c.reasonHash, keccak256("ijazah dibatalkan"));
        assertEq(sbt.ownerOf(id), graduate);

        vm.prank(campus);
        vm.expectRevert(DiplomaSBT.AlreadyRevoked.selector);
        sbt.revoke(id, keccak256("again"));
    }

    function test_lockedEmittedOnMint() public {
        _align();
        vm.expectEmit(false, false, false, true);
        emit DiplomaSBT.Locked(1);
        _mint(graduate, VC);
    }

    function test_supportsERC5192() public view {
        assertTrue(sbt.supportsInterface(0xb45a3c0e));
        assertTrue(sbt.supportsInterface(0x80ac58cd)); // ERC-721
    }
}
