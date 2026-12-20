// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test} from "forge-std/Test.sol";
import {AcademicAnchor} from "../src/AcademicAnchor.sol";
import {FeeTypes} from "../src/FeeTypes.sol";
import {PaymentLedger} from "../src/PaymentLedger.sol";

contract PaymentLedgerTest is Test {
    AcademicAnchor anchor;
    PaymentLedger ledger;
    address campus = address(0xCA);
    address otherCampus = address(0xCB);
    address bank = address(0xBA);
    address guardian = address(0x6A);
    uint256 studentKey = 0x57D;
    address student;
    bytes32 constant PROG = keccak256("UNIV-A/IF");
    bytes32 constant OTHER = keccak256("UNIV-B/SI");
    bytes32 constant R1 = keccak256("receipt-1");
    bytes32 constant R2 = keccak256("receipt-2");
    bytes32 constant REFUND_RECEIPT = keccak256("refund-receipt-1");
    bytes32 constant SALT = keccak256("refund-salt");
    bytes32 constant CONFIRM_REFUND =
        keccak256("ConfirmRefund(bytes32 programId,bytes32 receipt,bytes32 refundReceipt,bytes32 receivedHash)");
    uint8 UKT;
    uint8 SPI;

    function setUp() public {
        student = vm.addr(studentKey);
        anchor = new AcademicAnchor(address(this));
        anchor.registerProgram(PROG, campus);
        anchor.registerProgram(OTHER, otherCampus);
        anchor.grantRole(anchor.GUARDIAN(), guardian);
        ledger = new PaymentLedger(address(this), anchor);
        ledger.grantRole(ledger.BANK(), bank);
        UKT = ledger.UKT();
        SPI = ledger.SPI_IPI();
    }

    function _settle(bytes32 receipt) internal {
        vm.prank(bank);
        ledger.settle(PROG, receipt, UKT);
    }

    function _commitment(uint256 amount) internal pure returns (bytes32) {
        return keccak256(abi.encode(amount, SALT));
    }

    function _recordRefund(uint256 amount) internal {
        vm.prank(bank);
        ledger.recordRefund(PROG, R1, REFUND_RECEIPT, student, _commitment(amount));
    }

    function _sign(uint256 key, bytes32 prog, bytes32 receipt, bytes32 refundReceipt, bytes32 received)
        internal
        view
        returns (uint8 v, bytes32 r, bytes32 s)
    {
        bytes32 structHash = keccak256(abi.encode(CONFIRM_REFUND, prog, receipt, refundReceipt, received));
        return vm.sign(key, keccak256(abi.encodePacked("\x19\x01", ledger.domainSeparator(), structHash)));
    }

    // ---- two writers ----

    function test_bothSidesRecordSameReceipt() public {
        vm.expectEmit(true, true, false, true);
        emit PaymentLedger.BankSettled(PROG, R1, UKT);
        _settle(R1);
        vm.warp(block.timestamp + 60);
        vm.expectEmit(true, true, false, true);
        emit PaymentLedger.CampusBooked(PROG, R1, UKT);
        vm.prank(campus);
        ledger.book(PROG, R1, UKT);

        (bytes32[] memory ids, PaymentLedger.Entry[] memory rows) = ledger.ledger(PROG);
        assertEq(ids.length, 1);
        assertEq(ids[0], R1);
        assertEq(rows[0].programId, PROG);
        assertEq(rows[0].feeType, UKT);
        assertGt(rows[0].bankAt, 0);
        assertEq(rows[0].campusAt, rows[0].bankAt + 60);
    }

    function test_unbookedSettlementStaysVisible() public {
        _settle(R1);
        // the contract has no delete or edit path, so the campus cannot hide it
        (bytes32[] memory ids, PaymentLedger.Entry[] memory rows) = ledger.ledger(PROG);
        assertEq(ids.length, 1);
        assertGt(rows[0].bankAt, 0);
        assertEq(rows[0].campusAt, 0);
    }

    function test_onlyBankSettles() public {
        vm.prank(campus);
        vm.expectRevert();
        ledger.settle(PROG, R1, UKT);
    }

    function test_onlyOwnCampusBooks() public {
        vm.prank(otherCampus);
        vm.expectRevert(PaymentLedger.NotProgramIssuer.selector);
        ledger.book(PROG, R1, UKT);
    }

    function test_noDoubleRecord() public {
        vm.startPrank(bank);
        ledger.settle(PROG, R1, UKT);
        vm.expectRevert(PaymentLedger.AlreadyRecorded.selector);
        ledger.settle(PROG, R1, UKT);
        vm.stopPrank();
        vm.startPrank(campus);
        ledger.book(PROG, R1, UKT);
        vm.expectRevert(PaymentLedger.AlreadyRecorded.selector);
        ledger.book(PROG, R1, UKT);
    }

    /// Entries are keyed by (program, receipt): a squat lands only in the squatter's own ledger and the
    /// rightful program's entry stays intact.
    function test_campusCannotSquatAnotherProgramsReceipt() public {
        vm.prank(otherCampus);
        ledger.book(OTHER, R1, UKT); // front-runs the bank with a receipt meant for PROG

        _settle(R1);

        PaymentLedger.Entry memory real = ledger.entry(PROG, R1);
        assertGt(real.bankAt, 0);
        assertEq(real.campusAt, 0, "still shows as not booked by the rightful campus");
        assertEq(ledger.entry(OTHER, R1).bankAt, 0, "squat has no bank record behind it");
        assertEq(ledger.ledgerLength(PROG), 1);
        assertEq(ledger.ledgerLength(OTHER), 1);
    }

    function test_settleForUnknownProgramRejected() public {
        vm.prank(bank);
        vm.expectRevert(PaymentLedger.UnknownProgram.selector);
        ledger.settle(keccak256("NOPE"), R1, UKT);
    }

    function test_rotatedOutKeyCannotBook() public {
        anchor.rotateIssuer(PROG, address(0xCC));
        vm.prank(campus);
        vm.expectRevert(PaymentLedger.NotProgramIssuer.selector);
        ledger.book(PROG, R1, UKT);
        vm.prank(address(0xCC));
        ledger.book(PROG, R1, UKT);
    }

    function test_pausedAnchorStopsBothWriters() public {
        vm.prank(guardian);
        anchor.pause();
        vm.prank(bank);
        vm.expectRevert(PaymentLedger.AnchorPaused.selector);
        ledger.settle(PROG, R1, UKT);
        vm.prank(campus);
        vm.expectRevert(PaymentLedger.AnchorPaused.selector);
        ledger.book(PROG, R1, UKT);
    }

    function test_emptyReceiptRejected() public {
        vm.prank(bank);
        vm.expectRevert(PaymentLedger.EmptyReceipt.selector);
        ledger.settle(PROG, bytes32(0), UKT);
    }

    function test_campusOnlyBookingIsRecorded() public {
        vm.prank(campus);
        ledger.book(PROG, R2, SPI);
        (, PaymentLedger.Entry[] memory rows) = ledger.ledger(PROG);
        assertEq(rows[0].bankAt, 0);
        assertGt(rows[0].campusAt, 0);
        assertEq(rows[0].feeType, SPI);
    }

    function test_pagination() public {
        vm.startPrank(bank);
        for (uint256 i; i < 5; i++) {
            ledger.settle(PROG, keccak256(abi.encode(i)), UKT);
        }
        vm.stopPrank();

        (bytes32[] memory ids,) = ledger.ledgerPage(PROG, 1, 2);
        assertEq(ids.length, 2);
        assertEq(ids[0], keccak256(abi.encode(uint256(1))));
        assertEq(ids[1], keccak256(abi.encode(uint256(2))));

        (ids,) = ledger.ledgerPage(PROG, 4, 10);
        assertEq(ids.length, 1);
        (ids,) = ledger.ledgerPage(PROG, 9, 10);
        assertEq(ids.length, 0);
    }

    // ---- fee type ----

    function test_feeTypeCodes() public view {
        assertEq(ledger.UKT(), 1);
        assertEq(ledger.SPI_IPI(), 2);
        assertEq(ledger.WISUDA(), 3);
        assertEq(ledger.KKN(), 4);
        assertEq(ledger.DENDA(), 5);
        assertEq(ledger.LAINNYA(), 6);
    }

    function test_campusCannotBookASettledSpiAsUkt() public {
        vm.prank(bank);
        ledger.settle(PROG, R1, SPI);
        vm.prank(campus);
        vm.expectRevert(PaymentLedger.FeeTypeMismatch.selector);
        ledger.book(PROG, R1, UKT);
        vm.prank(campus);
        ledger.book(PROG, R1, SPI);
        assertEq(ledger.entry(PROG, R1).feeType, SPI);
    }

    function test_bankMustMatchTheCampusFeeTypeToo() public {
        uint8 wisuda = ledger.WISUDA();
        vm.prank(campus);
        ledger.book(PROG, R1, wisuda);
        vm.prank(bank);
        vm.expectRevert(PaymentLedger.FeeTypeMismatch.selector);
        ledger.settle(PROG, R1, UKT);
        assertEq(ledger.entry(PROG, R1).bankAt, 0);
    }

    function test_unknownFeeTypesRejected() public {
        vm.startPrank(bank);
        vm.expectRevert(FeeTypes.BadFeeType.selector);
        ledger.settle(PROG, R1, 0);
        vm.expectRevert(FeeTypes.BadFeeType.selector);
        ledger.settle(PROG, R1, 7);
        vm.stopPrank();
    }

    function testFuzz_feeTypeIsFixedByTheFirstWriter(uint8 first, uint8 second) public {
        first = uint8(bound(first, 1, 6));
        second = uint8(bound(second, 1, 6));
        vm.prank(bank);
        ledger.settle(PROG, R1, first);
        vm.prank(campus);
        if (first != second) vm.expectRevert(PaymentLedger.FeeTypeMismatch.selector);
        ledger.book(PROG, R1, second);
        assertEq(ledger.entry(PROG, R1).feeType, first);
    }

    function testFuzz_feeTypeRange(uint8 feeType) public {
        vm.prank(bank);
        if (feeType == 0 || feeType > 6) vm.expectRevert(FeeTypes.BadFeeType.selector);
        ledger.settle(PROG, R1, feeType);
    }

    // ---- refunds ----

    function test_refundConfirmedWhenTheFullAmountArrives() public {
        _settle(R1);
        vm.expectEmit(true, true, true, true);
        emit PaymentLedger.RefundRecorded(PROG, R1, REFUND_RECEIPT, student, _commitment(2_400_000));
        _recordRefund(2_400_000);
        assertEq(uint8(ledger.refund(PROG, R1).state), uint8(PaymentLedger.RefundState.REFUND_RECORDED));

        (uint8 v, bytes32 r, bytes32 s) = _sign(studentKey, PROG, R1, REFUND_RECEIPT, _commitment(2_400_000));
        vm.expectEmit(true, true, false, true);
        emit PaymentLedger.RefundConfirmed(PROG, R1, true);
        vm.prank(address(0x5E7)); // any relayer
        ledger.confirmRefund(PROG, R1, _commitment(2_400_000), v, r, s);

        PaymentLedger.Refund memory f = ledger.refund(PROG, R1);
        assertEq(uint8(f.state), uint8(PaymentLedger.RefundState.REFUND_CONFIRMED));
        assertEq(f.recipient, student);
        assertEq(f.refundReceipt, REFUND_RECEIPT);
        assertEq(f.receivedHash, f.amountHash);
        assertGt(f.recordedAt, 0);
        assertGe(f.confirmedAt, f.recordedAt);
        assertEq(ledger.refundFor(keccak256(abi.encode(PROG, REFUND_RECEIPT))), R1);
    }

    function test_shortRefundShowsUpAsDisputed() public {
        _settle(R1);
        _recordRefund(2_400_000);
        bytes32 received = _commitment(1_900_000);
        (uint8 v, bytes32 r, bytes32 s) = _sign(studentKey, PROG, R1, REFUND_RECEIPT, received);
        vm.expectEmit(true, true, false, true);
        emit PaymentLedger.RefundConfirmed(PROG, R1, false);
        ledger.confirmRefund(PROG, R1, received, v, r, s);
        PaymentLedger.Refund memory f = ledger.refund(PROG, R1);
        assertEq(uint8(f.state), uint8(PaymentLedger.RefundState.REFUND_DISPUTED));
        assertEq(f.receivedHash, received);
    }

    function test_refundNeedsAReceiptTheBankSettled() public {
        vm.prank(bank);
        vm.expectRevert(PaymentLedger.ReceiptNotSettled.selector);
        ledger.recordRefund(PROG, R1, REFUND_RECEIPT, student, _commitment(1));

        vm.prank(campus); // a campus-only booking isn't a settled payment
        ledger.book(PROG, R1, UKT);
        vm.prank(bank);
        vm.expectRevert(PaymentLedger.ReceiptNotSettled.selector);
        ledger.recordRefund(PROG, R1, REFUND_RECEIPT, student, _commitment(1));

        _settle(R2); // settled under PROG, not OTHER
        vm.prank(bank);
        vm.expectRevert(PaymentLedger.ReceiptNotSettled.selector);
        ledger.recordRefund(OTHER, R2, REFUND_RECEIPT, student, _commitment(1));
    }

    function test_onlyBankRecordsRefunds() public {
        _settle(R1);
        vm.prank(campus);
        vm.expectRevert();
        ledger.recordRefund(PROG, R1, REFUND_RECEIPT, student, _commitment(1));
    }

    function test_oneRefundPerReceiptAndRefundReceiptsAreSingleUse() public {
        _settle(R1);
        _settle(R2);
        _recordRefund(2_400_000);
        vm.startPrank(bank);
        vm.expectRevert(PaymentLedger.RefundExists.selector);
        ledger.recordRefund(PROG, R1, keccak256("another refund"), student, _commitment(1));
        vm.expectRevert(PaymentLedger.RefundReceiptUsed.selector);
        ledger.recordRefund(PROG, R2, REFUND_RECEIPT, student, _commitment(1));
        ledger.recordRefund(PROG, R2, keccak256("refund-receipt-2"), student, _commitment(1));
        vm.stopPrank();
    }

    function test_refundZeroValuesRejected() public {
        _settle(R1);
        vm.startPrank(bank);
        vm.expectRevert(PaymentLedger.ZeroValue.selector);
        ledger.recordRefund(PROG, R1, bytes32(0), student, _commitment(1));
        vm.expectRevert(PaymentLedger.ZeroValue.selector);
        ledger.recordRefund(PROG, R1, REFUND_RECEIPT, address(0), _commitment(1));
        vm.expectRevert(PaymentLedger.ZeroValue.selector);
        ledger.recordRefund(PROG, R1, REFUND_RECEIPT, student, bytes32(0));
        vm.stopPrank();
    }

    function test_confirmationRules() public {
        bytes32 amount = _commitment(2_400_000);
        (uint8 v, bytes32 r, bytes32 s) = _sign(studentKey, PROG, R1, REFUND_RECEIPT, amount);
        vm.expectRevert(PaymentLedger.NoOpenRefund.selector); // nothing recorded yet
        ledger.confirmRefund(PROG, R1, amount, v, r, s);

        _settle(R1);
        _recordRefund(2_400_000);
        (uint8 v2, bytes32 r2, bytes32 s2) = _sign(0xBAD, PROG, R1, REFUND_RECEIPT, amount);
        vm.expectRevert(PaymentLedger.BadSignature.selector); // someone else signing for the recipient
        ledger.confirmRefund(PROG, R1, amount, v2, r2, s2);

        vm.expectRevert(PaymentLedger.BadSignature.selector); // signature for another amount
        ledger.confirmRefund(PROG, R1, _commitment(1), v, r, s);

        (uint8 v3, bytes32 r3, bytes32 s3) = _sign(studentKey, PROG, R1, keccak256("other refund receipt"), amount);
        vm.expectRevert(PaymentLedger.BadSignature.selector); // signed for a different refund
        ledger.confirmRefund(PROG, R1, amount, v3, r3, s3);

        vm.expectRevert(PaymentLedger.BadSignature.selector); // malformed signature
        ledger.confirmRefund(PROG, R1, amount, 0, r, s);

        ledger.confirmRefund(PROG, R1, amount, v, r, s);
        vm.expectRevert(PaymentLedger.NoOpenRefund.selector); // no second confirmation / replay
        ledger.confirmRefund(PROG, R1, amount, v, r, s);
    }

    function test_refundSignatureBoundToChainAndContract() public {
        _settle(R1);
        _recordRefund(2_400_000);
        bytes32 amount = _commitment(2_400_000);
        (uint8 v, bytes32 r, bytes32 s) = _sign(studentKey, PROG, R1, REFUND_RECEIPT, amount);

        PaymentLedger twin = new PaymentLedger(address(this), anchor);
        twin.grantRole(twin.BANK(), bank);
        vm.startPrank(bank);
        twin.settle(PROG, R1, UKT);
        twin.recordRefund(PROG, R1, REFUND_RECEIPT, student, amount);
        vm.stopPrank();
        vm.expectRevert(PaymentLedger.BadSignature.selector);
        twin.confirmRefund(PROG, R1, amount, v, r, s);

        uint256 home = block.chainid;
        vm.chainId(84532);
        vm.expectRevert(PaymentLedger.BadSignature.selector);
        ledger.confirmRefund(PROG, R1, amount, v, r, s);
        vm.chainId(home);
        ledger.confirmRefund(PROG, R1, amount, v, r, s);
    }

    function test_pausedAnchorStopsRefunds() public {
        _settle(R1);
        bytes32 amount = _commitment(2_400_000);
        (uint8 v, bytes32 r, bytes32 s) = _sign(studentKey, PROG, R1, REFUND_RECEIPT, amount);
        vm.prank(guardian);
        anchor.pause();
        vm.prank(bank);
        vm.expectRevert(PaymentLedger.AnchorPaused.selector);
        ledger.recordRefund(PROG, R1, REFUND_RECEIPT, student, amount);

        anchor.unpause();
        _recordRefund(2_400_000);
        anchor.pauseUntil(uint64(block.timestamp + 1 days));
        vm.expectRevert(PaymentLedger.AnchorPaused.selector);
        ledger.confirmRefund(PROG, R1, amount, v, r, s);
    }

    function testFuzz_refundStateFollowsTheCommitment(uint256 refunded, uint256 received) public {
        _settle(R1);
        _recordRefund(refunded);
        (uint8 v, bytes32 r, bytes32 s) = _sign(studentKey, PROG, R1, REFUND_RECEIPT, _commitment(received));
        ledger.confirmRefund(PROG, R1, _commitment(received), v, r, s);
        PaymentLedger.RefundState want =
            refunded == received ? PaymentLedger.RefundState.REFUND_CONFIRMED : PaymentLedger.RefundState.REFUND_DISPUTED;
        assertEq(uint8(ledger.refund(PROG, R1).state), uint8(want));
    }
}
