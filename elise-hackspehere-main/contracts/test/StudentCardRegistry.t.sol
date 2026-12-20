// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {AnchorTest} from "./utils/AnchorTest.sol";
import {IAccessControl} from "@openzeppelin/contracts/access/IAccessControl.sol";
import {AcademicAnchor} from "../src/AcademicAnchor.sol";
import {StudentCardRegistry} from "../src/StudentCardRegistry.sol";

contract StudentCardRegistryTest is AnchorTest {
    AcademicAnchor anchor;
    StudentCardRegistry reg;
    address campus = address(0xCA);
    address otherCampus = address(0xCB);
    address pddikti = address(0xDD);
    address guardian = address(0x6A);
    address alice = address(0xA11CE);
    address bob = address(0xB0B);
    bytes32 constant PROG = keccak256("UNIV-A/IF");
    bytes32 constant OTHER = keccak256("UNIV-B/SI");
    uint32 constant SEM = 20251;
    uint32 constant NEXT = 20252;
    // per-semester salted NIM hashes, as the campus snapshot makes them
    bytes32 constant A1 = keccak256("nim-a|salt-20251");
    bytes32 constant B1 = keccak256("nim-b|salt-20251");
    bytes32 constant A2 = keccak256("nim-a|salt-20252");
    bytes32 constant B2 = keccak256("nim-b|salt-20252");
    // card hashes are constants: computing keccak256() between vm.prank and the call would consume the prank
    bytes32 constant CARD_A = keccak256("ktm-a");
    bytes32 constant CARD_A2 = keccak256("ktm-a-2");
    bytes32 constant CARD_B = keccak256("ktm-b");
    uint64 constant T0 = 1_800_000_000;
    uint64 constant HALF_YEAR = 182 days;

    event CardIssued(
        uint256 indexed id,
        bytes32 indexed programId,
        address indexed holder,
        bytes32 cardHash,
        bytes32 subject,
        uint32 semesterId,
        uint64 validUntil
    );
    event CardReplaced(uint256 indexed id, uint256 indexed by);
    event CardRevoked(uint256 indexed id, bytes32 reasonHash);

    function _course(bytes32 nimHash, string memory code) internal pure returns (AcademicAnchor.Record memory) {
        return AcademicAnchor.Record(nimHash, code, 3, "A", 8850, 1);
    }

    /// The student's reserved KTM record (one per student in every semester report, NIM hash salted for KTMs only).
    function _ktm(bytes32 nimHash) internal pure returns (AcademicAnchor.Record memory) {
        return AcademicAnchor.Record(nimHash, "@KTM", 0, "TERDAFTAR", 0, 1);
    }

    function _grad(bytes32 nimHash) internal pure returns (AcademicAnchor.Record memory) {
        return AcademicAnchor.Record(nimHash, "YUDISIUM", 0, "LULUS", 350, 1);
    }

    function _pair(bytes32 a, bytes32 b) internal pure returns (bytes32) {
        return a < b ? keccak256(abi.encode(a, b)) : keccak256(abi.encode(b, a));
    }

    function _proof(bytes32 a, bytes32 b) internal pure returns (bytes32[] memory p) {
        p = new bytes32[](2);
        (p[0], p[1]) = (a, b);
    }

    /// Four-leaf report: [a KTM record, a yudisium] [b KTM record, b course]. Returns the root and each leaf's proof.
    struct Report {
        bytes32 root;
        AcademicAnchor.Record aCourse;
        AcademicAnchor.Record aGrad;
        AcademicAnchor.Record bCourse;
        bytes32[] aCourseProof;
        bytes32[] aGradProof;
        bytes32[] bCourseProof;
    }

    function _report(bytes32 a, bytes32 b) internal view returns (Report memory r) {
        r.aCourse = _ktm(a);
        r.aGrad = _grad(a);
        r.bCourse = _ktm(b);
        bytes32 la = anchor.leafOf(r.aCourse);
        bytes32 lg = anchor.leafOf(r.aGrad);
        bytes32 lb = anchor.leafOf(r.bCourse);
        bytes32 lb2 = anchor.leafOf(_course(b, "IF2202"));
        r.root = _pair(_pair(la, lg), _pair(lb, lb2));
        r.aCourseProof = _proof(lg, _pair(lb, lb2));
        r.aGradProof = _proof(la, _pair(lb, lb2));
        r.bCourseProof = _proof(lb2, _pair(la, lg));
    }

    Report r1;

    function setUp() public {
        vm.warp(T0);
        anchor = new AcademicAnchor(address(this));
        anchor.registerProgram(PROG, campus);
        anchor.registerProgram(OTHER, otherCampus);
        anchor.grantRole(anchor.AUTHORITY(), pddikti);
        anchor.grantRole(anchor.GUARDIAN(), guardian);
        reg = new StudentCardRegistry(address(this), anchor);
        r1 = _report(A1, B1);
        _align(anchor, campus, pddikti, PROG, SEM, r1.root, 4);
    }

    function _issueA(bytes32 cardHash, address holder, uint256 replaces) internal returns (uint256) {
        vm.prank(campus);
        return reg.issue(PROG, cardHash, holder, T0 + HALF_YEAR, SEM, r1.aCourse, r1.aCourseProof, replaces);
    }

    function _issueB() internal returns (uint256) {
        vm.prank(campus);
        return reg.issue(PROG, CARD_B, bob, T0 + HALF_YEAR, SEM, r1.bCourse, r1.bCourseProof, 0);
    }

    function test_issueStoresOnlyHashesAndState() public {
        vm.expectEmit(address(reg));
        emit CardIssued(1, PROG, alice, CARD_A, A1, SEM, T0 + HALF_YEAR);
        uint256 id = _issueA(CARD_A, alice, 0);

        StudentCardRegistry.Card memory c = reg.card(id);
        assertEq(c.programId, PROG);
        assertEq(c.cardHash, CARD_A);
        assertEq(c.subject, A1, "subject = salted NIM hash of the agreed record");
        assertEq(c.holder, alice);
        assertEq(c.issuer, campus, "records the key that issued");
        assertEq(c.semesterId, SEM);
        assertEq(c.issuedAt, T0);
        assertEq(c.validUntil, T0 + HALF_YEAR);
        assertEq(c.revokedAt, 0);
        assertEq(c.replacedBy, 0);
        assertEq(uint8(reg.state(id)), uint8(StudentCardRegistry.State.ACTIVE));
        assertEq(reg.cardOf(CARD_A), id);
        assertEq(reg.currentBySubject(PROG, A1), id);
        assertEq(reg.currentByHolder(PROG, alice), id);
        assertEq(uint8(reg.state(99)), uint8(StudentCardRegistry.State.NONE));
    }

    function test_aktifMustBeBackedByTheAgreedReport() public {
        // a record nobody reported
        vm.prank(campus);
        vm.expectRevert(StudentCardRegistry.NotInReport.selector);
        reg.issue(PROG, CARD_A, alice, T0 + HALF_YEAR, SEM, _ktm(keccak256("ghost")), r1.aCourseProof, 0);

        // a graduation decision is not enrolment
        vm.prank(campus);
        vm.expectRevert(StudentCardRegistry.NotEnrolment.selector);
        reg.issue(PROG, CARD_A, alice, T0 + HALF_YEAR, SEM, r1.aGrad, r1.aGradProof, 0);

        // nor is a grade leaf, even one really in the report: its NIM hash is the one a diploma or grade proof discloses
        bytes32[] memory gradeProof = _proof(anchor.leafOf(r1.bCourse), r1.bCourseProof[1]);
        assertTrue(anchor.verifyRecord(PROG, SEM, _course(B1, "IF2202"), gradeProof));
        vm.prank(campus);
        vm.expectRevert(StudentCardRegistry.NotEnrolment.selector);
        reg.issue(PROG, CARD_A, alice, T0 + HALF_YEAR, SEM, _course(B1, "IF2202"), gradeProof, 0);

        // a semester that was never agreed
        vm.prank(campus);
        vm.expectRevert(StudentCardRegistry.NotAligned.selector);
        reg.issue(PROG, CARD_A, alice, T0 + HALF_YEAR, NEXT, r1.aCourse, r1.aCourseProof, 0);
    }

    function test_noCardWhileTheReportIsInDiscrepancy() public {
        _commit(anchor, campus, PROG, SEM, keccak256("revised"), 4, keccak256("revisi"));
        vm.prank(campus);
        vm.expectRevert(StudentCardRegistry.NotAligned.selector);
        reg.issue(PROG, CARD_A, alice, T0 + HALF_YEAR, SEM, r1.aCourse, r1.aCourseProof, 0);
    }

    function test_validityIsBoundedByTheAgreement() public {
        vm.startPrank(campus);
        vm.expectRevert(StudentCardRegistry.BadValidity.selector);
        reg.issue(PROG, CARD_A, alice, T0, SEM, r1.aCourse, r1.aCourseProof, 0); // not in the future
        vm.expectRevert(StudentCardRegistry.BadValidity.selector);
        reg.issue(PROG, CARD_A, alice, T0 + 365 days + 1, SEM, r1.aCourse, r1.aCourseProof, 0); // past agreedAt + maxValidity
        reg.issue(PROG, CARD_A, alice, T0 + 365 days, SEM, r1.aCourse, r1.aCourseProof, 0);
        vm.stopPrank();
        assertEq(reg.agreedAt(PROG, SEM), T0);

        // a year later the same old report can't back a fresh card
        vm.warp(T0 + 300 days);
        vm.prank(campus);
        vm.expectRevert(StudentCardRegistry.BadValidity.selector);
        reg.issue(PROG, CARD_B, bob, T0 + 300 days + HALF_YEAR, SEM, r1.bCourse, r1.bCourseProof, 0);
    }

    function test_onlyTheProgramsCurrentKey() public {
        vm.prank(otherCampus);
        vm.expectRevert(StudentCardRegistry.NotProgramIssuer.selector);
        reg.issue(PROG, CARD_A, alice, T0 + HALF_YEAR, SEM, r1.aCourse, r1.aCourseProof, 0);

        uint256 id = _issueA(CARD_A, alice, 0);
        vm.startPrank(otherCampus);
        vm.expectRevert(StudentCardRegistry.NotProgramIssuer.selector);
        reg.revoke(id, keccak256("not mine"));
        vm.expectRevert(StudentCardRegistry.NotProgramIssuer.selector);
        reg.renew(id, T0 + 300 days, SEM, r1.aCourse, r1.aCourseProof);
        vm.stopPrank();
    }

    function test_rotationMovesEveryRightToTheNewKey() public {
        uint256 id = _issueA(CARD_A, alice, 0);
        address next = address(0xCC);
        anchor.rotateIssuer(PROG, next);

        vm.startPrank(campus);
        vm.expectRevert(StudentCardRegistry.NotProgramIssuer.selector);
        reg.issue(PROG, CARD_B, bob, T0 + HALF_YEAR, SEM, r1.bCourse, r1.bCourseProof, 0);
        vm.expectRevert(StudentCardRegistry.NotProgramIssuer.selector);
        reg.revoke(id, keccak256("leaked key"));
        vm.stopPrank();

        vm.prank(next);
        reg.issue(PROG, CARD_B, bob, T0 + HALF_YEAR, SEM, r1.bCourse, r1.bCourseProof, 0);
        assertEq(reg.card(2).issuer, next);
        vm.prank(next);
        reg.revoke(id, keccak256("diterbitkan dengan kunci yang bocor"));
        assertEq(reg.card(id).issuer, campus, "history keeps the key that issued it");
        assertEq(uint8(reg.state(id)), uint8(StudentCardRegistry.State.REVOKED));
    }

    function test_suspendedProgramCannotWrite() public {
        uint256 id = _issueA(CARD_A, alice, 0);
        anchor.rotateIssuer(PROG, address(0));
        vm.startPrank(campus);
        vm.expectRevert(StudentCardRegistry.NotProgramIssuer.selector);
        reg.issue(PROG, CARD_B, bob, T0 + HALF_YEAR, SEM, r1.bCourse, r1.bCourseProof, 0);
        vm.expectRevert(StudentCardRegistry.NotProgramIssuer.selector);
        reg.revoke(id, keccak256("x"));
        vm.stopPrank();
        assertEq(uint8(reg.state(id)), uint8(StudentCardRegistry.State.ACTIVE), "issued cards stay readable");
    }

    function test_pausedAnchorStopsEveryWrite() public {
        uint256 id = _issueA(CARD_A, alice, 0);
        vm.prank(guardian);
        anchor.pause();
        vm.startPrank(campus);
        vm.expectRevert(StudentCardRegistry.AnchorPaused.selector);
        reg.issue(PROG, CARD_B, bob, T0 + HALF_YEAR, SEM, r1.bCourse, r1.bCourseProof, 0);
        vm.expectRevert(StudentCardRegistry.AnchorPaused.selector);
        reg.renew(id, T0 + 300 days, SEM, r1.aCourse, r1.aCourseProof);
        vm.expectRevert(StudentCardRegistry.AnchorPaused.selector);
        reg.revoke(id, keccak256("x"));
        vm.stopPrank();

        anchor.unpause();
        _issueB();
    }

    function test_revokeRecordedWithReason() public {
        uint256 id = _issueA(CARD_A, alice, 0);
        vm.startPrank(campus);
        vm.expectRevert(StudentCardRegistry.ReasonRequired.selector);
        reg.revoke(id, bytes32(0));
        vm.expectRevert(StudentCardRegistry.UnknownCard.selector);
        reg.revoke(42, keccak256("x"));

        vm.warp(T0 + 10 days);
        vm.expectEmit(address(reg));
        emit CardRevoked(id, keccak256("mengundurkan diri"));
        reg.revoke(id, keccak256("mengundurkan diri"));
        vm.expectRevert(StudentCardRegistry.AlreadyRevoked.selector);
        reg.revoke(id, keccak256("again"));
        vm.expectRevert(StudentCardRegistry.NotLive.selector);
        reg.renew(id, T0 + 300 days, SEM, r1.aCourse, r1.aCourseProof);
        vm.stopPrank();

        StudentCardRegistry.Card memory c = reg.card(id);
        assertEq(c.reasonHash, keccak256("mengundurkan diri"));
        assertEq(c.revokedAt, T0 + 10 days);
        assertEq(uint8(reg.state(id)), uint8(StudentCardRegistry.State.REVOKED));
        assertEq(reg.currentBySubject(PROG, A1), 0);
        assertEq(reg.currentByHolder(PROG, alice), 0);
        // the hash stays taken: a revoked card can't come back under the same hash
        vm.prank(campus);
        vm.expectRevert(StudentCardRegistry.CardExists.selector);
        reg.issue(PROG, CARD_A, alice, T0 + HALF_YEAR, SEM, r1.aCourse, r1.aCourseProof, 0);
        // but the student can get a new card
        uint256 again = _issueA(CARD_A2, alice, 0);
        assertEq(reg.currentBySubject(PROG, A1), again);
    }

    function test_newCardForTheSameStudentReplacesTheOld() public {
        uint256 first = _issueA(CARD_A, alice, 0);
        vm.expectEmit(address(reg));
        emit CardReplaced(first, 2);
        uint256 second = _issueA(CARD_A2, alice, 0); // same agreed record → same subject
        assertEq(reg.card(first).replacedBy, second);
        assertEq(uint8(reg.state(first)), uint8(StudentCardRegistry.State.REPLACED));
        assertEq(uint8(reg.state(second)), uint8(StudentCardRegistry.State.ACTIVE));
        assertEq(reg.currentBySubject(PROG, A1), second);
        assertEq(reg.currentByHolder(PROG, alice), second);

        vm.prank(campus);
        vm.expectRevert(StudentCardRegistry.NotLive.selector);
        reg.renew(first, T0 + 300 days, SEM, r1.aCourse, r1.aCourseProof);
    }

    function test_newWalletAndNewSemesterNeedReplaces() public {
        uint256 first = _issueA(CARD_A, alice, 0);
        Report memory r2 = _report(A2, B2);
        vm.warp(T0 + 150 days);
        _align(anchor, campus, pddikti, PROG, NEXT, r2.root, 4);
        address aliceNewWallet = address(0xA2);

        // neither subject nor wallet carries over: without `replaces` two cards would be live
        vm.prank(campus);
        uint256 loose = reg.issue(PROG, keccak256("loose"), aliceNewWallet, T0 + 300 days, NEXT, r2.aCourse, r2.aCourseProof, 0);
        assertEq(uint8(reg.state(first)), uint8(StudentCardRegistry.State.ACTIVE));

        vm.prank(campus);
        uint256 proper = reg.issue(PROG, CARD_A2, aliceNewWallet, T0 + 300 days, NEXT, r2.aCourse, r2.aCourseProof, first);
        assertEq(reg.card(first).replacedBy, proper, "named card superseded");
        assertEq(reg.card(loose).replacedBy, proper, "and the one holding the same subject and wallet");
    }

    function test_replacesMustBeALiveCardOfTheProgram() public {
        uint256 id = _issueA(CARD_A, alice, 0);
        vm.prank(campus);
        reg.revoke(id, keccak256("x"));
        vm.prank(campus);
        vm.expectRevert(StudentCardRegistry.BadReplacement.selector);
        reg.issue(PROG, CARD_B, bob, T0 + HALF_YEAR, SEM, r1.bCourse, r1.bCourseProof, id);
        vm.prank(campus);
        vm.expectRevert(StudentCardRegistry.BadReplacement.selector);
        reg.issue(PROG, CARD_B, bob, T0 + HALF_YEAR, SEM, r1.bCourse, r1.bCourseProof, 77);
    }

    function test_expiryAndRenewalForTheNextSemester() public {
        uint256 id = _issueA(CARD_A, alice, 0);
        vm.warp(T0 + HALF_YEAR + 1);
        assertEq(uint8(reg.state(id)), uint8(StudentCardRegistry.State.EXPIRED));

        // the next semester is agreed; the campus extends the same card from that report
        Report memory r2 = _report(A2, B2);
        _align(anchor, campus, pddikti, PROG, NEXT, r2.root, 4);
        uint64 until = uint64(block.timestamp) + HALF_YEAR;
        vm.prank(campus);
        reg.renew(id, until, NEXT, r2.aCourse, r2.aCourseProof);

        StudentCardRegistry.Card memory c = reg.card(id);
        assertEq(uint8(reg.state(id)), uint8(StudentCardRegistry.State.ACTIVE));
        assertEq(c.validUntil, until);
        assertEq(c.semesterId, NEXT);
        assertEq(c.subject, A2, "subject follows the newer agreed record");
        assertEq(c.cardHash, CARD_A, "the signed card is unchanged");
        assertEq(reg.currentBySubject(PROG, A2), id);
        assertEq(reg.currentBySubject(PROG, A1), 0);
    }

    function test_renewRules() public {
        uint256 id = _issueA(CARD_A, alice, 0);
        uint256 b = _issueB();
        vm.startPrank(campus);
        vm.expectRevert(StudentCardRegistry.BadValidity.selector);
        reg.renew(id, T0 + HALF_YEAR, SEM, r1.aCourse, r1.aCourseProof); // not later than now
        vm.expectRevert(StudentCardRegistry.OlderSemester.selector);
        reg.renew(id, T0 + 300 days, SEM - 9, r1.aCourse, r1.aCourseProof);
        vm.expectRevert(StudentCardRegistry.SubjectTaken.selector);
        reg.renew(id, T0 + 300 days, SEM, r1.bCourse, r1.bCourseProof); // bob's record backs bob's card
        vm.expectRevert(StudentCardRegistry.UnknownCard.selector);
        reg.renew(42, T0 + 300 days, SEM, r1.aCourse, r1.aCourseProof);
        reg.renew(id, T0 + 300 days, SEM, r1.aCourse, r1.aCourseProof); // same semester, longer, within the bound
        vm.stopPrank();
        assertEq(reg.card(id).validUntil, T0 + 300 days);
        assertEq(uint8(reg.state(b)), uint8(StudentCardRegistry.State.ACTIVE));
    }

    function test_cardsAreKeptApartPerProgram() public {
        // B's campus can't issue under A's program, and A's card ids don't block B's program
        _issueA(CARD_A, alice, 0);
        Report memory rb = _report(keccak256("x1"), keccak256("x2"));
        _align(anchor, otherCampus, pddikti, OTHER, SEM, rb.root, 4);
        vm.prank(otherCampus);
        uint256 id = reg.issue(OTHER, CARD_B, alice, T0 + HALF_YEAR, SEM, rb.aCourse, rb.aCourseProof, 0);
        assertEq(reg.currentByHolder(OTHER, alice), id);
        assertEq(uint8(reg.state(1)), uint8(StudentCardRegistry.State.ACTIVE), "same wallet, other program: not replaced");

        vm.prank(otherCampus);
        vm.expectRevert(StudentCardRegistry.BadReplacement.selector);
        reg.issue(OTHER, keccak256("c"), bob, T0 + HALF_YEAR, SEM, rb.bCourse, rb.bCourseProof, 1);
    }

    function test_rejectsEmptyAndDuplicateInput() public {
        vm.startPrank(campus);
        vm.expectRevert(StudentCardRegistry.EmptyCard.selector);
        reg.issue(PROG, bytes32(0), alice, T0 + HALF_YEAR, SEM, r1.aCourse, r1.aCourseProof, 0);
        vm.expectRevert(StudentCardRegistry.ZeroHolder.selector);
        reg.issue(PROG, CARD_A, address(0), T0 + HALF_YEAR, SEM, r1.aCourse, r1.aCourseProof, 0);
        reg.issue(PROG, CARD_A, alice, T0 + HALF_YEAR, SEM, r1.aCourse, r1.aCourseProof, 0);
        vm.expectRevert(StudentCardRegistry.CardExists.selector);
        reg.issue(PROG, CARD_A, bob, T0 + HALF_YEAR, SEM, r1.bCourse, r1.bCourseProof, 0);
        vm.stopPrank();
    }

    function test_onlyTheAdminChangesMaxValidity() public {
        vm.prank(campus);
        vm.expectRevert(abi.encodeWithSelector(IAccessControl.AccessControlUnauthorizedAccount.selector, campus, bytes32(0)));
        reg.setMaxValidity(200 days);
        vm.expectRevert(StudentCardRegistry.BadValidity.selector);
        reg.setMaxValidity(1 days);
        vm.expectRevert(StudentCardRegistry.BadValidity.selector);
        reg.setMaxValidity(5 * 365 days);
        reg.setMaxValidity(200 days);
        assertEq(reg.maxValidity(), 200 days);

        vm.prank(campus);
        vm.expectRevert(StudentCardRegistry.BadValidity.selector);
        reg.issue(PROG, CARD_A, alice, T0 + 201 days, SEM, r1.aCourse, r1.aCourseProof, 0);
    }
}
