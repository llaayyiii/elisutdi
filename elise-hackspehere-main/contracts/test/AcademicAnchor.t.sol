// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {IAccessControl} from "@openzeppelin/contracts/access/IAccessControl.sol";
import {AcademicAnchor} from "../src/AcademicAnchor.sol";
import {AnchorTest} from "./utils/AnchorTest.sol";

contract AcademicAnchorTest is AnchorTest {
    AcademicAnchor anchor;
    address campus = address(0xCA);
    address pddikti = address(0xDD);
    address guardian = address(0x6A);
    bytes32 constant PROG = keccak256("UNIV-A/IF");
    uint32 constant SEM = 20251;
    bytes32 constant WHY = keccak256("koreksi nilai UAS setelah banding");
    bytes32 constant RECHECK = keccak256("pemeriksaan ulang kiriman Feeder");

    // two-leaf sorted-pair tree: root = keccak(min, max), proof(a) = [b]
    bytes32 leafA = keccak256("a");
    bytes32 leafB = keccak256("b");
    bytes32 root;

    function setUp() public {
        anchor = new AcademicAnchor(address(this));
        anchor.registerProgram(PROG, campus);
        anchor.grantRole(anchor.AUTHORITY(), pddikti);
        anchor.grantRole(anchor.GUARDIAN(), guardian);
        root = leafA < leafB ? keccak256(abi.encode(leafA, leafB)) : keccak256(abi.encode(leafB, leafA));
    }

    function _status() internal view returns (AcademicAnchor.Status s, int256 diff) {
        return anchor.status(PROG, SEM);
    }

    function _assertStatus(AcademicAnchor.Status want) internal view {
        (AcademicAnchor.Status s,) = _status();
        assertEq(uint8(s), uint8(want));
    }

    function _proofA() internal view returns (bytes32[] memory proof) {
        proof = new bytes32[](1);
        proof[0] = leafB;
    }

    // ---- commit-reveal ----

    function test_sealSealRevealRevealAligns() public {
        _commit(anchor, campus, PROG, SEM, root, 2, 0);
        _assertStatus(AcademicAnchor.Status.PENDING);
        _attest(anchor, pddikti, PROG, SEM, root, 2, 0);
        _revealCampus(anchor, campus, PROG, SEM, root, 2);
        _assertStatus(AcademicAnchor.Status.PENDING); // PDDikti hasn't revealed yet
        _revealPddikti(anchor, pddikti, PROG, SEM, root, 2);
        _assertStatus(AcademicAnchor.Status.ALIGNED);
        assertEq(anchor.alignedRoot(PROG, SEM), root);

        assertTrue(anchor.verify(PROG, SEM, leafA, _proofA()));
        assertFalse(anchor.verify(PROG, SEM, keccak256("forged"), _proofA()));
    }

    /// The point of commit-reveal: the campus root is not on-chain until PDDikti has sealed its own,
    /// so PDDikti can't copy it instead of recomputing from Neo Feeder.
    function test_nobodyRevealsBeforeBothSealed() public {
        _commit(anchor, campus, PROG, SEM, root, 2, 0);
        vm.prank(campus);
        vm.expectRevert(AcademicAnchor.NotSealedByBoth.selector);
        anchor.reveal(PROG, SEM, root, 2, CAMPUS_SALT);
    }

    /// A seal names its sender: PDDikti copying the campus seal can't reveal it, and its own reveal
    /// must match the seal it actually submitted.
    function test_copiedSealIsUseless() public {
        bytes32 campusSeal = anchor.sealOf(root, 2, CAMPUS_SALT, campus, PROG, SEM);
        vm.prank(campus);
        anchor.commitRoot(PROG, SEM, campusSeal, 0);
        vm.prank(pddikti);
        anchor.attestRoot(PROG, SEM, campusSeal, 0); // lazy attester copies the seal
        _revealCampus(anchor, campus, PROG, SEM, root, 2); // the campus root is now public

        vm.prank(pddikti);
        vm.expectRevert(AcademicAnchor.BadReveal.selector);
        anchor.reveal(PROG, SEM, root, 2, CAMPUS_SALT);
        _assertStatus(AcademicAnchor.Status.PENDING);
    }

    function test_revealMustMatchTheSeal() public {
        _commit(anchor, campus, PROG, SEM, root, 2, 0);
        _attest(anchor, pddikti, PROG, SEM, root, 2, 0);
        vm.startPrank(campus);
        vm.expectRevert(AcademicAnchor.BadReveal.selector);
        anchor.reveal(PROG, SEM, keccak256("other root"), 2, CAMPUS_SALT);
        vm.expectRevert(AcademicAnchor.BadReveal.selector);
        anchor.reveal(PROG, SEM, root, 3, CAMPUS_SALT);
        vm.expectRevert(AcademicAnchor.BadReveal.selector);
        anchor.reveal(PROG, SEM, root, 2, PDDIKTI_SALT);
        anchor.reveal(PROG, SEM, root, 2, CAMPUS_SALT);
        vm.expectRevert(AcademicAnchor.AlreadyRevealed.selector);
        anchor.reveal(PROG, SEM, root, 2, CAMPUS_SALT);
        vm.stopPrank();

        vm.prank(address(0xBAD));
        vm.expectRevert(AcademicAnchor.BadReveal.selector);
        anchor.reveal(PROG, SEM, root, 2, PDDIKTI_SALT);
    }

    function test_pddiktiNeedsAnOpenCampusRound() public {
        bytes32 seal = anchor.sealOf(root, 2, PDDIKTI_SALT, pddikti, PROG, SEM);
        vm.prank(pddikti);
        vm.expectRevert(AcademicAnchor.NoOpenRound.selector);
        anchor.attestRoot(PROG, SEM, seal, 0);
    }

    function test_emptySealsAndRootsRejected() public {
        vm.prank(campus);
        vm.expectRevert(AcademicAnchor.EmptySeal.selector);
        anchor.commitRoot(PROG, SEM, 0, 0);
        _commit(anchor, campus, PROG, SEM, root, 2, 0);
        vm.prank(pddikti);
        vm.expectRevert(AcademicAnchor.EmptySeal.selector);
        anchor.attestRoot(PROG, SEM, 0, 0);
        _attest(anchor, pddikti, PROG, SEM, root, 2, 0);
        vm.prank(campus);
        vm.expectRevert(AcademicAnchor.EmptyRoot.selector);
        anchor.reveal(PROG, SEM, 0, 2, CAMPUS_SALT);
    }

    // ---- revisions ----

    function test_revisionIsDiscrepancyFromTheMomentItIsSealed() public {
        _align(anchor, campus, pddikti, PROG, SEM, root, 2);

        vm.prank(campus);
        vm.expectRevert(AcademicAnchor.ReasonRequired.selector);
        anchor.commitRoot(PROG, SEM, keccak256("seal"), 0);

        _commit(anchor, campus, PROG, SEM, keccak256("changed"), 3, WHY);
        _assertStatus(AcademicAnchor.Status.DISCREPANCY); // visible before anything is revealed
        assertTrue(anchor.verify(PROG, SEM, leafA, _proofA()), "last agreed root still backs old proofs");
        assertEq(anchor.round(PROG, SEM).authoritySeal, bytes32(0), "PDDikti must seal again for the new round");
    }

    function test_reattestationNeedsReasonAndRealigns() public {
        _align(anchor, campus, pddikti, PROG, SEM, root, 2);
        _commit(anchor, campus, PROG, SEM, keccak256("changed"), 3, WHY);

        bytes32 seal = anchor.sealOf(keccak256("changed"), 3, PDDIKTI_SALT, pddikti, PROG, SEM);
        vm.prank(pddikti);
        vm.expectRevert(AcademicAnchor.ReasonRequired.selector);
        anchor.attestRoot(PROG, SEM, seal, 0);

        _attest(anchor, pddikti, PROG, SEM, keccak256("changed"), 3, RECHECK);
        _revealCampus(anchor, campus, PROG, SEM, keccak256("changed"), 3);
        _assertStatus(AcademicAnchor.Status.DISCREPANCY);
        _revealPddikti(anchor, pddikti, PROG, SEM, keccak256("changed"), 3);
        _assertStatus(AcademicAnchor.Status.ALIGNED);
        assertEq(anchor.alignedRoot(PROG, SEM), keccak256("changed"));

        (AcademicAnchor.Entry[] memory issuer, AcademicAnchor.Entry[] memory authority) = anchor.history(PROG, SEM);
        assertEq(issuer.length, 2);
        assertEq(issuer[1].reasonHash, WHY);
        assertEq(authority[1].reasonHash, RECHECK);
    }

    function test_pddiktiCanReplaceItsSealWithAReasonBeforeRevealing() public {
        _commit(anchor, campus, PROG, SEM, root, 2, 0);
        _attest(anchor, pddikti, PROG, SEM, keccak256("miscounted"), 2, 0);
        _attest(anchor, pddikti, PROG, SEM, root, 2, RECHECK);
        _revealCampus(anchor, campus, PROG, SEM, root, 2);
        _revealPddikti(anchor, pddikti, PROG, SEM, root, 2);
        _assertStatus(AcademicAnchor.Status.ALIGNED);

        bytes32 late = anchor.sealOf(root, 2, PDDIKTI_SALT, pddikti, PROG, SEM);
        vm.prank(pddikti);
        vm.expectRevert(AcademicAnchor.RoundRevealing.selector);
        anchor.attestRoot(PROG, SEM, late, RECHECK);
    }

    /// The copy attack: PDDikti seals something, waits for the campus reveal, then tries to re-seal the now
    /// public campus root (with a reason) and reveal it to reach ALIGNED without recomputing from Feeder.
    function test_pddiktiCannotResealAfterCampusReveal() public {
        _commit(anchor, campus, PROG, SEM, root, 2, 0);
        _attest(anchor, pddikti, PROG, SEM, keccak256("placeholder"), 1, 0);
        _revealCampus(anchor, campus, PROG, SEM, root, 2); // the campus root is public now

        bytes32 copied = anchor.sealOf(root, 2, PDDIKTI_SALT, pddikti, PROG, SEM);
        vm.prank(pddikti);
        vm.expectRevert(AcademicAnchor.RoundRevealing.selector);
        anchor.attestRoot(PROG, SEM, copied, RECHECK);

        // its only options are revealing what it actually sealed, or nothing
        vm.prank(pddikti);
        vm.expectRevert(AcademicAnchor.BadReveal.selector);
        anchor.reveal(PROG, SEM, root, 2, PDDIKTI_SALT);
        _revealPddikti(anchor, pddikti, PROG, SEM, keccak256("placeholder"), 1);
        _assertStatus(AcademicAnchor.Status.DISCREPANCY); // the roots differ: nothing was copied
        assertEq(anchor.alignedRoot(PROG, SEM), bytes32(0));
    }

    /// Symmetric case: after PDDikti reveals, the campus can't adjust the running round. Committing again opens
    /// a new round (a recorded revision with a reason) and clears PDDikti's seal, so PDDikti seals afresh.
    function test_campusCannotProfitFromPddiktiReveal() public {
        _commit(anchor, campus, PROG, SEM, keccak256("campus view"), 3, 0);
        _attest(anchor, pddikti, PROG, SEM, root, 2, 0);
        _revealPddikti(anchor, pddikti, PROG, SEM, root, 2); // PDDikti's root is public, the campus hasn't revealed

        // the campus seal of this round is fixed: revealing PDDikti's root under it fails
        vm.prank(campus);
        vm.expectRevert(AcademicAnchor.BadReveal.selector);
        anchor.reveal(PROG, SEM, root, 2, CAMPUS_SALT);

        // a new seal is a revision: a reason is required, and PDDikti's seal is gone
        bytes32 resealed = anchor.sealOf(root, 2, CAMPUS_SALT, campus, PROG, SEM);
        vm.prank(campus);
        vm.expectRevert(AcademicAnchor.ReasonRequired.selector);
        anchor.commitRoot(PROG, SEM, resealed, 0);
        _commit(anchor, campus, PROG, SEM, root, 2, WHY);
        AcademicAnchor.Round memory r = anchor.round(PROG, SEM);
        assertEq(r.authoritySeal, bytes32(0), "PDDikti must seal again");
        assertFalse(r.authorityRevealed);
        vm.prank(campus);
        vm.expectRevert(AcademicAnchor.NotSealedByBoth.selector);
        anchor.reveal(PROG, SEM, root, 2, CAMPUS_SALT);
        _assertStatus(AcademicAnchor.Status.PENDING);

        // PDDikti seals again from its own data before anything is revealed; only then can the round align
        _attest(anchor, pddikti, PROG, SEM, root, 2, RECHECK);
        _revealCampus(anchor, campus, PROG, SEM, root, 2);
        _revealPddikti(anchor, pddikti, PROG, SEM, root, 2);
        _assertStatus(AcademicAnchor.Status.ALIGNED);
        (AcademicAnchor.Entry[] memory issuer, AcademicAnchor.Entry[] memory authority) = anchor.history(PROG, SEM);
        assertEq(issuer.length, 1, "the abandoned campus seal was never revealed");
        assertEq(issuer[0].reasonHash, WHY, "the revision reason is on record");
        assertEq(authority.length, 2, "both PDDikti reveals stay in the history");
    }

    /// Replacing a seal is still allowed while nobody has revealed (normal flow, re-attestation with reason).
    function test_pddiktiReplacesSealOnlyBeforeAnyReveal() public {
        _commit(anchor, campus, PROG, SEM, root, 2, 0);
        _attest(anchor, pddikti, PROG, SEM, keccak256("first try"), 2, 0);
        _attest(anchor, pddikti, PROG, SEM, root, 2, RECHECK); // nobody revealed yet: fine
        _revealPddikti(anchor, pddikti, PROG, SEM, root, 2);
        bytes32 again = anchor.sealOf(root, 2, PDDIKTI_SALT, pddikti, PROG, SEM);
        vm.prank(pddikti);
        vm.expectRevert(AcademicAnchor.RoundRevealing.selector);
        anchor.attestRoot(PROG, SEM, again, RECHECK);
        _revealCampus(anchor, campus, PROG, SEM, root, 2);
        _assertStatus(AcademicAnchor.Status.ALIGNED);
    }

    function testFuzz_mismatchedRootsNeverAlign(bytes32 r1, bytes32 r2) public {
        vm.assume(r1 != 0 && r2 != 0 && r1 != r2);
        _round(anchor, campus, pddikti, PROG, SEM, r1, 5, r2, 5, 0, 0);
        _assertStatus(AcademicAnchor.Status.DISCREPANCY);
        assertEq(anchor.alignedRoot(PROG, SEM), bytes32(0));
    }

    function testFuzz_sameRootDifferentCountNeverAligns(uint32 a, uint32 b) public {
        vm.assume(a != b);
        _round(anchor, campus, pddikti, PROG, SEM, root, a, root, b, 0, 0);
        (AcademicAnchor.Status s, int256 diff) = _status();
        assertEq(uint8(s), uint8(AcademicAnchor.Status.DISCREPANCY));
        assertEq(diff, int256(uint256(a)) - int256(uint256(b)));
    }

    function test_eventsAndStatusTransitions() public {
        bytes32 seal = anchor.sealOf(root, 2, CAMPUS_SALT, campus, PROG, SEM);
        vm.expectEmit(true, true, false, true);
        emit AcademicAnchor.RootCommitted(PROG, SEM, seal, 0);
        vm.prank(campus);
        anchor.commitRoot(PROG, SEM, seal, 0);
        _attest(anchor, pddikti, PROG, SEM, root, 2, 0);

        vm.expectEmit(true, true, true, true);
        emit AcademicAnchor.RootRevealed(PROG, SEM, false, root, 2, 0, 0);
        _revealCampus(anchor, campus, PROG, SEM, root, 2);

        vm.expectEmit(true, true, false, true);
        emit AcademicAnchor.StatusChanged(PROG, SEM, AcademicAnchor.Status.ALIGNED);
        _revealPddikti(anchor, pddikti, PROG, SEM, root, 2);
    }

    function test_nothingVerifiesBeforeAligned() public {
        _commit(anchor, campus, PROG, SEM, root, 2, 0);
        assertFalse(anchor.verify(PROG, SEM, leafA, _proofA()));
    }

    // ---- who may write ----

    function test_onlyOwnIssuerAndAuthority() public {
        address other = address(0xBAD);
        anchor.registerProgram(keccak256("UNIV-B/IF"), other);
        vm.prank(other);
        vm.expectRevert(AcademicAnchor.NotProgramIssuer.selector);
        anchor.commitRoot(PROG, SEM, keccak256("seal"), 0);

        bytes32 authority = anchor.AUTHORITY(); // read before prank: a view call would consume it
        vm.prank(campus);
        vm.expectRevert(abi.encodeWithSelector(IAccessControl.AccessControlUnauthorizedAccount.selector, campus, authority));
        anchor.attestRoot(PROG, SEM, keccak256("seal"), 0);
    }

    /// PDDikti's key can never also be a campus key, whichever is set up first, and a rotated-out key is free again.
    function test_authorityAndIssuerAreSeparateKeys() public {
        bytes32 authority = anchor.AUTHORITY();
        vm.expectRevert(AcademicAnchor.RoleConflict.selector);
        anchor.registerProgram(keccak256("UNIV-B/IF"), pddikti);
        vm.expectRevert(AcademicAnchor.RoleConflict.selector);
        anchor.rotateIssuer(PROG, pddikti);
        vm.expectRevert(AcademicAnchor.RoleConflict.selector);
        anchor.grantRole(authority, campus);
        assertEq(anchor.issuerPrograms(campus), 1);

        // a key that is issuer of two programs stays blocked until it holds none
        anchor.registerProgram(keccak256("UNIV-B/IF"), campus);
        assertEq(anchor.issuerPrograms(campus), 2);
        anchor.rotateIssuer(PROG, address(0xCC));
        vm.expectRevert(AcademicAnchor.RoleConflict.selector);
        anchor.grantRole(authority, campus);
        anchor.rotateIssuer(keccak256("UNIV-B/IF"), address(0)); // suspend
        assertEq(anchor.issuerPrograms(campus), 0);
        anchor.grantRole(authority, campus);
        assertTrue(anchor.hasRole(authority, campus));

        // and an AUTHORITY key that loses the role may become a campus key
        anchor.revokeRole(authority, pddikti);
        anchor.rotateIssuer(PROG, pddikti);
        assertEq(anchor.programIssuer(PROG), pddikti);
    }

    function test_attestUnknownProgramRejected() public {
        vm.prank(pddikti);
        vm.expectRevert(AcademicAnchor.UnknownProgram.selector);
        anchor.attestRoot(keccak256("NOPE"), SEM, keccak256("seal"), 0);
    }

    // ---- governance ----

    function test_registerProgramIsWriteOnce() public {
        vm.expectRevert(AcademicAnchor.ProgramExists.selector);
        anchor.registerProgram(PROG, address(0xBAD));
        assertEq(anchor.programIssuer(PROG), campus);

        vm.expectRevert(AcademicAnchor.ZeroAddress.selector);
        anchor.registerProgram(keccak256("UNIV-C/IF"), address(0));
    }

    function test_onlyAdminGoverns() public {
        bytes32 admin = anchor.DEFAULT_ADMIN_ROLE();
        bytes32 authority = anchor.AUTHORITY();
        vm.startPrank(pddikti);
        vm.expectRevert(abi.encodeWithSelector(IAccessControl.AccessControlUnauthorizedAccount.selector, pddikti, admin));
        anchor.registerProgram(keccak256("UNIV-C/IF"), pddikti);
        vm.expectRevert(abi.encodeWithSelector(IAccessControl.AccessControlUnauthorizedAccount.selector, pddikti, admin));
        anchor.rotateIssuer(PROG, pddikti);
        vm.expectRevert(abi.encodeWithSelector(IAccessControl.AccessControlUnauthorizedAccount.selector, pddikti, admin));
        anchor.grantRole(authority, pddikti);
        vm.stopPrank();
    }

    function test_rotateIssuerMovesRightsAtOnce() public {
        address replacement = address(0xCC);
        vm.expectEmit(true, true, true, true);
        emit AcademicAnchor.IssuerRotated(PROG, campus, replacement);
        anchor.rotateIssuer(PROG, replacement);

        vm.prank(campus);
        vm.expectRevert(AcademicAnchor.NotProgramIssuer.selector);
        anchor.commitRoot(PROG, SEM, keccak256("seal"), 0);
        _commit(anchor, replacement, PROG, SEM, root, 2, 0);
    }

    /// A round sealed with a key that is rotated out can't be revealed by either key; the new key opens
    /// a fresh round (with a reason, since a submission already exists).
    function test_rotationMidRoundNeedsAFreshRound() public {
        _commit(anchor, campus, PROG, SEM, root, 2, 0);
        _attest(anchor, pddikti, PROG, SEM, root, 2, 0);
        address replacement = address(0xCC);
        anchor.rotateIssuer(PROG, replacement);

        vm.prank(campus);
        vm.expectRevert(AcademicAnchor.BadReveal.selector);
        anchor.reveal(PROG, SEM, root, 2, CAMPUS_SALT);
        vm.prank(replacement);
        vm.expectRevert(AcademicAnchor.BadReveal.selector);
        anchor.reveal(PROG, SEM, root, 2, CAMPUS_SALT);

        _round(anchor, replacement, pddikti, PROG, SEM, root, 2, root, 2, keccak256("kunci diganti"), RECHECK);
        _assertStatus(AcademicAnchor.Status.ALIGNED);
    }

    function test_suspendedProgramCannotCommitButHistoryRemains() public {
        _align(anchor, campus, pddikti, PROG, SEM, root, 2);
        anchor.rotateIssuer(PROG, address(0));
        vm.prank(campus);
        vm.expectRevert(AcademicAnchor.NotProgramIssuer.selector);
        anchor.commitRoot(PROG, SEM, keccak256("seal"), WHY);
        (AcademicAnchor.Entry[] memory issuer,) = anchor.history(PROG, SEM);
        assertEq(issuer.length, 1);
    }

    function test_rotateUnknownProgramRejected() public {
        vm.expectRevert(AcademicAnchor.UnknownProgram.selector);
        anchor.rotateIssuer(keccak256("NOPE"), campus);
    }

    // ---- pause ----

    function test_guardianPausesOnlyCouncilUnpauses() public {
        vm.prank(address(0xBAD));
        vm.expectRevert();
        anchor.pause();

        _commit(anchor, campus, PROG, SEM, root, 2, 0);
        vm.prank(guardian);
        anchor.pause();

        vm.prank(campus);
        vm.expectRevert(AcademicAnchor.EnforcedPause.selector);
        anchor.commitRoot(PROG, SEM, keccak256("seal"), WHY);
        bytes32 seal = anchor.sealOf(root, 2, PDDIKTI_SALT, pddikti, PROG, SEM);
        vm.prank(pddikti);
        vm.expectRevert(AcademicAnchor.EnforcedPause.selector);
        anchor.attestRoot(PROG, SEM, seal, 0);
        vm.prank(campus);
        vm.expectRevert(AcademicAnchor.EnforcedPause.selector);
        anchor.reveal(PROG, SEM, root, 2, CAMPUS_SALT);

        bytes32 admin = anchor.DEFAULT_ADMIN_ROLE();
        vm.prank(guardian);
        vm.expectRevert(abi.encodeWithSelector(IAccessControl.AccessControlUnauthorizedAccount.selector, guardian, admin));
        anchor.unpause();

        anchor.unpause();
        _attest(anchor, pddikti, PROG, SEM, root, 2, 0);
    }

    function test_guardianPauseEndsOnItsOwn() public {
        vm.prank(guardian);
        anchor.pause();
        assertTrue(anchor.paused());
        assertEq(anchor.pausedUntil(), block.timestamp + 14 days);

        vm.warp(block.timestamp + 14 days);
        assertFalse(anchor.paused(), "no council action needed to resume");
        _commit(anchor, campus, PROG, SEM, root, 2, 0);
    }

    function test_rogueGuardianCannotChainPauses() public {
        vm.startPrank(guardian);
        anchor.pause();
        vm.warp(block.timestamp + 14 days);
        vm.expectRevert(AcademicAnchor.GuardianCoolingDown.selector);
        anchor.pause();
        vm.warp(block.timestamp + 14 days);
        anchor.pause();
        vm.stopPrank();
    }

    function test_cooldownIsPerGuardianAndCouncilCanRevoke() public {
        address second = address(0x6B);
        anchor.grantRole(anchor.GUARDIAN(), second);
        vm.prank(guardian);
        anchor.pause();
        anchor.unpause(); // council: false alarm

        vm.prank(guardian);
        vm.expectRevert(AcademicAnchor.GuardianCoolingDown.selector);
        anchor.pause();
        vm.prank(second);
        anchor.pause();

        anchor.revokeRole(anchor.GUARDIAN(), second);
        vm.warp(block.timestamp + 60 days);
        vm.prank(second);
        vm.expectRevert();
        anchor.pause();
    }

    function test_councilCanExtendAndGuardianNeverShortens() public {
        anchor.pauseUntil(uint64(block.timestamp + 30 days));
        vm.prank(guardian);
        anchor.pause();
        assertEq(anchor.pausedUntil(), block.timestamp + 30 days);

        vm.expectRevert(AcademicAnchor.BadPause.selector);
        anchor.pauseUntil(uint64(block.timestamp + 91 days));
        vm.expectRevert(AcademicAnchor.BadPause.selector);
        anchor.pauseUntil(uint64(block.timestamp));

        vm.prank(guardian);
        vm.expectRevert();
        anchor.pauseUntil(uint64(block.timestamp + 1 days));
    }

    function test_pauseWindowBoundedAndAdminOnly() public {
        vm.expectRevert(AcademicAnchor.BadPause.selector);
        anchor.setPauseWindow(30 minutes);
        anchor.setPauseWindow(3 days);
        vm.prank(guardian);
        anchor.pause();
        assertEq(anchor.pausedUntil(), block.timestamp + 3 days);
    }

    // ---- stuck-round visibility ----

    function _progress() internal view returns (bool overdue, AcademicAnchor.Waiting waitingOn, uint64 dueAt) {
        return anchor.roundProgress(PROG, SEM);
    }

    function _assertProgress(bool wantOverdue, AcademicAnchor.Waiting wantWaiting) internal view {
        (bool overdue, AcademicAnchor.Waiting waitingOn,) = _progress();
        assertEq(overdue, wantOverdue, "overdue");
        assertEq(uint8(waitingOn), uint8(wantWaiting), "waitingOn");
    }

    function test_noRoundIsNeverOverdue() public {
        assertEq(anchor.roundDeadline(), 30 days);
        vm.warp(block.timestamp + 365 days);
        (bool overdue, AcademicAnchor.Waiting waitingOn, uint64 dueAt) = _progress();
        assertFalse(overdue);
        assertEq(uint8(waitingOn), uint8(AcademicAnchor.Waiting.NONE));
        assertEq(dueAt, 0);
    }

    function test_campusSealedPddiktiLateToSeal() public {
        uint64 opened = uint64(block.timestamp);
        _commit(anchor, campus, PROG, SEM, root, 2, 0);
        (bool overdue, AcademicAnchor.Waiting waitingOn, uint64 dueAt) = _progress();
        assertFalse(overdue);
        assertEq(uint8(waitingOn), uint8(AcademicAnchor.Waiting.AUTHORITY));
        assertEq(dueAt, opened + 30 days);

        vm.warp(opened + 30 days); // exactly at the deadline: not yet overdue
        _assertProgress(false, AcademicAnchor.Waiting.AUTHORITY);
        vm.warp(opened + 30 days + 1);
        _assertProgress(true, AcademicAnchor.Waiting.AUTHORITY);
    }

    function test_bothSealedNeitherRevealedWaitsOnBoth() public {
        _commit(anchor, campus, PROG, SEM, root, 2, 0);
        _attest(anchor, pddikti, PROG, SEM, root, 2, 0);
        vm.warp(block.timestamp + 31 days);
        _assertProgress(true, AcademicAnchor.Waiting.BOTH);
    }

    function test_campusRevealedPddiktiLateToReveal() public {
        _commit(anchor, campus, PROG, SEM, root, 2, 0);
        _attest(anchor, pddikti, PROG, SEM, root, 2, 0);
        _revealCampus(anchor, campus, PROG, SEM, root, 2);
        vm.warp(block.timestamp + 31 days);
        _assertProgress(true, AcademicAnchor.Waiting.AUTHORITY);
    }

    function test_pddiktiRevealedCampusLateToReveal() public {
        _commit(anchor, campus, PROG, SEM, root, 2, 0);
        _attest(anchor, pddikti, PROG, SEM, root, 2, 0);
        _revealPddikti(anchor, pddikti, PROG, SEM, root, 2);
        _assertProgress(false, AcademicAnchor.Waiting.CAMPUS);
        vm.warp(block.timestamp + 31 days);
        _assertProgress(true, AcademicAnchor.Waiting.CAMPUS);
    }

    function test_completeRoundIsNeverOverdue() public {
        _align(anchor, campus, pddikti, PROG, SEM, root, 2);
        vm.warp(block.timestamp + 365 days);
        (bool overdue, AcademicAnchor.Waiting waitingOn, uint64 dueAt) = _progress();
        assertFalse(overdue);
        assertEq(uint8(waitingOn), uint8(AcademicAnchor.Waiting.NONE));
        assertEq(dueAt, 0);
    }

    /// The deadline is informational: an overdue round still completes and status follows the usual rules.
    function test_overdueRoundKeepsStatusSemantics() public {
        _align(anchor, campus, pddikti, PROG, SEM, root, 2);
        _commit(anchor, campus, PROG, SEM, keccak256("revised"), 2, WHY);
        vm.warp(block.timestamp + 60 days);
        _assertProgress(true, AcademicAnchor.Waiting.AUTHORITY);
        _assertStatus(AcademicAnchor.Status.DISCREPANCY);

        _attest(anchor, pddikti, PROG, SEM, keccak256("revised"), 2, RECHECK);
        _revealCampus(anchor, campus, PROG, SEM, keccak256("revised"), 2);
        _revealPddikti(anchor, pddikti, PROG, SEM, keccak256("revised"), 2);
        _assertStatus(AcademicAnchor.Status.ALIGNED);
        _assertProgress(false, AcademicAnchor.Waiting.NONE);
    }

    function test_revisionRestartsTheClock() public {
        _commit(anchor, campus, PROG, SEM, root, 2, 0);
        vm.warp(block.timestamp + 31 days);
        _assertProgress(true, AcademicAnchor.Waiting.AUTHORITY);
        uint64 reopened = uint64(block.timestamp);
        _commit(anchor, campus, PROG, SEM, keccak256("corrected"), 2, WHY);
        (bool overdue,, uint64 dueAt) = _progress();
        assertFalse(overdue);
        assertEq(dueAt, reopened + 30 days);
    }

    function test_roundDeadlineBoundedAdminOnlyAndAppliesToOpenRounds() public {
        _commit(anchor, campus, PROG, SEM, root, 2, 0);
        vm.warp(block.timestamp + 8 days);
        _assertProgress(false, AcademicAnchor.Waiting.AUTHORITY);

        vm.expectEmit(false, false, false, true);
        emit AcademicAnchor.RoundDeadlineChanged(7 days);
        anchor.setRoundDeadline(7 days);
        assertEq(anchor.roundDeadline(), 7 days);
        _assertProgress(true, AcademicAnchor.Waiting.AUTHORITY);

        vm.expectRevert(AcademicAnchor.BadDeadline.selector);
        anchor.setRoundDeadline(1 days - 1);
        vm.expectRevert(AcademicAnchor.BadDeadline.selector);
        anchor.setRoundDeadline(180 days + 1);
        anchor.setRoundDeadline(1 days);
        anchor.setRoundDeadline(180 days);

        bytes32 admin = anchor.DEFAULT_ADMIN_ROLE();
        vm.prank(guardian);
        vm.expectRevert(abi.encodeWithSelector(IAccessControl.AccessControlUnauthorizedAccount.selector, guardian, admin));
        anchor.setRoundDeadline(10 days);
    }

    function testFuzz_overdueExactlyWhenPastTheDeadline(uint64 deadline, uint64 elapsed) public {
        deadline = uint64(bound(deadline, anchor.MIN_ROUND_DEADLINE(), anchor.MAX_ROUND_DEADLINE()));
        elapsed = uint64(bound(elapsed, 0, 400 days));
        anchor.setRoundDeadline(deadline);
        _commit(anchor, campus, PROG, SEM, root, 2, 0);
        vm.warp(block.timestamp + elapsed);
        (bool overdue,,) = _progress();
        assertEq(overdue, elapsed > deadline);
    }

    function testFuzz_deadlineBounds(uint64 deadline) public {
        if (deadline < 1 days || deadline > 180 days) vm.expectRevert(AcademicAnchor.BadDeadline.selector);
        anchor.setRoundDeadline(deadline);
    }
}
