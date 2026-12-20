// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test} from "forge-std/Test.sol";
import {AcademicAnchor} from "../src/AcademicAnchor.sol";
import {FeeSchedule} from "../src/FeeSchedule.sol";
import {FeeTypes} from "../src/FeeTypes.sol";

contract FeeScheduleTest is Test {
    AcademicAnchor anchor;
    FeeSchedule fees;
    address campus = address(0xCA);
    address otherCampus = address(0xCB);
    address guardian = address(0x6A);
    bytes32 constant PROG = keccak256("KSA/S1-INFORMATIKA");
    bytes32 constant OTHER = keccak256("KSB/S1-SISTEM-INFORMASI");
    uint16 constant YEAR = 2025;
    uint8 constant UKT = 1;
    uint8 constant SPI = 2;
    uint8 constant GOL3 = 3;
    bytes32 constant WHY = keccak256("SK Rektor 12/2025: penyesuaian UKT golongan 3");
    uint64 constant AUG = 1754006400; // 2025-08-01

    function setUp() public {
        vm.warp(AUG - 30 days);
        anchor = new AcademicAnchor(address(this));
        anchor.registerProgram(PROG, campus);
        anchor.registerProgram(OTHER, otherCampus);
        anchor.grantRole(anchor.GUARDIAN(), guardian);
        fees = new FeeSchedule(anchor);
    }

    function _publish(uint256 amount, uint64 effectiveFrom, bytes32 reason) internal {
        vm.prank(campus);
        fees.publish(PROG, YEAR, UKT, GOL3, amount, effectiveFrom, reason);
    }

    function test_firstPublicationNeedsNoReason() public {
        vm.expectEmit(true, true, true, true);
        emit FeeSchedule.TariffPublished(PROG, YEAR, UKT, GOL3, 4_800_000, AUG, 0, 0);
        _publish(4_800_000, AUG, 0);

        FeeSchedule.Version[] memory h = fees.history(PROG, YEAR, UKT, GOL3);
        assertEq(h.length, 1);
        assertEq(h[0].amount, 4_800_000);
        assertEq(h[0].effectiveFrom, AUG);
        assertEq(h[0].publishedAt, block.timestamp);
        assertEq(h[0].publisher, campus);
        assertEq(h[0].reasonHash, bytes32(0));
        assertEq(fees.versionCount(PROG, YEAR, UKT, GOL3), 1);
    }

    function test_changesAppendVersionsAndNeedAReason() public {
        _publish(4_800_000, AUG, 0);
        vm.prank(campus);
        vm.expectRevert(FeeSchedule.ReasonRequired.selector);
        fees.publish(PROG, YEAR, UKT, GOL3, 5_200_000, AUG + 30 days, 0);

        _publish(5_200_000, AUG + 30 days, WHY);
        FeeSchedule.Version[] memory h = fees.history(PROG, YEAR, UKT, GOL3);
        assertEq(h.length, 2);
        assertEq(h[0].amount, 4_800_000, "the first version is never overwritten");
        assertEq(h[1].amount, 5_200_000);
        assertEq(h[1].reasonHash, WHY);
    }

    function test_identicalRepublicationRejected() public {
        _publish(4_800_000, AUG, 0);
        vm.prank(campus);
        vm.expectRevert(FeeSchedule.NoChange.selector);
        fees.publish(PROG, YEAR, UKT, GOL3, 4_800_000, AUG, WHY);
        // same amount, later date (e.g. postponed) is a real change
        _publish(4_800_000, AUG + 7 days, WHY);
        // same date, corrected amount too
        _publish(4_700_000, AUG + 7 days, WHY);
        assertEq(fees.versionCount(PROG, YEAR, UKT, GOL3), 3);
    }

    function test_effectiveFromNeverMovesBackwards() public {
        _publish(4_800_000, AUG, 0);
        vm.prank(campus);
        vm.expectRevert(FeeSchedule.BadEffectiveFrom.selector);
        fees.publish(PROG, YEAR, UKT, GOL3, 4_000_000, AUG - 1, WHY);
        vm.prank(campus);
        vm.expectRevert(FeeSchedule.BadEffectiveFrom.selector);
        fees.publish(PROG, YEAR, SPI, 0, 10_000_000, 0, 0);
    }

    function test_currentLatestAndEffectiveAt() public {
        (, bool found) = fees.current(PROG, YEAR, UKT, GOL3);
        assertFalse(found);
        (, found) = fees.latest(PROG, YEAR, UKT, GOL3);
        assertFalse(found);

        _publish(4_800_000, AUG, 0);
        (, found) = fees.current(PROG, YEAR, UKT, GOL3);
        assertFalse(found, "published but not yet in force");
        (FeeSchedule.Version memory v, bool ok) = fees.latest(PROG, YEAR, UKT, GOL3);
        assertTrue(ok);
        assertEq(v.amount, 4_800_000);

        _publish(5_200_000, AUG + 60 days, WHY); // scheduled increase
        vm.warp(AUG + 1 days);
        (v, ok) = fees.current(PROG, YEAR, UKT, GOL3);
        assertTrue(ok);
        assertEq(v.amount, 4_800_000, "the increase isn't in force yet");
        (v,) = fees.latest(PROG, YEAR, UKT, GOL3);
        assertEq(v.amount, 5_200_000);

        vm.warp(AUG + 60 days);
        (v,) = fees.current(PROG, YEAR, UKT, GOL3);
        assertEq(v.amount, 5_200_000);

        (v, ok) = fees.effectiveAt(PROG, YEAR, UKT, GOL3, AUG + 59 days);
        assertTrue(ok);
        assertEq(v.amount, 4_800_000, "what a payment made back then should be compared with");
        (, ok) = fees.effectiveAt(PROG, YEAR, UKT, GOL3, AUG - 1);
        assertFalse(ok);
    }

    function test_sameEffectiveDateLaterVersionWins() public {
        _publish(4_800_000, AUG, 0);
        _publish(4_750_000, AUG, keccak256("salah ketik"));
        vm.warp(AUG);
        (FeeSchedule.Version memory v,) = fees.current(PROG, YEAR, UKT, GOL3);
        assertEq(v.amount, 4_750_000);
    }

    function test_keysAreIndependentAndListed() public {
        _publish(4_800_000, AUG, 0);
        vm.startPrank(campus);
        fees.publish(PROG, YEAR, UKT, 4, 6_000_000, AUG, 0); // another golongan: its own first version
        fees.publish(PROG, YEAR, SPI, 0, 15_000_000, AUG, 0); // untiered fee
        fees.publish(PROG, YEAR + 1, UKT, GOL3, 5_000_000, AUG + 365 days, 0); // next academic year
        fees.publish(PROG, YEAR, UKT, GOL3, 4_900_000, AUG + 1, WHY); // a revision isn't a new key
        vm.stopPrank();

        FeeSchedule.TariffKey[] memory keys = fees.tariffs(PROG);
        assertEq(keys.length, 4);
        assertEq(keys[0].academicYear, YEAR);
        assertEq(keys[0].golongan, GOL3);
        assertEq(keys[1].golongan, 4);
        assertEq(keys[2].feeType, SPI);
        assertEq(keys[2].golongan, 0);
        assertEq(keys[3].academicYear, YEAR + 1);
        assertEq(fees.tariffs(OTHER).length, 0);
    }

    function test_onlyTheProgramsCurrentCampusKeyPublishes() public {
        vm.prank(otherCampus);
        vm.expectRevert(FeeSchedule.NotProgramIssuer.selector);
        fees.publish(PROG, YEAR, UKT, GOL3, 1, AUG, 0);
        vm.prank(address(0xBAD));
        vm.expectRevert(FeeSchedule.NotProgramIssuer.selector);
        fees.publish(keccak256("NOPE"), YEAR, UKT, GOL3, 1, AUG, 0);

        vm.prank(otherCampus); // its own program is fine
        fees.publish(OTHER, YEAR, UKT, GOL3, 3_000_000, AUG, 0);
        (FeeSchedule.Version memory v,) = fees.latest(OTHER, YEAR, UKT, GOL3);
        assertEq(v.publisher, otherCampus);
    }

    function test_rotatedOutKeyCannotPublish() public {
        _publish(4_800_000, AUG, 0);
        address newKey = address(0xCC);
        anchor.rotateIssuer(PROG, newKey);
        vm.prank(campus);
        vm.expectRevert(FeeSchedule.NotProgramIssuer.selector);
        fees.publish(PROG, YEAR, UKT, GOL3, 9_900_000, AUG + 1, WHY);

        vm.prank(newKey);
        fees.publish(PROG, YEAR, UKT, GOL3, 4_900_000, AUG + 1, WHY);
        FeeSchedule.Version[] memory h = fees.history(PROG, YEAR, UKT, GOL3);
        assertEq(h[0].publisher, campus, "history keeps who published under the old key");
        assertEq(h[1].publisher, newKey);

        anchor.rotateIssuer(PROG, address(0)); // suspended program: nobody publishes
        vm.prank(newKey);
        vm.expectRevert(FeeSchedule.NotProgramIssuer.selector);
        fees.publish(PROG, YEAR, UKT, GOL3, 1, AUG + 2, WHY);
    }

    function test_pausedAnchorStopsPublishing() public {
        vm.prank(guardian);
        anchor.pause();
        vm.prank(campus);
        vm.expectRevert(FeeSchedule.AnchorPaused.selector);
        fees.publish(PROG, YEAR, UKT, GOL3, 4_800_000, AUG, 0);
        anchor.unpause();
        _publish(4_800_000, AUG, 0);
    }

    function test_badInputsRejected() public {
        vm.startPrank(campus);
        vm.expectRevert(FeeTypes.BadFeeType.selector);
        fees.publish(PROG, YEAR, 0, GOL3, 1, AUG, 0);
        vm.expectRevert(FeeTypes.BadFeeType.selector);
        fees.publish(PROG, YEAR, 7, GOL3, 1, AUG, 0);
        vm.expectRevert(FeeSchedule.BadAcademicYear.selector);
        fees.publish(PROG, 0, UKT, GOL3, 1, AUG, 0);
        vm.stopPrank();
    }

    function test_freeTariffIsAllowed() public {
        vm.prank(campus);
        fees.publish(PROG, YEAR, UKT, 1, 0, AUG, 0); // e.g. a waived golongan
        (FeeSchedule.Version memory v, bool ok) = fees.latest(PROG, YEAR, UKT, 1);
        assertTrue(ok);
        assertEq(v.amount, 0);
    }

    function testFuzz_effectiveAtPicksTheLastVersionInForce(uint64 gap1, uint64 gap2, uint64 probe) public {
        gap1 = uint64(bound(gap1, 0, 365 days));
        gap2 = uint64(bound(gap2, 0, 365 days));
        uint64 e1 = AUG;
        uint64 e2 = e1 + gap1;
        uint64 e3 = e2 + gap2;
        probe = uint64(bound(probe, AUG - 1, e3 + 1));
        _publish(100, e1, 0);
        _publish(200, e2, WHY);
        _publish(300, e3, WHY);

        (FeeSchedule.Version memory v, bool ok) = fees.effectiveAt(PROG, YEAR, UKT, GOL3, probe);
        if (probe < e1) {
            assertFalse(ok);
        } else {
            assertTrue(ok);
            uint256 want = probe >= e3 ? 300 : probe >= e2 ? 200 : 100;
            assertEq(v.amount, want);
        }
    }

    function testFuzz_onlyForwardVersionsAccepted(uint64 first, uint64 second, uint256 amount) public {
        first = uint64(bound(first, 1, type(uint64).max));
        second = uint64(bound(second, 1, type(uint64).max));
        amount = bound(amount, 1, type(uint128).max);
        _publish(amount, first, 0);
        vm.prank(campus);
        if (second < first) vm.expectRevert(FeeSchedule.BadEffectiveFrom.selector);
        fees.publish(PROG, YEAR, UKT, GOL3, amount - 1, second, WHY);
    }
}
