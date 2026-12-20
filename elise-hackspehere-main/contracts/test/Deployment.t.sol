// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {AnchorTest} from "./utils/AnchorTest.sol";
import {IAccessControl} from "@openzeppelin/contracts/access/IAccessControl.sol";
import {AcademicAnchor} from "../src/AcademicAnchor.sol";
import {AnchorRegistry} from "../src/AnchorRegistry.sol";
import {DiplomaSBT} from "../src/DiplomaSBT.sol";
import {DocumentRegistry} from "../src/DocumentRegistry.sol";
import {EducationFund} from "../src/EducationFund.sol";
import {FeeSchedule} from "../src/FeeSchedule.sol";
import {GovernanceCouncil} from "../src/GovernanceCouncil.sol";
import {ObjectionRegistry} from "../src/ObjectionRegistry.sol";
import {PaymentLedger} from "../src/PaymentLedger.sol";
import {StudentCardRegistry} from "../src/StudentCardRegistry.sol";
import {DeployConsortium, DeployPublic} from "../script/Deploy.s.sol";

/// Runs the real deploy logic from script/Deploy.s.sol (not a copy of it) with the configuration ELISE deploys with
/// (one government superadmin holds the council, requiredGov 1, requiredCampus 0, and is the guardian), then checks
/// that the deployer keeps nothing, that even the superadmin changes nothing except through a public timelocked
/// proposal, and that the incident/governance paths work end to end.
contract DeploymentTest is AnchorTest {
    address campusA = address(0xA0);
    address campusB = address(0xB0);
    address pddikti = address(0xDD);
    address superadmin = address(0x61); // Kemdikti: the only council member, and the guardian
    address guardian = superadmin;
    address bank = address(0xBA);
    address anchorJob = address(0xA9C);
    address puslapdik = address(0xF1);
    bytes32 constant PROG_A = keccak256("KSA/S1-INFORMATIKA");
    bytes32 constant PROG_B = keccak256("KSB/S1-SISTEM-INFORMASI");
    uint32 constant SEM = 20251;
    uint64 constant DELAY = 7 days;

    DeployConsortium script;
    DeployConsortium.Deployed d;
    DeployPublic.Deployed pub;

    function _gov() internal view returns (address[] memory g) {
        g = new address[](1);
        g[0] = superadmin;
    }

    function setUp() public {
        DeployConsortium.Config memory c;
        c.gov = _gov();
        c.campus = new address[](0);
        (c.requiredGov, c.requiredCampus, c.delay, c.minDelay) = (1, 0, DELAY, DELAY);
        (c.guardian, c.authority, c.bank) = (guardian, pddikti, bank);
        c.programCodes = new string[](2);
        (c.programCodes[0], c.programCodes[1]) = ("KSA/S1-INFORMATIKA", "KSB/S1-SISTEM-INFORMASI");
        c.programIssuers = new address[](2);
        (c.programIssuers[0], c.programIssuers[1]) = (campusA, campusB);
        c.funders = new address[](1);
        c.funders[0] = puslapdik;

        script = new DeployConsortium();
        d = script.deploy(c, address(script)); // the script contract is the deployer here
        pub = new DeployPublic().deploy(_gov(), new address[](0), 1, 0, DELAY, DELAY, anchorJob);
    }

    /// The superadmin proposes (its approval queues it), nothing happens during the timelock, then anyone executes.
    function _pass(GovernanceCouncil c, address target, bytes memory data) internal {
        vm.prank(superadmin);
        uint256 id = c.propose(target, data, keccak256(data));
        assertEq(uint8(c.state(id)), uint8(GovernanceCouncil.State.Queued));
        vm.warp(block.timestamp + DELAY - 1);
        vm.expectRevert(GovernanceCouncil.NotReady.selector);
        c.execute(id);
        vm.warp(block.timestamp + 1);
        c.execute(id);
    }

    function test_scriptRegistersProgramsAndRoles() public view {
        assertEq(d.anchor.programIssuer(PROG_A), campusA);
        assertEq(d.anchor.programIssuer(PROG_B), campusB);
        assertTrue(d.anchor.hasRole(d.anchor.AUTHORITY(), pddikti));
        assertTrue(d.anchor.hasRole(d.anchor.GUARDIAN(), guardian));
        assertTrue(d.payments.hasRole(d.payments.BANK(), bank));
        assertEq(address(d.documents.anchor()), address(d.anchor));
        assertEq(address(d.fund.anchor()), address(d.anchor));
        assertTrue(d.fund.hasRole(d.fund.BANK(), bank));
        assertTrue(d.fund.hasRole(d.fund.FUNDER(), puslapdik));
        assertEq(address(d.fund.ledger()), address(d.payments));
        assertEq(address(d.fees.anchor()), address(d.anchor));
        assertEq(address(d.objections.anchor()), address(d.anchor));
        assertEq(address(d.cards.anchor()), address(d.anchor));
        assertEq(d.cards.maxValidity(), 365 days);
        assertEq(d.anchor.roundDeadline(), 30 days);
        assertEq(d.council.requiredGov(), 1);
        assertEq(d.council.requiredCampus(), 0);
        assertEq(d.council.governmentMembers(), 1);
        assertEq(d.council.campusMembers(), 0);
        assertEq(uint8(d.council.groupOf(superadmin)), uint8(GovernanceCouncil.Group.Government));
        assertEq(d.council.delay(), DELAY);
        assertEq(d.council.minDelay(), DELAY);
        assertEq(pub.council.minDelay(), DELAY);
        assertEq(pub.council.requiredGov(), 1);
        assertEq(pub.council.requiredCampus(), 0);
        assertEq(uint8(pub.council.groupOf(superadmin)), uint8(GovernanceCouncil.Group.Government));
    }

    function test_noSingleKeyIsAdminAfterBootstrap() public {
        bytes32 admin = d.anchor.DEFAULT_ADMIN_ROLE();
        address deployer = address(script);
        assertFalse(d.anchor.hasRole(admin, deployer));
        assertFalse(d.sbt.hasRole(admin, deployer));
        assertFalse(d.payments.hasRole(admin, deployer));
        assertFalse(d.fund.hasRole(admin, deployer));
        assertFalse(d.cards.hasRole(admin, deployer));
        assertTrue(d.cards.hasRole(admin, address(d.council)));
        assertTrue(d.fund.hasRole(admin, address(d.council)));
        assertTrue(d.anchor.hasRole(admin, address(d.council)));
        assertTrue(d.sbt.hasRole(admin, address(d.council)));
        assertTrue(d.payments.hasRole(admin, address(d.council)));
        assertTrue(pub.registry.hasRole(admin, address(pub.council)));

        vm.prank(deployer);
        vm.expectRevert(abi.encodeWithSelector(IAccessControl.AccessControlUnauthorizedAccount.selector, deployer, admin));
        d.anchor.registerProgram(keccak256("ROGUE"), deployer);
    }

    /// The C1 attack: one admin key grants itself AUTHORITY or re-points a program to a key it controls.
    function test_adminSelfAlignAttackNoLongerPossible() public {
        bytes32 authority = d.anchor.AUTHORITY();
        vm.startPrank(superadmin); // even the superadmin, directly instead of through a proposal
        vm.expectRevert();
        d.anchor.grantRole(authority, superadmin);
        vm.expectRevert();
        d.anchor.rotateIssuer(PROG_A, superadmin);
        vm.stopPrank();
    }

    /// The superadmin's emergency stop is immediate, but lifting it early is a council proposal like any other.
    function test_superadminPausesAtOnceButUnpausesOnlyThroughTheCouncil() public {
        vm.prank(superadmin);
        d.anchor.pause();
        assertTrue(d.anchor.paused());
        vm.prank(superadmin);
        vm.expectRevert();
        d.anchor.unpause();
        vm.prank(superadmin);
        vm.expectRevert(AcademicAnchor.GuardianCoolingDown.selector);
        d.anchor.pause();

        _pass(d.council, address(d.anchor), abi.encodeCall(AcademicAnchor.unpause, ()));
        assertFalse(d.anchor.paused());
    }

    function test_leakedCampusKeyIncidentEndToEnd() public {
        // normal semester: A reports, PDDikti agrees, a payment is settled, a document recorded
        _align(d.anchor, campusA, pddikti, PROG_A, SEM, keccak256("root-v1"), 10);
        vm.prank(bank);
        d.payments.settle(PROG_A, keccak256("receipt-1"), 1);
        vm.prank(campusA);
        d.documents.record(PROG_A, keccak256("sk.pdf"), 2, keccak256("yudisium"));
        AcademicAnchor.Record memory enrolment = AcademicAnchor.Record(keccak256("nim|salt"), "@KTM", 0, "TERDAFTAR", 0, 1);
        vm.prank(campusA);
        vm.expectRevert(StudentCardRegistry.NotInReport.selector); // root-v1 has no such record
        d.cards.issue(PROG_A, keccak256("ktm"), address(0x57D), uint64(block.timestamp + 30 days), SEM, enrolment, new bytes32[](0), 0);
        vm.prank(campusA);
        d.fees.publish(PROG_A, 2025, 1, 3, 4_800_000, uint64(block.timestamp), 0);

        // campus A's key leaks: the guardian stops every contract at once
        vm.prank(guardian);
        d.anchor.pause();
        vm.startPrank(campusA);
        vm.expectRevert(PaymentLedger.AnchorPaused.selector);
        d.payments.book(PROG_A, keccak256("receipt-1"), 1);
        vm.expectRevert(DocumentRegistry.AnchorPaused.selector);
        d.documents.record(PROG_A, keccak256("forged.pdf"), 3, keccak256("x"));
        vm.expectRevert(FeeSchedule.AnchorPaused.selector);
        d.fees.publish(PROG_A, 2025, 1, 3, 9_000_000, uint64(block.timestamp), keccak256("x"));
        vm.expectRevert(StudentCardRegistry.AnchorPaused.selector);
        d.cards.issue(PROG_A, keccak256("ktm"), address(0x57D), uint64(block.timestamp + 30 days), SEM, enrolment, new bytes32[](0), 0);
        vm.stopPrank();

        // the council rotates A's key and unpauses, each after the timelock
        address newKey = address(0xA1);
        _pass(d.council, address(d.anchor), abi.encodeCall(AcademicAnchor.rotateIssuer, (PROG_A, newKey)));
        _pass(d.council, address(d.anchor), abi.encodeCall(AcademicAnchor.unpause, ()));

        // the leaked key is dead everywhere; the new key carries on, and history is intact
        vm.startPrank(campusA);
        vm.expectRevert(AcademicAnchor.NotProgramIssuer.selector);
        d.anchor.commitRoot(PROG_A, SEM, keccak256("seal-evil"), keccak256("x"));
        vm.expectRevert(PaymentLedger.NotProgramIssuer.selector);
        d.payments.book(PROG_A, keccak256("receipt-1"), 1);
        vm.expectRevert(DocumentRegistry.NotProgramIssuer.selector);
        d.documents.record(PROG_A, keccak256("forged.pdf"), 3, keccak256("x"));
        vm.expectRevert(FeeSchedule.NotProgramIssuer.selector);
        d.fees.publish(PROG_A, 2025, 1, 3, 9_000_000, uint64(block.timestamp), keccak256("x"));
        vm.expectRevert(StudentCardRegistry.NotProgramIssuer.selector);
        d.cards.issue(PROG_A, keccak256("ktm"), address(0x57D), uint64(block.timestamp + 30 days), SEM, enrolment, new bytes32[](0), 0);
        vm.stopPrank();

        vm.prank(newKey);
        d.fees.publish(PROG_A, 2025, 1, 3, 5_000_000, uint64(block.timestamp), keccak256("tarif dikoreksi"));
        assertEq(d.fees.versionCount(PROG_A, 2025, 1, 3), 2);
        vm.prank(newKey);
        d.payments.book(PROG_A, keccak256("receipt-1"), 1);
        vm.prank(newKey);
        d.documents.revoke(PROG_A, keccak256("sk.pdf"), keccak256("dicatat sebelum kunci bocor; diterbitkan ulang"));
        assertTrue(d.documents.document(PROG_A, keccak256("sk.pdf")).revoked);
        assertEq(d.anchor.alignedRoot(PROG_A, SEM), keccak256("root-v1"));
    }

    function test_onboardingANewBankNeedsTheCouncil() public {
        address newBank = address(0xBB);
        bytes32 bankRole = d.payments.BANK();
        vm.prank(superadmin);
        vm.expectRevert();
        d.payments.grantRole(bankRole, newBank);

        _pass(d.council, address(d.payments), abi.encodeCall(IAccessControl.grantRole, (bankRole, newBank)));
        vm.prank(newBank);
        d.payments.settle(PROG_B, keccak256("receipt-b"), 1);
    }

    function test_onboardingAFunderNeedsTheCouncil() public {
        address pemda = address(0xF2);
        bytes32 funderRole = d.fund.FUNDER();
        vm.prank(superadmin);
        vm.expectRevert();
        d.fund.grantRole(funderRole, pemda);

        _pass(d.council, address(d.fund), abi.encodeCall(IAccessControl.grantRole, (funderRole, pemda)));
        vm.prank(pemda);
        d.fund.createFund(keccak256("BEASISWA-PEMDA"), keccak256("Beasiswa Pemda"));
        (address owner,) = d.fund.funds(keccak256("BEASISWA-PEMDA"));
        assertEq(owner, pemda);
    }

    function test_publicAnchorCorrectionGoesThroughThePublicCouncil() public {
        vm.startPrank(anchorJob);
        pub.registry.anchor(100, keccak256("b100"));
        pub.registry.anchor(type(uint256).max, keccak256("typo"));
        vm.stopPrank();

        _pass(pub.council, address(pub.registry), abi.encodeCall(AnchorRegistry.correctLatest, (100, keccak256("salah ketik"))));
        vm.prank(anchorJob);
        pub.registry.anchor(200, keccak256("b200"));
        assertEq(pub.registry.latestBlock(), 200);
    }

    function test_mismatchedProgramListsRejected() public {
        DeployConsortium.Config memory c;
        c.gov = _gov();
        (c.requiredGov, c.requiredCampus, c.delay, c.minDelay) = (1, 0, DELAY, DELAY);
        c.programCodes = new string[](2);
        c.programIssuers = new address[](1);
        DeployConsortium s = new DeployConsortium();
        vm.expectRevert(DeployConsortium.ProgramsMismatch.selector);
        s.deploy(c, address(s));
    }

    /// One key as both PDDikti and a campus would make dual attestation one party agreeing with itself.
    function test_authorityCannotAlsoBeACampusKey() public {
        DeployConsortium.Config memory c;
        c.gov = _gov();
        (c.requiredGov, c.requiredCampus, c.delay, c.minDelay) = (1, 0, DELAY, DELAY);
        (c.guardian, c.authority, c.bank) = (guardian, campusA, bank);
        c.programCodes = new string[](1);
        c.programCodes[0] = "KSA/S1-INFORMATIKA";
        c.programIssuers = new address[](1);
        c.programIssuers[0] = campusA;
        DeployConsortium s = new DeployConsortium();
        vm.expectRevert(AcademicAnchor.RoleConflict.selector);
        s.deploy(c, address(s));
    }

    function test_councilTimelockFloorHolds() public {
        vm.prank(address(d.council));
        vm.expectRevert(GovernanceCouncil.BadDelay.selector);
        d.council.setDelay(DELAY - 1);
        vm.prank(address(pub.council));
        vm.expectRevert(GovernanceCouncil.BadDelay.selector);
        pub.council.setDelay(1 hours);
    }

    function test_roundDeadlineChangesOnlyThroughTheCouncil() public {
        vm.prank(superadmin);
        vm.expectRevert();
        d.anchor.setRoundDeadline(7 days);

        _pass(d.council, address(d.anchor), abi.encodeCall(AcademicAnchor.setRoundDeadline, (7 days)));
        assertEq(d.anchor.roundDeadline(), 7 days);
    }

    function test_educationFundPayoutCitesTheDeployedLedger() public {
        bytes32 nim = keccak256("2305110001|salt");
        AcademicAnchor.Record memory rec = AcademicAnchor.Record(nim, "@DANA", 0, "TERDAFTAR", 0, 1);
        bytes32 leaf = d.anchor.leafOf(rec);
        _align(d.anchor, campusA, pddikti, PROG_A, SEM, leaf, 1); // single-leaf tree: root = leaf
        bytes32 kip = keccak256("KIP-KULIAH-2025");
        vm.startPrank(puslapdik);
        d.fund.createFund(kip, keccak256("KIP Kuliah 2025"));
        d.fund.authorize(kip, PROG_A, SEM, rec, new bytes32[](0), address(0x57D), keccak256("amount"));
        vm.stopPrank();

        vm.startPrank(bank);
        vm.expectRevert(EducationFund.ReceiptNotSettled.selector);
        d.fund.settle(kip, SEM, nim, keccak256("kip-transfer"));
        d.payments.settle(PROG_A, keccak256("kip-transfer"), 1);
        d.fund.settle(kip, SEM, nim, keccak256("kip-transfer"));
        vm.stopPrank();
        assertEq(uint8(d.fund.disbursement(kip, SEM, nim).state), uint8(EducationFund.State.SETTLED));
    }

    function test_objectionsUsePddiktiFromTheAnchor() public {
        uint256 studentKey = 0x57D;
        address student = vm.addr(studentKey);
        bytes32 subject = keccak256("2305110001|salt");
        bytes32 typeHash = keccak256(
            "FileObjection(address student,bytes32 programId,uint32 semesterId,uint8 kind,bytes32 subject,bytes32 evidenceHash,uint256 nonce)"
        );
        bytes32 structHash = keccak256(abi.encode(typeHash, student, PROG_A, SEM, uint8(1), subject, bytes32(0), uint256(0)));
        (uint8 v, bytes32 r, bytes32 s) =
            vm.sign(studentKey, keccak256(abi.encodePacked("\x19\x01", d.objections.domainSeparator(), structHash)));
        uint256 id = d.objections.file(ObjectionRegistry.Filing(student, PROG_A, SEM, 1, subject, bytes32(0)), v, r, s);

        vm.prank(campusB);
        vm.expectRevert(ObjectionRegistry.NotAllowed.selector);
        d.objections.respond(id, keccak256("bukan prodi kami"));
        vm.prank(pddikti);
        d.objections.escalate(id, keccak256("tidak dijawab kampus"));
        vm.prank(campusA);
        vm.expectRevert(ObjectionRegistry.NotAllowed.selector);
        d.objections.resolve(id, keccak256("ditutup sepihak"));
        vm.prank(pddikti);
        d.objections.resolve(id, keccak256("nilai dikoreksi"));
        assertEq(uint8(d.objections.objection(id).state), uint8(ObjectionRegistry.State.RESOLVED));
    }

    function test_studentCardsFollowTheAnchorAndTheCouncil() public {
        bytes32 nim = keccak256("2305110003|salt");
        AcademicAnchor.Record memory rec = AcademicAnchor.Record(nim, "@KTM", 0, "TERDAFTAR", 0, 1);
        _align(d.anchor, campusA, pddikti, PROG_A, SEM, d.anchor.leafOf(rec), 1); // single-leaf tree: root = leaf
        uint64 until = uint64(block.timestamp + 180 days);
        vm.prank(campusB);
        vm.expectRevert(StudentCardRegistry.NotProgramIssuer.selector);
        d.cards.issue(PROG_A, keccak256("ktm-dimas"), address(0x57D), until, SEM, rec, new bytes32[](0), 0);
        vm.prank(campusA);
        uint256 id = d.cards.issue(PROG_A, keccak256("ktm-dimas"), address(0x57D), until, SEM, rec, new bytes32[](0), 0);
        assertEq(uint8(d.cards.state(id)), uint8(StudentCardRegistry.State.ACTIVE));

        vm.prank(superadmin);
        vm.expectRevert();
        d.cards.setMaxValidity(180 days);
        _pass(d.council, address(d.cards), abi.encodeCall(StudentCardRegistry.setMaxValidity, (180 days)));
        assertEq(d.cards.maxValidity(), 180 days);
    }
}
