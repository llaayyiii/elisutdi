// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {AccessControl} from "@openzeppelin/contracts/access/AccessControl.sol";
import {EIP712} from "@openzeppelin/contracts/utils/cryptography/EIP712.sol";
import {ECDSA} from "@openzeppelin/contracts/utils/cryptography/ECDSA.sol";
import {AcademicAnchor} from "./AcademicAnchor.sol";
import {PaymentLedger} from "./PaymentLedger.sol";

/// Education funds (KIP Kuliah, regional or private scholarships) paid out from verified data and traced
/// to the student's own signature:
///
///   AUTHORIZED   the fund owner proves the student is in the semester's ALIGNED report (a Merkle proof of the
///                student's reserved scholarship record, its reserved course code, FUND_RECORD) while that semester is ALIGNED; once
///                per fund, semester and student. That record's NIM hash is salted for scholarships only, so the
///                `nimHash` here can't be matched to the one a diploma or grade proof discloses, nor to a KTM or an
///                objection; the recipient is the student's scholarship-only wallet address.
///                The amount is stored only as a commitment, keccak256(abi.encode(amount, salt)).
///   SETTLED      the partner bank records that it paid out, naming a receipt it already settled in PaymentLedger
///                for the same program. Each ledger receipt backs at most one disbursement, so one bank
///                transfer can't be reported as two payouts.
///   ACKNOWLEDGED the student's wallet signs (EIP-712) a commitment to the amount actually received with
///   / DISPUTED   the same salt; equal → ACKNOWLEDGED, different → DISPUTED, so a cut from a living allowance
///                shows up on-chain without revealing any amount.
///
/// No fiat or tokens move here: payment stays on bank rails; this contract is the shared, append-only rule
/// book and trail. The council (DEFAULT_ADMIN_ROLE) onboards funders and banks; each funder controls only
/// its own funds. Writes stop while the anchor is paused.
contract EducationFund is AccessControl, EIP712 {
    bytes32 public constant FUNDER = keccak256("FUNDER");
    bytes32 public constant BANK = keccak256("BANK");
    bytes32 private constant FUND_RECORD = keccak256("@DANA");
    bytes32 private constant ACKNOWLEDGE = keccak256("Acknowledge(bytes32 fundId,uint32 semesterId,bytes32 nimHash,bytes32 receivedHash)");

    enum State {
        NONE,
        AUTHORIZED,
        SETTLED,
        ACKNOWLEDGED,
        DISPUTED,
        CANCELLED
    }

    struct Fund {
        address owner;
        bytes32 nameHash;
    }

    struct Disbursement {
        State state;
        bytes32 programId;
        address recipient; // the student's wallet (DID) that must acknowledge
        bytes32 amountHash;
        bytes32 receivedHash;
        bytes32 receipt;
        uint64 authorizedAt;
        uint64 settledAt;
        uint64 acknowledgedAt;
    }

    AcademicAnchor public immutable anchor;
    PaymentLedger public immutable ledger;
    mapping(bytes32 fundId => Fund) public funds;
    mapping(bytes32 key => Disbursement) private disbursements;
    /// Ledger receipts (keyed by program and receipt) already used by a disbursement.
    mapping(bytes32 key => bool) public receiptUsed;

    event FundCreated(bytes32 indexed fundId, address indexed owner, bytes32 nameHash);
    event Authorized(
        bytes32 indexed fundId, uint32 indexed semesterId, bytes32 indexed nimHash, bytes32 programId, address recipient, bytes32 amountHash
    );
    event Settled(bytes32 indexed fundId, uint32 indexed semesterId, bytes32 indexed nimHash, bytes32 receipt);
    event Acknowledged(bytes32 indexed fundId, uint32 indexed semesterId, bytes32 indexed nimHash, bool matches);
    event Cancelled(bytes32 indexed fundId, uint32 indexed semesterId, bytes32 indexed nimHash, bytes32 reasonHash);

    error FundExists();
    error NotFundOwner();
    error AnchorPaused();
    error NotAligned();
    error NotInReport();
    error AlreadyAuthorized();
    error BadState();
    error BadSignature();
    error ZeroValue();
    error LedgerMismatch();
    error ReceiptNotSettled();
    error ReceiptUsed();
    error NotFundRecord();

    /// `ledger_` must read the same AcademicAnchor, so both agree on programs and pauses.
    constructor(address admin, AcademicAnchor anchor_, PaymentLedger ledger_) EIP712("ELISE EducationFund", "1") {
        if (address(ledger_.anchor()) != address(anchor_)) revert LedgerMismatch();
        _grantRole(DEFAULT_ADMIN_ROLE, admin);
        anchor = anchor_;
        ledger = ledger_;
    }

    function createFund(bytes32 fundId, bytes32 nameHash) external onlyRole(FUNDER) {
        if (fundId == bytes32(0)) revert ZeroValue();
        if (funds[fundId].owner != address(0)) revert FundExists();
        funds[fundId] = Fund(msg.sender, nameHash);
        emit FundCreated(fundId, msg.sender, nameHash);
    }

    /// `record` + `proof`: the student's reserved scholarship record (FUND_RECORD) in the ALIGNED report of `semesterId`.
    function authorize(
        bytes32 fundId,
        bytes32 programId,
        uint32 semesterId,
        AcademicAnchor.Record calldata record,
        bytes32[] calldata proof,
        address recipient,
        bytes32 amountHash
    ) external {
        _active();
        if (msg.sender != funds[fundId].owner) revert NotFundOwner();
        if (recipient == address(0) || amountHash == bytes32(0)) revert ZeroValue();
        _checkEnrolled(programId, semesterId, record, proof);
        Disbursement storage d = disbursements[_key(fundId, semesterId, record.nimHash)];
        if (d.state != State.NONE && d.state != State.CANCELLED) revert AlreadyAuthorized();
        disbursements[_key(fundId, semesterId, record.nimHash)] =
            Disbursement(State.AUTHORIZED, programId, recipient, amountHash, bytes32(0), bytes32(0), _now(), 0, 0);
        emit Authorized(fundId, semesterId, record.nimHash, programId, recipient, amountHash);
    }

    /// The fund owner withdraws an authorization the bank hasn't paid yet (e.g. the report turned SELISIH).
    function cancel(bytes32 fundId, uint32 semesterId, bytes32 nimHash, bytes32 reasonHash) external {
        _active();
        if (msg.sender != funds[fundId].owner) revert NotFundOwner();
        if (reasonHash == bytes32(0)) revert ZeroValue();
        Disbursement storage d = disbursements[_key(fundId, semesterId, nimHash)];
        if (d.state != State.AUTHORIZED) revert BadState();
        d.state = State.CANCELLED;
        emit Cancelled(fundId, semesterId, nimHash, reasonHash);
    }

    /// `receipt` must already be settled by the bank in PaymentLedger under the disbursement's program.
    function settle(bytes32 fundId, uint32 semesterId, bytes32 nimHash, bytes32 receipt) external onlyRole(BANK) {
        _active();
        if (receipt == bytes32(0)) revert ZeroValue();
        Disbursement storage d = disbursements[_key(fundId, semesterId, nimHash)];
        if (d.state != State.AUTHORIZED) revert BadState();
        if (ledger.entry(d.programId, receipt).bankAt == 0) revert ReceiptNotSettled();
        bytes32 used = keccak256(abi.encode(d.programId, receipt));
        if (receiptUsed[used]) revert ReceiptUsed();
        receiptUsed[used] = true;
        d.state = State.SETTLED;
        d.receipt = receipt;
        d.settledAt = _now();
        emit Settled(fundId, semesterId, nimHash, receipt);
    }

    /// Relayed by anyone; the signature is the recipient's (EIP-712, bound to this chain and contract).
    function acknowledge(bytes32 fundId, uint32 semesterId, bytes32 nimHash, bytes32 receivedHash, uint8 v, bytes32 r, bytes32 s) external {
        _active();
        Disbursement storage d = disbursements[_key(fundId, semesterId, nimHash)];
        if (d.state != State.SETTLED) revert BadState();
        bytes32 digest = _hashTypedDataV4(keccak256(abi.encode(ACKNOWLEDGE, fundId, semesterId, nimHash, receivedHash)));
        (address signer, ECDSA.RecoverError err,) = ECDSA.tryRecover(digest, v, r, s);
        if (err != ECDSA.RecoverError.NoError || signer != d.recipient) revert BadSignature();
        bool matches = receivedHash == d.amountHash;
        d.state = matches ? State.ACKNOWLEDGED : State.DISPUTED;
        d.receivedHash = receivedHash;
        d.acknowledgedAt = _now();
        emit Acknowledged(fundId, semesterId, nimHash, matches);
    }

    function disbursement(bytes32 fundId, uint32 semesterId, bytes32 nimHash) external view returns (Disbursement memory) {
        return disbursements[_key(fundId, semesterId, nimHash)];
    }

    function domainSeparator() external view returns (bytes32) {
        return _domainSeparatorV4();
    }

    function _checkEnrolled(bytes32 programId, uint32 semesterId, AcademicAnchor.Record calldata record, bytes32[] calldata proof)
        private
        view
    {
        (AcademicAnchor.Status st,) = anchor.status(programId, semesterId);
        if (st != AcademicAnchor.Status.ALIGNED) revert NotAligned();
        if (keccak256(bytes(record.courseCode)) != FUND_RECORD) revert NotFundRecord();
        if (!anchor.verifyRecord(programId, semesterId, record, proof)) revert NotInReport();
    }

    function _active() private view {
        if (anchor.paused()) revert AnchorPaused();
    }

    function _key(bytes32 fundId, uint32 semesterId, bytes32 nimHash) private pure returns (bytes32) {
        return keccak256(abi.encode(fundId, semesterId, nimHash));
    }

    function _now() private view returns (uint64) {
        // casting to uint64 is safe: block timestamps fit in 64 bits for billions of years
        // forge-lint: disable-next-line(unsafe-typecast)
        return uint64(block.timestamp);
    }
}
