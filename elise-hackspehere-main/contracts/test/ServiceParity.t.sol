// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test} from "forge-std/Test.sol";
import {AcademicAnchor} from "../src/AcademicAnchor.sol";
import {EducationFund} from "../src/EducationFund.sol";
import {ObjectionRegistry} from "../src/ObjectionRegistry.sol";
import {PaymentLedger} from "../src/PaymentLedger.sol";

/// TypeScript ↔ Solidity parity for what the services send: commit-reveal seals (seal.json), the student's
/// EIP-712 Acknowledge (fund-ack.json), ConfirmRefund (refund.json) and FileObjection (objection.json)
/// signatures, all produced by packages/hashing (`pnpm fixtures`).
/// The fund path runs on values computed in TypeScript only: seal → seal → reveal → SELARAS →
/// authorize from a TS Merkle proof → bank payout cited from the ledger → acknowledge with the viem signature.
contract ServiceParityTest is Test {
    string merkle;
    string seal;
    string ack;
    AcademicAnchor anchor;
    bytes32 programId;
    uint32 semesterId;
    bytes32 root;
    uint32 count;
    address campus;
    address pddikti;

    function _read(string memory name) internal view returns (string memory) {
        return vm.readFile(string.concat(vm.projectRoot(), "/test/fixtures/", name));
    }

    function setUp() public {
        merkle = _read("merkle.json");
        seal = _read("seal.json");
        ack = _read("fund-ack.json");
        programId = vm.parseJsonBytes32(seal, ".programId");
        semesterId = uint32(vm.parseJsonUint(seal, ".semesterId"));
        root = vm.parseJsonBytes32(seal, ".root");
        count = uint32(vm.parseJsonUint(seal, ".count"));
        campus = vm.parseJsonAddress(seal, ".campus");
        pddikti = vm.parseJsonAddress(seal, ".pddikti");

        vm.chainId(vm.parseJsonUint(ack, ".chainId"));
        anchor = new AcademicAnchor(address(this));
        anchor.registerProgram(programId, campus);
        anchor.grantRole(anchor.AUTHORITY(), pddikti);
    }

    function _alignWithTypeScriptSeals() internal {
        vm.prank(campus);
        anchor.commitRoot(programId, semesterId, vm.parseJsonBytes32(seal, ".campusSeal"), 0);
        vm.prank(pddikti);
        anchor.attestRoot(programId, semesterId, vm.parseJsonBytes32(seal, ".pddiktiSeal"), 0);
        vm.prank(campus);
        anchor.reveal(programId, semesterId, root, count, vm.parseJsonBytes32(seal, ".campusSalt"));
        vm.prank(pddikti);
        anchor.reveal(programId, semesterId, root, count, vm.parseJsonBytes32(seal, ".pddiktiSalt"));
    }

    function test_typescriptSealsMatchAndAlign() public {
        bytes32 campusSalt = vm.parseJsonBytes32(seal, ".campusSalt");
        assertEq(anchor.sealOf(root, count, campusSalt, campus, programId, semesterId), vm.parseJsonBytes32(seal, ".campusSeal"));
        _alignWithTypeScriptSeals();
        (AcademicAnchor.Status s,) = anchor.status(programId, semesterId);
        assertEq(uint8(s), uint8(AcademicAnchor.Status.ALIGNED));
        assertEq(anchor.alignedRoot(programId, semesterId), root);
    }

    function test_typescriptAcknowledgementClosesAFundTrail() public {
        _alignWithTypeScriptSeals();

        // EducationFund at the address the viem signature was made for
        address fundAddr = vm.parseJsonAddress(ack, ".fund");
        address funder = address(0xF1);
        address bank = address(0xBA);
        PaymentLedger ledger = new PaymentLedger(address(this), anchor);
        ledger.grantRole(ledger.BANK(), bank);
        vm.prank(bank);
        ledger.settle(programId, keccak256("bank-receipt"), 1);
        deployCodeTo("EducationFund.sol:EducationFund", abi.encode(address(this), anchor, ledger), fundAddr);
        EducationFund fund = EducationFund(fundAddr);
        fund.grantRole(fund.FUNDER(), funder);
        fund.grantRole(fund.BANK(), bank);

        bytes32 fundId = vm.parseJsonBytes32(ack, ".fundId");
        bytes32 nimHash = vm.parseJsonBytes32(ack, ".nimHash");
        bytes32 committed = keccak256(abi.encode(vm.parseJsonUint(ack, ".amount"), vm.parseJsonBytes32(ack, ".amountSalt")));
        assertEq(committed, vm.parseJsonBytes32(ack, ".receivedHash"), "amountCommitment encoding");

        // the student's scholarship record in the merkle fixture (same nimHash) proves enrolment
        string memory leaf = string.concat(".leaves[", vm.toString(vm.parseJsonUint(ack, ".leaf")), "]");
        AcademicAnchor.Record memory rec = AcademicAnchor.Record(
            vm.parseJsonBytes32(merkle, string.concat(leaf, ".nimHash")),
            vm.parseJsonString(merkle, string.concat(leaf, ".courseCode")),
            uint8(vm.parseJsonUint(merkle, string.concat(leaf, ".credits"))),
            vm.parseJsonString(merkle, string.concat(leaf, ".letterGrade")),
            uint16(vm.parseJsonUint(merkle, string.concat(leaf, ".scoreX100"))),
            uint32(vm.parseJsonUint(merkle, string.concat(leaf, ".version")))
        );
        assertEq(rec.nimHash, nimHash);

        vm.startPrank(funder);
        fund.createFund(fundId, keccak256("KIP Kuliah 2025"));
        fund.authorize(
            fundId,
            programId,
            semesterId,
            rec,
            vm.parseJsonBytes32Array(merkle, string.concat(leaf, ".proof")),
            vm.parseJsonAddress(ack, ".student"),
            committed
        );
        vm.stopPrank();
        vm.prank(bank);
        fund.settle(fundId, semesterId, nimHash, keccak256("bank-receipt"));

        fund.acknowledge(
            fundId,
            semesterId,
            nimHash,
            vm.parseJsonBytes32(ack, ".receivedHash"),
            uint8(vm.parseJsonUint(ack, ".v")),
            vm.parseJsonBytes32(ack, ".r"),
            vm.parseJsonBytes32(ack, ".s")
        );
        assertEq(uint8(fund.disbursement(fundId, semesterId, nimHash).state), uint8(EducationFund.State.ACKNOWLEDGED));
    }

    function test_typescriptRefundConfirmationIsAccepted() public {
        string memory refund = _read("refund.json");
        assertEq(vm.parseJsonBytes32(refund, ".programId"), programId);
        address ledgerAddr = vm.parseJsonAddress(refund, ".ledger");
        deployCodeTo("PaymentLedger.sol:PaymentLedger", abi.encode(address(this), anchor), ledgerAddr);
        PaymentLedger ledger = PaymentLedger(ledgerAddr);
        ledger.grantRole(ledger.BANK(), address(0xBA));

        bytes32 receipt = vm.parseJsonBytes32(refund, ".receipt");
        bytes32 committed = keccak256(abi.encode(vm.parseJsonUint(refund, ".amount"), vm.parseJsonBytes32(refund, ".amountSalt")));
        assertEq(committed, vm.parseJsonBytes32(refund, ".receivedHash"), "amountCommitment encoding");
        uint8 feeType = uint8(vm.parseJsonUint(refund, ".feeType"));
        assertEq(feeType, ledger.UKT(), "FEE_TYPE.UKT code");

        vm.startPrank(address(0xBA));
        ledger.settle(programId, receipt, feeType);
        ledger.recordRefund(
            programId, receipt, vm.parseJsonBytes32(refund, ".refundReceipt"), vm.parseJsonAddress(refund, ".student"), committed
        );
        vm.stopPrank();

        (uint8 v, bytes32 r, bytes32 s) = _signature(refund);
        ledger.confirmRefund(programId, receipt, committed, v, r, s);
        assertEq(uint8(ledger.refund(programId, receipt).state), uint8(PaymentLedger.RefundState.REFUND_CONFIRMED));
    }

    function _signature(string memory json) internal pure returns (uint8, bytes32, bytes32) {
        return (uint8(vm.parseJsonUint(json, ".v")), vm.parseJsonBytes32(json, ".r"), vm.parseJsonBytes32(json, ".s"));
    }

    function test_typescriptObjectionIsFiled() public {
        string memory obj = _read("objection.json");
        address registryAddr = vm.parseJsonAddress(obj, ".registry");
        deployCodeTo("ObjectionRegistry.sol:ObjectionRegistry", abi.encode(anchor), registryAddr);
        ObjectionRegistry registry = ObjectionRegistry(registryAddr);

        address student = vm.parseJsonAddress(obj, ".student");
        uint8 kind = uint8(vm.parseJsonUint(obj, ".kind"));
        assertEq(kind, registry.GRADE(), "OBJECTION_KIND.GRADE code");
        assertEq(vm.parseJsonUint(obj, ".nonce"), registry.nonces(student));
        bytes32 subject = vm.parseJsonBytes32(obj, ".subject");
        // the subject is salted for objections: it is not the NIM hash of the student's grade leaves
        assertTrue(subject != vm.parseJsonBytes32(merkle, ".leaves[0].nimHash"));

        ObjectionRegistry.Filing memory f = ObjectionRegistry.Filing(
            student,
            vm.parseJsonBytes32(obj, ".programId"),
            uint32(vm.parseJsonUint(obj, ".semesterId")),
            kind,
            subject,
            vm.parseJsonBytes32(obj, ".evidenceHash")
        );
        (uint8 v, bytes32 r, bytes32 s) = _signature(obj);
        uint256 id = registry.file(f, v, r, s);
        ObjectionRegistry.Objection memory o = registry.objection(id);
        assertEq(o.student, student);
        assertEq(o.programId, programId);
        assertEq(uint8(o.state), uint8(ObjectionRegistry.State.FILED));
    }
}
