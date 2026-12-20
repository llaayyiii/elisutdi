// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {AcademicAnchor} from "../src/AcademicAnchor.sol";
import {EducationFund} from "../src/EducationFund.sol";
import {PaymentLedger} from "../src/PaymentLedger.sol";
import {AnchorTest} from "./utils/AnchorTest.sol";

contract EducationFundTest is AnchorTest {
    AcademicAnchor anchor;
    EducationFund fund;
    PaymentLedger ledger;
    address campus = address(0xCA);
    address pddikti = address(0xDD);
    address guardian = address(0x6A);
    address puslapdik = address(0xF1); // funder: KIP Kuliah
    address pemda = address(0xF2); // another funder: regional scholarship
    address bank = address(0xBA);
    uint256 studentKey = 0x57D;
    address student;
    bytes32 constant PROG = keccak256("KSA/S1-INFORMATIKA");
    uint32 constant SEM = 20251;
    bytes32 constant KIP = keccak256("KIP-KULIAH-2025");
    bytes32 constant NIM = keccak256("2305110001|salt");
    bytes32 constant OTHER_NIM = keccak256("2305110002|salt");
    bytes32 constant SALT = keccak256("amount-salt");
    bytes32 constant RECEIPT = keccak256("bank-receipt-1");
    bytes32 constant ACKNOWLEDGE = keccak256("Acknowledge(bytes32 fundId,uint32 semesterId,bytes32 nimHash,bytes32 receivedHash)");

    bytes32 leafA;
    bytes32 leafB;
    bytes32 root;
    bytes32 amountHash;

    /// The student's reserved scholarship record (one per student in every semester report).
    function _course(bytes32 nimHash) internal pure returns (AcademicAnchor.Record memory) {
        return AcademicAnchor.Record(nimHash, "@DANA", 0, "TERDAFTAR", 0, 1);
    }

    function _proofA() internal view returns (bytes32[] memory p) {
        p = new bytes32[](1);
        p[0] = leafB;
    }

    function _commitment(uint256 amount) internal pure returns (bytes32) {
        return keccak256(abi.encode(amount, SALT));
    }

    function setUp() public {
        student = vm.addr(studentKey);
        anchor = new AcademicAnchor(address(this));
        anchor.registerProgram(PROG, campus);
        anchor.grantRole(anchor.AUTHORITY(), pddikti);
        anchor.grantRole(anchor.GUARDIAN(), guardian);
        leafA = anchor.leafOf(_course(NIM));
        leafB = anchor.leafOf(_course(OTHER_NIM));
        root = leafA < leafB ? keccak256(abi.encode(leafA, leafB)) : keccak256(abi.encode(leafB, leafA));
        _align(anchor, campus, pddikti, PROG, SEM, root, 2);

        ledger = new PaymentLedger(address(this), anchor);
        ledger.grantRole(ledger.BANK(), bank);
        vm.prank(bank);
        ledger.settle(PROG, RECEIPT, 1); // the KIP transfer (UKT) as the bank recorded it in the ledger

        fund = new EducationFund(address(this), anchor, ledger);
        fund.grantRole(fund.FUNDER(), puslapdik);
        fund.grantRole(fund.FUNDER(), pemda);
        fund.grantRole(fund.BANK(), bank);
        vm.prank(puslapdik);
        fund.createFund(KIP, keccak256("KIP Kuliah 2025"));
        amountHash = _commitment(4_800_000); // UKT + living allowance committed by the funder
    }

    function _authorize() internal {
        vm.prank(puslapdik);
        fund.authorize(KIP, PROG, SEM, _course(NIM), _proofA(), student, amountHash);
    }

    function _settle() internal {
        vm.prank(bank);
        fund.settle(KIP, SEM, NIM, RECEIPT);
    }

    function _sign(uint256 key, bytes32 fundId, uint32 sem, bytes32 nimHash, bytes32 received)
        internal
        view
        returns (uint8 v, bytes32 r, bytes32 s)
    {
        bytes32 digest = keccak256(
            abi.encodePacked("\x19\x01", fund.domainSeparator(), keccak256(abi.encode(ACKNOWLEDGE, fundId, sem, nimHash, received)))
        );
        return vm.sign(key, digest);
    }

    function _state() internal view returns (EducationFund.State) {
        return fund.disbursement(KIP, SEM, NIM).state;
    }

    function test_fullTrailEndsAcknowledged() public {
        vm.expectEmit(true, true, true, true);
        emit EducationFund.Authorized(KIP, SEM, NIM, PROG, student, amountHash);
        _authorize();
        assertEq(uint8(_state()), uint8(EducationFund.State.AUTHORIZED));
        _settle();
        assertEq(uint8(_state()), uint8(EducationFund.State.SETTLED));

        (uint8 v, bytes32 r, bytes32 s) = _sign(studentKey, KIP, SEM, NIM, amountHash);
        vm.expectEmit(true, true, true, true);
        emit EducationFund.Acknowledged(KIP, SEM, NIM, true);
        vm.prank(address(0x5E7)); // a relayer pays gas; the signature is the student's
        fund.acknowledge(KIP, SEM, NIM, amountHash, v, r, s);

        EducationFund.Disbursement memory d = fund.disbursement(KIP, SEM, NIM);
        assertEq(uint8(d.state), uint8(EducationFund.State.ACKNOWLEDGED));
        assertEq(d.receipt, RECEIPT);
        assertEq(d.recipient, student);
        assertGt(d.acknowledgedAt, 0);
    }

    /// The case the fund exists to catch: the student received less than was paid out.
    function test_amountCutShowsUpAsDisputed() public {
        _authorize();
        _settle();
        bytes32 received = _commitment(3_300_000); // Rp 1.5 juta went missing on the way
        (uint8 v, bytes32 r, bytes32 s) = _sign(studentKey, KIP, SEM, NIM, received);
        vm.expectEmit(true, true, true, true);
        emit EducationFund.Acknowledged(KIP, SEM, NIM, false);
        fund.acknowledge(KIP, SEM, NIM, received, v, r, s);
        assertEq(uint8(_state()), uint8(EducationFund.State.DISPUTED));
        assertEq(fund.disbursement(KIP, SEM, NIM).receivedHash, received);
    }

    function test_onlyFundersCreateFundsAndOnlyTheOwnerAuthorizes() public {
        vm.prank(address(0xBAD));
        vm.expectRevert();
        fund.createFund(keccak256("FAKE"), 0);
        vm.prank(pemda);
        vm.expectRevert(EducationFund.FundExists.selector);
        fund.createFund(KIP, 0);

        vm.prank(pemda); // another funder can't spend through Puslapdik's fund
        vm.expectRevert(EducationFund.NotFundOwner.selector);
        fund.authorize(KIP, PROG, SEM, _course(NIM), _proofA(), student, amountHash);
    }

    function test_onlyStudentsInTheAgreedReportAreEligible() public {
        AcademicAnchor.Record memory ghost = _course(keccak256("fictitious|salt"));
        vm.prank(puslapdik);
        vm.expectRevert(EducationFund.NotInReport.selector);
        fund.authorize(KIP, PROG, SEM, ghost, _proofA(), student, amountHash);

        AcademicAnchor.Record memory doctored = _course(NIM);
        doctored.letterGrade = "A";
        vm.prank(puslapdik);
        vm.expectRevert(EducationFund.NotInReport.selector);
        fund.authorize(KIP, PROG, SEM, doctored, _proofA(), student, amountHash);
    }

    /// A grade leaf (or the KTM or YUDISIUM record) would put the NIM hash a diploma discloses on the fund's trail:
    /// only the scholarship record is accepted, whatever the proof.
    function test_onlyTheScholarshipRecordAuthorizes() public {
        string[3] memory others = ["IF2201", "@KTM", "YUDISIUM"];
        for (uint256 i; i < others.length; i++) {
            AcademicAnchor.Record memory r = _course(NIM);
            r.courseCode = others[i];
            vm.prank(puslapdik);
            vm.expectRevert(EducationFund.NotFundRecord.selector);
            fund.authorize(KIP, PROG, SEM, r, _proofA(), student, amountHash);
        }
    }

    function test_noAuthorizationWhileTheReportIsInDispute() public {
        _commit(anchor, campus, PROG, SEM, keccak256("revised"), 2, keccak256("revisi")); // open revision
        vm.prank(puslapdik);
        vm.expectRevert(EducationFund.NotAligned.selector);
        fund.authorize(KIP, PROG, SEM, _course(NIM), _proofA(), student, amountHash);
    }

    function test_oncePerStudentPerSemesterPerFund() public {
        _authorize();
        vm.prank(puslapdik);
        vm.expectRevert(EducationFund.AlreadyAuthorized.selector);
        fund.authorize(KIP, PROG, SEM, _course(NIM), _proofA(), student, amountHash);

        // a different fund for the same student and semester is its own trail
        bytes32 beasiswa = keccak256("BEASISWA-PEMDA");
        vm.startPrank(pemda);
        fund.createFund(beasiswa, keccak256("Beasiswa Pemda"));
        fund.authorize(beasiswa, PROG, SEM, _course(NIM), _proofA(), student, _commitment(2_000_000));
        vm.stopPrank();
        assertEq(uint8(fund.disbursement(beasiswa, SEM, NIM).state), uint8(EducationFund.State.AUTHORIZED));
    }

    function test_bankSettlesOnlyAuthorizedOnce() public {
        vm.prank(bank);
        vm.expectRevert(EducationFund.BadState.selector);
        fund.settle(KIP, SEM, NIM, RECEIPT);

        _authorize();
        vm.prank(address(0xBAD));
        vm.expectRevert();
        fund.settle(KIP, SEM, NIM, RECEIPT);
        _settle();
        vm.prank(bank);
        vm.expectRevert(EducationFund.BadState.selector);
        fund.settle(KIP, SEM, NIM, keccak256("second payout"));
    }

    function test_acknowledgementRules() public {
        _authorize();
        (uint8 v, bytes32 r, bytes32 s) = _sign(studentKey, KIP, SEM, NIM, amountHash);
        vm.expectRevert(EducationFund.BadState.selector); // not paid yet
        fund.acknowledge(KIP, SEM, NIM, amountHash, v, r, s);

        _settle();
        (uint8 v2, bytes32 r2, bytes32 s2) = _sign(0xBAD, KIP, SEM, NIM, amountHash);
        vm.expectRevert(EducationFund.BadSignature.selector); // someone else signing for the student
        fund.acknowledge(KIP, SEM, NIM, amountHash, v2, r2, s2);

        vm.expectRevert(EducationFund.BadSignature.selector); // signature for another amount
        fund.acknowledge(KIP, SEM, NIM, _commitment(1), v, r, s);

        fund.acknowledge(KIP, SEM, NIM, amountHash, v, r, s);
        vm.expectRevert(EducationFund.BadState.selector); // no second acknowledgement / replay
        fund.acknowledge(KIP, SEM, NIM, amountHash, v, r, s);
    }

    function test_signatureBoundToChainAndContract() public {
        _authorize();
        _settle();
        (uint8 v, bytes32 r, bytes32 s) = _sign(studentKey, KIP, SEM, NIM, amountHash);
        uint256 home = block.chainid;
        vm.chainId(84532);
        vm.expectRevert(EducationFund.BadSignature.selector);
        fund.acknowledge(KIP, SEM, NIM, amountHash, v, r, s);
        vm.chainId(home);
        fund.acknowledge(KIP, SEM, NIM, amountHash, v, r, s);
    }

    function test_cancelBeforePayoutOnly() public {
        _authorize();
        vm.prank(pemda);
        vm.expectRevert(EducationFund.NotFundOwner.selector);
        fund.cancel(KIP, SEM, NIM, keccak256("x"));
        vm.prank(puslapdik);
        vm.expectRevert(EducationFund.ZeroValue.selector);
        fund.cancel(KIP, SEM, NIM, bytes32(0));

        vm.prank(puslapdik);
        fund.cancel(KIP, SEM, NIM, keccak256("laporan prodi direvisi"));
        assertEq(uint8(_state()), uint8(EducationFund.State.CANCELLED));
        vm.prank(bank);
        vm.expectRevert(EducationFund.BadState.selector); // the bank can't pay a cancelled authorization
        fund.settle(KIP, SEM, NIM, RECEIPT);

        _authorize(); // can be authorized again later
        _settle();
        vm.prank(puslapdik);
        vm.expectRevert(EducationFund.BadState.selector); // once paid, it can't be cancelled
        fund.cancel(KIP, SEM, NIM, keccak256("terlambat"));
    }

    function test_pausedAnchorStopsEveryWrite() public {
        _authorize();
        vm.prank(guardian);
        anchor.pause();
        vm.prank(bank);
        vm.expectRevert(EducationFund.AnchorPaused.selector);
        fund.settle(KIP, SEM, NIM, RECEIPT);
        vm.prank(puslapdik);
        vm.expectRevert(EducationFund.AnchorPaused.selector);
        fund.cancel(KIP, SEM, NIM, keccak256("x"));
    }

    function test_zeroValuesRejected() public {
        vm.startPrank(puslapdik);
        vm.expectRevert(EducationFund.ZeroValue.selector);
        fund.authorize(KIP, PROG, SEM, _course(NIM), _proofA(), address(0), amountHash);
        vm.expectRevert(EducationFund.ZeroValue.selector);
        fund.authorize(KIP, PROG, SEM, _course(NIM), _proofA(), student, bytes32(0));
        vm.expectRevert(EducationFund.ZeroValue.selector);
        fund.createFund(bytes32(0), 0);
        vm.stopPrank();
        _authorize();
        vm.prank(bank);
        vm.expectRevert(EducationFund.ZeroValue.selector);
        fund.settle(KIP, SEM, NIM, bytes32(0));
    }

    // ---- link to PaymentLedger ----

    function test_settleMustCiteASettledLedgerReceipt() public {
        _authorize();
        vm.prank(bank);
        vm.expectRevert(EducationFund.ReceiptNotSettled.selector);
        fund.settle(KIP, SEM, NIM, keccak256("never settled in the ledger"));

        bytes32 booked = keccak256("campus-only booking");
        vm.prank(campus);
        ledger.book(PROG, booked, 1);
        vm.prank(bank);
        vm.expectRevert(EducationFund.ReceiptNotSettled.selector); // the campus booking alone isn't a payout
        fund.settle(KIP, SEM, NIM, booked);

        _settle();
        assertTrue(fund.receiptUsed(keccak256(abi.encode(PROG, RECEIPT))));
    }

    function test_receiptFromAnotherProgramIsNotEnough() public {
        bytes32 otherProg = keccak256("KSB/S1-SISTEM-INFORMASI");
        anchor.registerProgram(otherProg, address(0xCB));
        bytes32 elsewhere = keccak256("receipt-for-another-program");
        vm.prank(bank);
        ledger.settle(otherProg, elsewhere, 1);

        _authorize();
        vm.prank(bank);
        vm.expectRevert(EducationFund.ReceiptNotSettled.selector);
        fund.settle(KIP, SEM, NIM, elsewhere);
    }

    function test_oneLedgerReceiptBacksOneDisbursement() public {
        bytes32 otherLeaf = anchor.leafOf(_course(OTHER_NIM));
        assertEq(otherLeaf, leafB);
        bytes32[] memory proofB = new bytes32[](1);
        proofB[0] = leafA;

        _authorize();
        vm.prank(puslapdik);
        fund.authorize(KIP, PROG, SEM, _course(OTHER_NIM), proofB, address(0x5B), amountHash);
        _settle();

        vm.prank(bank); // the same transfer reported again as another student's payout
        vm.expectRevert(EducationFund.ReceiptUsed.selector);
        fund.settle(KIP, SEM, OTHER_NIM, RECEIPT);

        bytes32 second = keccak256("bank-receipt-2");
        vm.startPrank(bank);
        ledger.settle(PROG, second, 1);
        fund.settle(KIP, SEM, OTHER_NIM, second);
        vm.stopPrank();
        assertEq(fund.disbursement(KIP, SEM, OTHER_NIM).receipt, second);
    }

    function test_ledgerMustShareTheAnchor() public {
        AcademicAnchor otherAnchor = new AcademicAnchor(address(this));
        PaymentLedger foreign = new PaymentLedger(address(this), otherAnchor);
        vm.expectRevert(EducationFund.LedgerMismatch.selector);
        new EducationFund(address(this), anchor, foreign);
        assertEq(address(fund.ledger()), address(ledger));
    }
}
