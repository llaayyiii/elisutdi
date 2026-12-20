// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test} from "forge-std/Test.sol";
import {AcademicAnchor} from "../src/AcademicAnchor.sol";
import {GovernanceCouncil} from "../src/GovernanceCouncil.sol";

contract GovernanceCouncilTest is Test {
    GovernanceCouncil council;
    AcademicAnchor anchor;

    // government: Kemdikti, LLDIKTI, INA Digital · campus: PTN rep, PTS rep
    address kemdikti = address(0xA1);
    address lldikti = address(0xA2);
    address inaDigital = address(0xA3);
    address ptn = address(0xB1);
    address pts = address(0xB2);
    address campusKey = address(0xCA);
    address replacement = address(0xCC);
    bytes32 constant PROG = keccak256("KSB/S1-SISTEM-INFORMASI");
    uint64 constant DELAY = 7 days;

    function setUp() public {
        address[] memory gov = new address[](3);
        (gov[0], gov[1], gov[2]) = (kemdikti, lldikti, inaDigital);
        address[] memory campus = new address[](2);
        (campus[0], campus[1]) = (ptn, pts);
        council = new GovernanceCouncil(gov, campus, 2, 1, DELAY, DELAY);

        anchor = new AcademicAnchor(address(this));
        anchor.registerProgram(PROG, campusKey);
        anchor.grantRole(anchor.DEFAULT_ADMIN_ROLE(), address(council));
        anchor.renounceRole(anchor.DEFAULT_ADMIN_ROLE(), address(this));
    }

    function _rotateCall() internal view returns (bytes memory) {
        return abi.encodeCall(AcademicAnchor.rotateIssuer, (PROG, replacement));
    }

    function _propose(address who, address target, bytes memory data) internal returns (uint256) {
        vm.prank(who);
        return council.propose(target, data, keccak256("ganti kunci Kampus B: kunci lama bocor"));
    }

    function _approve(address who, uint256 id) internal {
        vm.prank(who);
        council.approve(id);
    }

    function _state(uint256 id) internal view returns (GovernanceCouncil.State) {
        return council.state(id);
    }

    function test_twoGovernmentPlusOneCampusAfterTimelock() public {
        uint256 id = _propose(lldikti, address(anchor), _rotateCall()); // LLDIKTI proposes for a PTS
        _approve(kemdikti, id);
        assertEq(uint8(_state(id)), uint8(GovernanceCouncil.State.Pending), "no campus vote yet");

        vm.expectEmit(true, false, false, true);
        emit GovernanceCouncil.Queued(id, uint64(block.timestamp) + DELAY);
        _approve(pts, id);
        assertEq(uint8(_state(id)), uint8(GovernanceCouncil.State.Queued));

        vm.expectRevert(GovernanceCouncil.NotReady.selector);
        council.execute(id);

        vm.warp(block.timestamp + DELAY);
        assertEq(uint8(_state(id)), uint8(GovernanceCouncil.State.Ready));
        council.execute(id); // anyone may execute
        assertEq(anchor.programIssuer(PROG), replacement);
        assertEq(uint8(_state(id)), uint8(GovernanceCouncil.State.Executed));

        vm.expectRevert(GovernanceCouncil.NotReady.selector);
        council.execute(id);
    }

    function test_governmentAloneCannotAct() public {
        uint256 id = _propose(kemdikti, address(anchor), _rotateCall());
        _approve(lldikti, id);
        _approve(inaDigital, id);
        vm.warp(block.timestamp + 365 days);
        assertEq(uint8(_state(id)), uint8(GovernanceCouncil.State.Pending));
        vm.expectRevert(GovernanceCouncil.NotReady.selector);
        council.execute(id);
        assertEq(anchor.programIssuer(PROG), campusKey);
    }

    function test_campusAloneCannotAct() public {
        uint256 id = _propose(ptn, address(anchor), _rotateCall());
        _approve(pts, id);
        _approve(kemdikti, id); // still only one government vote
        vm.warp(block.timestamp + 365 days);
        vm.expectRevert(GovernanceCouncil.NotReady.selector);
        council.execute(id);
    }

    function test_objectionDuringTimelockStopsAndRestartsClock() public {
        uint256 id = _propose(kemdikti, address(anchor), _rotateCall());
        _approve(lldikti, id);
        _approve(ptn, id);
        vm.warp(block.timestamp + DELAY - 1);

        vm.prank(ptn); // the campus side objects before it takes effect
        council.revokeApproval(id);
        assertEq(uint8(_state(id)), uint8(GovernanceCouncil.State.Pending));
        assertEq(council.proposal(id).eta, 0);
        vm.warp(block.timestamp + 1);
        vm.expectRevert(GovernanceCouncil.NotReady.selector);
        council.execute(id);

        _approve(pts, id); // re-queued with a fresh, full timelock
        assertEq(council.proposal(id).eta, uint64(block.timestamp) + DELAY);
    }

    function test_onlyMembersProposeAndApprove() public {
        vm.prank(campusKey);
        vm.expectRevert(GovernanceCouncil.NotMember.selector);
        council.propose(address(anchor), _rotateCall(), 0);

        uint256 id = _propose(kemdikti, address(anchor), _rotateCall());
        vm.prank(campusKey);
        vm.expectRevert(GovernanceCouncil.NotMember.selector);
        council.approve(id);

        vm.prank(kemdikti);
        vm.expectRevert(GovernanceCouncil.AlreadyApproved.selector);
        council.approve(id);
    }

    function test_onlyProposerCancels() public {
        uint256 id = _propose(kemdikti, address(anchor), _rotateCall());
        vm.prank(lldikti);
        vm.expectRevert(GovernanceCouncil.NotProposer.selector);
        council.cancel(id);
        vm.prank(kemdikti);
        council.cancel(id);
        assertEq(uint8(_state(id)), uint8(GovernanceCouncil.State.Cancelled));
        vm.prank(lldikti);
        vm.expectRevert(GovernanceCouncil.NotActive.selector);
        council.approve(id);
    }

    function test_revertedCallBubblesAndStaysExecutable() public {
        // registering an existing program reverts inside the target
        uint256 id = _propose(kemdikti, address(anchor), abi.encodeCall(AcademicAnchor.registerProgram, (PROG, replacement)));
        _approve(lldikti, id);
        _approve(ptn, id);
        vm.warp(block.timestamp + DELAY);
        vm.expectRevert(
            abi.encodeWithSelector(GovernanceCouncil.CallFailed.selector, abi.encodeWithSelector(AcademicAnchor.ProgramExists.selector))
        );
        council.execute(id);
        assertEq(uint8(_state(id)), uint8(GovernanceCouncil.State.Ready), "a reverted execution is rolled back");
    }

    function test_selfAdministrationOnlyThroughProposals() public {
        vm.expectRevert(GovernanceCouncil.OnlyCouncil.selector);
        council.addMember(address(0xB3), GovernanceCouncil.Group.Campus);

        uint256 id = _propose(
            kemdikti, address(council), abi.encodeCall(GovernanceCouncil.addMember, (address(0xB3), GovernanceCouncil.Group.Campus))
        );
        _approve(lldikti, id);
        _approve(ptn, id);
        vm.warp(block.timestamp + DELAY);
        council.execute(id);
        assertEq(uint8(council.groupOf(address(0xB3))), uint8(GovernanceCouncil.Group.Campus));
        assertEq(council.campusMembers(), 3);
    }

    function test_thresholdsNeedGovernmentAndStayReachable() public {
        bytes memory zeroGov = abi.encodeCall(GovernanceCouncil.setThresholds, (0, 2));
        uint256 id = _propose(kemdikti, address(council), zeroGov);
        _approve(lldikti, id);
        _approve(ptn, id);
        vm.warp(block.timestamp + DELAY);
        vm.expectRevert(
            abi.encodeWithSelector(GovernanceCouncil.CallFailed.selector, abi.encodeWithSelector(GovernanceCouncil.BadThresholds.selector))
        );
        council.execute(id);

        address[] memory gov = new address[](1);
        gov[0] = kemdikti;
        address[] memory campus = new address[](1);
        campus[0] = ptn;
        vm.expectRevert(GovernanceCouncil.BadThresholds.selector);
        new GovernanceCouncil(gov, campus, 2, 1, DELAY, DELAY); // 2 government votes can never be reached
        vm.expectRevert(GovernanceCouncil.BadThresholds.selector);
        new GovernanceCouncil(gov, campus, 1, 2, DELAY, DELAY); // nor 2 campus votes
        vm.expectRevert(GovernanceCouncil.BadThresholds.selector);
        new GovernanceCouncil(gov, campus, 0, 1, DELAY, DELAY); // campus alone never decides
    }

    /// The council may move to the single-superadmin configuration (campus approvals no longer required), but only
    /// through its own proposal, i.e. with the current thresholds and the timelock.
    function test_campusThresholdMayDropToZeroThroughTheCouncil() public {
        uint256 id = _propose(kemdikti, address(council), abi.encodeCall(GovernanceCouncil.setThresholds, (1, 0)));
        _approve(lldikti, id);
        _approve(ptn, id);
        vm.warp(block.timestamp + DELAY);
        council.execute(id);
        assertEq(council.requiredGov(), 1);
        assertEq(council.requiredCampus(), 0);

        uint256 rotate = _propose(inaDigital, address(anchor), _rotateCall());
        assertEq(uint8(_state(rotate)), uint8(GovernanceCouncil.State.Queued), "one government approval queues it");
    }

    function test_removedMembersApprovalStopsCounting() public {
        // first, a proposal that already has 2 gov + 1 campus approvals
        uint256 target = _propose(kemdikti, address(anchor), _rotateCall());
        _approve(lldikti, target);
        _approve(ptn, target);

        // the council removes LLDIKTI's member key (e.g. it leaked); needs inaDigital as the 2nd gov vote
        uint256 removal = _propose(kemdikti, address(council), abi.encodeCall(GovernanceCouncil.removeMember, (lldikti)));
        _approve(inaDigital, removal);
        _approve(pts, removal);
        vm.warp(block.timestamp + DELAY);
        council.execute(removal);

        (uint8 gov,) = council.tally(target);
        assertEq(gov, 1, "the removed member's earlier approval no longer counts");
        vm.expectRevert(GovernanceCouncil.NotReady.selector);
        council.execute(target);
    }

    function test_delayIsBounded() public {
        address[] memory gov = new address[](2);
        (gov[0], gov[1]) = (kemdikti, lldikti);
        address[] memory campus = new address[](1);
        campus[0] = ptn;
        vm.expectRevert(GovernanceCouncil.BadDelay.selector);
        new GovernanceCouncil(gov, campus, 2, 1, 91 days, DELAY);

        uint256 id = _propose(kemdikti, address(council), abi.encodeCall(GovernanceCouncil.setDelay, (14 days)));
        _approve(lldikti, id);
        _approve(ptn, id);
        vm.warp(block.timestamp + DELAY);
        council.execute(id);
        assertEq(council.delay(), 14 days);
    }

    /// The floor is fixed at deployment: the council can't vote its own timelock below it.
    function test_delayNeverBelowTheDeployedMinimum() public {
        assertEq(council.minDelay(), DELAY);
        uint256 id = _propose(kemdikti, address(council), abi.encodeCall(GovernanceCouncil.setDelay, (1 days)));
        _approve(lldikti, id);
        _approve(ptn, id);
        vm.warp(block.timestamp + DELAY);
        vm.expectRevert(
            abi.encodeWithSelector(GovernanceCouncil.CallFailed.selector, abi.encodeWithSelector(GovernanceCouncil.BadDelay.selector))
        );
        council.execute(id);
        assertEq(council.delay(), DELAY);

        id = _propose(kemdikti, address(council), abi.encodeCall(GovernanceCouncil.setDelay, (DELAY)));
        _approve(lldikti, id);
        _approve(ptn, id);
        vm.warp(block.timestamp + DELAY);
        council.execute(id); // exactly the floor is fine
        assertEq(council.delay(), DELAY);
    }

    function test_minimumIsCheckedAtDeployment() public {
        address[] memory gov = new address[](1);
        gov[0] = kemdikti;
        vm.expectRevert(GovernanceCouncil.BadDelay.selector);
        new GovernanceCouncil(gov, new address[](0), 1, 0, 1 days, DELAY); // timelock below its own floor
        vm.expectRevert(GovernanceCouncil.BadDelay.selector);
        new GovernanceCouncil(gov, new address[](0), 1, 0, 91 days, 91 days); // floor above MAX_DELAY
        // a demo council may use a short floor, but still never below it
        GovernanceCouncil demo = new GovernanceCouncil(gov, new address[](0), 1, 0, 120, 120);
        assertEq(demo.minDelay(), 120);
        vm.prank(address(demo));
        vm.expectRevert(GovernanceCouncil.BadDelay.selector);
        demo.setDelay(119);
    }

    function test_duplicateOrZeroMembersRejected() public {
        address[] memory gov = new address[](2);
        (gov[0], gov[1]) = (kemdikti, kemdikti);
        address[] memory campus = new address[](1);
        campus[0] = ptn;
        vm.expectRevert(GovernanceCouncil.BadMember.selector);
        new GovernanceCouncil(gov, campus, 1, 1, DELAY, DELAY);

        campus[0] = kemdikti; // same key in both groups
        gov = new address[](1);
        gov[0] = kemdikti;
        vm.expectRevert(GovernanceCouncil.BadMember.selector);
        new GovernanceCouncil(gov, campus, 1, 1, DELAY, DELAY);
    }

    /// For every subset of the five members, the proposal is executable exactly when it has
    /// at least two government and one campus approval.
    function testFuzz_executableIffTwoGovAndOneCampus(uint8 mask) public {
        address[5] memory members = [kemdikti, lldikti, inaDigital, ptn, pts];
        mask = uint8(bound(mask, 1, 31));
        address proposer;
        uint256 gov;
        uint256 campus;
        for (uint256 i; i < 5; i++) {
            if (mask & (1 << i) == 0) continue;
            if (proposer == address(0)) proposer = members[i];
            if (i < 3) gov++;
            else campus++;
        }
        uint256 id = _propose(proposer, address(anchor), _rotateCall());
        for (uint256 i; i < 5; i++) {
            if (mask & (1 << i) != 0 && members[i] != proposer) _approve(members[i], id);
        }
        vm.warp(block.timestamp + DELAY);

        bool expected = gov >= 2 && campus >= 1;
        if (expected) {
            council.execute(id);
            assertEq(anchor.programIssuer(PROG), replacement);
        } else {
            vm.expectRevert(GovernanceCouncil.NotReady.selector);
            council.execute(id);
        }
    }
}

/// The configuration ELISE deploys with: one government superadmin (Kemdikti) holds the council alone
/// (requiredGov = 1, requiredCampus = 0). It decides alone, but every change is a public proposal with a reason hash
/// that only takes effect after the timelock.
contract SuperadminCouncilTest is Test {
    GovernanceCouncil council;
    AcademicAnchor anchor;

    address superadmin = address(0x5A);
    address campusKey = address(0xCA);
    address replacement = address(0xCC);
    bytes32 constant PROG = keccak256("KSB/S1-SISTEM-INFORMASI");
    bytes32 constant REASON = keccak256("Kunci KSB dilaporkan bocor (tiket 2026-031)");
    uint64 constant DELAY = 7 days;

    function setUp() public {
        address[] memory gov = new address[](1);
        gov[0] = superadmin;
        council = new GovernanceCouncil(gov, new address[](0), 1, 0, DELAY, DELAY);
        anchor = new AcademicAnchor(address(this));
        anchor.registerProgram(PROG, campusKey);
        anchor.grantRole(anchor.DEFAULT_ADMIN_ROLE(), address(council));
        anchor.renounceRole(anchor.DEFAULT_ADMIN_ROLE(), address(this));
    }

    function _rotate() internal returns (uint256 id) {
        vm.prank(superadmin);
        id = council.propose(address(anchor), abi.encodeCall(AcademicAnchor.rotateIssuer, (PROG, replacement)), REASON);
    }

    function test_configuration() public view {
        assertEq(council.governmentMembers(), 1);
        assertEq(council.campusMembers(), 0);
        assertEq(council.requiredGov(), 1);
        assertEq(council.requiredCampus(), 0);
        assertEq(uint8(council.groupOf(superadmin)), uint8(GovernanceCouncil.Group.Government));
    }

    function test_proposalIsPublicAndTimelocked() public {
        vm.expectEmit(true, true, true, true);
        emit GovernanceCouncil.Proposed(
            0, superadmin, address(anchor), abi.encodeCall(AcademicAnchor.rotateIssuer, (PROG, replacement)), REASON
        );
        vm.expectEmit(true, false, false, true);
        emit GovernanceCouncil.Queued(0, uint64(block.timestamp) + DELAY);
        uint256 id = _rotate();
        assertEq(uint8(council.state(id)), uint8(GovernanceCouncil.State.Queued), "the proposer's approval meets the threshold");
        assertEq(council.proposal(id).descriptionHash, REASON);

        vm.warp(block.timestamp + DELAY - 1);
        vm.expectRevert(GovernanceCouncil.NotReady.selector);
        council.execute(id);
        assertEq(anchor.programIssuer(PROG), campusKey, "nothing changes before the timelock ends");

        vm.warp(block.timestamp + 1);
        council.execute(id);
        assertEq(anchor.programIssuer(PROG), replacement);
        assertEq(uint8(council.state(id)), uint8(GovernanceCouncil.State.Executed));
    }

    function test_superadminCannotBypassTheCouncil() public {
        bytes32 admin = anchor.DEFAULT_ADMIN_ROLE();
        vm.startPrank(superadmin);
        vm.expectRevert();
        anchor.rotateIssuer(PROG, superadmin);
        vm.expectRevert();
        anchor.grantRole(admin, superadmin);
        vm.expectRevert(GovernanceCouncil.OnlyCouncil.selector);
        council.setDelay(0);
        vm.stopPrank();
    }

    function test_othersCannotProposeOrApprove() public {
        vm.prank(campusKey);
        vm.expectRevert(GovernanceCouncil.NotMember.selector);
        council.propose(address(anchor), abi.encodeCall(AcademicAnchor.unpause, ()), REASON);
        uint256 id = _rotate();
        vm.prank(campusKey);
        vm.expectRevert(GovernanceCouncil.NotMember.selector);
        council.approve(id);
        vm.prank(campusKey);
        vm.expectRevert(GovernanceCouncil.NotProposer.selector);
        council.cancel(id);
    }

    function test_holdAndReapproveRestartsTheTimelock() public {
        uint256 id = _rotate();
        vm.warp(block.timestamp + DELAY - 10);
        vm.prank(superadmin);
        council.revokeApproval(id);
        assertEq(uint8(council.state(id)), uint8(GovernanceCouncil.State.Pending));
        vm.warp(block.timestamp + 10);
        vm.expectRevert(GovernanceCouncil.NotReady.selector);
        council.execute(id);

        vm.prank(superadmin);
        council.approve(id);
        assertEq(council.proposal(id).eta, uint64(block.timestamp) + DELAY, "a fresh, full timelock");
        assertEq(uint8(council.state(id)), uint8(GovernanceCouncil.State.Queued));
    }

    function test_cancelledProposalNeverExecutes() public {
        uint256 id = _rotate();
        vm.prank(superadmin);
        council.cancel(id);
        vm.warp(block.timestamp + DELAY);
        vm.expectRevert(GovernanceCouncil.NotReady.selector);
        council.execute(id);
        assertEq(anchor.programIssuer(PROG), campusKey);
    }

    function test_campusThresholdNeedsCampusMembers() public {
        address[] memory gov = new address[](1);
        gov[0] = superadmin;
        vm.expectRevert(GovernanceCouncil.BadThresholds.selector);
        new GovernanceCouncil(gov, new address[](0), 1, 1, DELAY, DELAY);
        vm.expectRevert(GovernanceCouncil.BadThresholds.selector);
        new GovernanceCouncil(gov, new address[](0), 0, 0, DELAY, DELAY);
    }

    /// The superadmin can hand governance to a multi-party council later, again only through a public proposal.
    function test_canGrowIntoAMultiPartyCouncil() public {
        address campusRep = address(0xB1);
        vm.startPrank(superadmin);
        uint256 add = council.propose(
            address(council), abi.encodeCall(GovernanceCouncil.addMember, (campusRep, GovernanceCouncil.Group.Campus)), REASON
        );
        uint256 thresholds = council.propose(address(council), abi.encodeCall(GovernanceCouncil.setThresholds, (1, 1)), REASON);
        vm.stopPrank();
        vm.warp(block.timestamp + DELAY);
        council.execute(add);
        council.execute(thresholds);

        uint256 id = _rotate();
        assertEq(uint8(council.state(id)), uint8(GovernanceCouncil.State.Pending), "now the campus must agree too");
        vm.prank(campusRep);
        council.approve(id);
        assertEq(uint8(council.state(id)), uint8(GovernanceCouncil.State.Queued));
    }
}
