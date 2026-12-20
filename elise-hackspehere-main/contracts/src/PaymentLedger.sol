// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {AccessControl} from "@openzeppelin/contracts/access/AccessControl.sol";
import {EIP712} from "@openzeppelin/contracts/utils/cryptography/EIP712.sol";
import {ECDSA} from "@openzeppelin/contracts/utils/cryptography/ECDSA.sol";
import {AcademicAnchor} from "./AcademicAnchor.sol";
import {FeeTypes} from "./FeeTypes.sol";

/// Append-only payment log with two independent writers, the same idea as dual attestation:
/// the bank (BANK) records every settlement it processes, the campus books the same payment.
/// Nothing can be edited or deleted, so a payment the bank settled but the campus never booked,
/// or booked and later removed from SIAKAD, stays visible. Only salted receipt hashes go on-chain.
///
/// Entries are keyed by (programId, receipt), so no writer can claim a receipt for another program
/// first and lock the rightful one out. Booking uses the program's current campus key from
/// AcademicAnchor, and every write stops while the anchor is paused.
///
/// Each entry carries a fee type (FeeTypes). Whichever side writes first fixes it, and the other side
/// must state the same type, so a settled SPI can't be booked as UKT.
///
/// Refunds: the bank links one refund to a receipt it settled (refund receipt hash, recipient wallet,
/// commitment to the refunded amount, keccak256(abi.encode(amount, salt))). The recipient signs
/// (EIP-712, relayed by anyone) a commitment to what actually arrived with the same salt: equal →
/// REFUND_CONFIRMED, different → REFUND_DISPUTED. One refund per receipt, never overwritten.
contract PaymentLedger is AccessControl, EIP712, FeeTypes {
    bytes32 public constant BANK = keccak256("BANK");
    bytes32 private constant CONFIRM_REFUND =
        keccak256("ConfirmRefund(bytes32 programId,bytes32 receipt,bytes32 refundReceipt,bytes32 receivedHash)");

    AcademicAnchor public immutable anchor;

    struct Entry {
        bytes32 programId;
        uint8 feeType;
        uint64 bankAt;
        uint64 campusAt;
    }

    enum RefundState {
        NONE,
        REFUND_RECORDED,
        REFUND_CONFIRMED,
        REFUND_DISPUTED
    }

    struct Refund {
        RefundState state;
        address recipient;
        bytes32 refundReceipt;
        bytes32 amountHash;
        bytes32 receivedHash;
        uint64 recordedAt;
        uint64 confirmedAt;
    }

    mapping(bytes32 key => Entry) private entries;
    mapping(bytes32 programId => bytes32[]) private receipts;
    mapping(bytes32 key => Refund) private refunds;
    /// Original receipt a refund receipt was issued for, so one bank refund can't be linked twice.
    mapping(bytes32 key => bytes32) public refundFor;

    event BankSettled(bytes32 indexed programId, bytes32 indexed receipt, uint8 feeType);
    event CampusBooked(bytes32 indexed programId, bytes32 indexed receipt, uint8 feeType);
    event RefundRecorded(
        bytes32 indexed programId, bytes32 indexed receipt, bytes32 refundReceipt, address indexed recipient, bytes32 amountHash
    );
    event RefundConfirmed(bytes32 indexed programId, bytes32 indexed receipt, bool matches);

    error NotProgramIssuer();
    error AlreadyRecorded();
    error EmptyReceipt();
    error UnknownProgram();
    error AnchorPaused();
    error FeeTypeMismatch();
    error ReceiptNotSettled();
    error RefundExists();
    error RefundReceiptUsed();
    error NoOpenRefund();
    error BadSignature();
    error ZeroValue();

    constructor(address admin, AcademicAnchor anchor_) EIP712("ELISE PaymentLedger", "1") {
        _grantRole(DEFAULT_ADMIN_ROLE, admin);
        anchor = anchor_;
    }

    function settle(bytes32 programId, bytes32 receipt, uint8 feeType) external onlyRole(BANK) {
        if (!anchor.isProgram(programId)) revert UnknownProgram();
        Entry storage e = _entry(programId, receipt, feeType);
        if (e.bankAt != 0) revert AlreadyRecorded();
        e.bankAt = _now();
        emit BankSettled(programId, receipt, feeType);
    }

    /// Only the program's current campus key (from AcademicAnchor) can book for it.
    function book(bytes32 programId, bytes32 receipt, uint8 feeType) external {
        if (msg.sender != anchor.programIssuer(programId)) revert NotProgramIssuer();
        Entry storage e = _entry(programId, receipt, feeType);
        if (e.campusAt != 0) revert AlreadyRecorded();
        e.campusAt = _now();
        emit CampusBooked(programId, receipt, feeType);
    }

    // ---- refunds ----

    /// The bank links a refund to a receipt it settled. `amountHash` commits to the refunded amount.
    function recordRefund(bytes32 programId, bytes32 receipt, bytes32 refundReceipt, address recipient, bytes32 amountHash)
        external
        onlyRole(BANK)
    {
        _active();
        if (refundReceipt == bytes32(0) || recipient == address(0) || amountHash == bytes32(0)) revert ZeroValue();
        if (entries[_key(programId, receipt)].bankAt == 0) revert ReceiptNotSettled();
        Refund storage f = refunds[_key(programId, receipt)];
        if (f.state != RefundState.NONE) revert RefundExists();
        bytes32 used = _key(programId, refundReceipt);
        if (refundFor[used] != bytes32(0)) revert RefundReceiptUsed();
        refundFor[used] = receipt;
        refunds[_key(programId, receipt)] = Refund(RefundState.REFUND_RECORDED, recipient, refundReceipt, amountHash, bytes32(0), _now(), 0);
        emit RefundRecorded(programId, receipt, refundReceipt, recipient, amountHash);
    }

    /// Relayed by anyone; the signature is the recipient's (EIP-712, bound to this chain and contract).
    function confirmRefund(bytes32 programId, bytes32 receipt, bytes32 receivedHash, uint8 v, bytes32 r, bytes32 s) external {
        _active();
        Refund storage f = refunds[_key(programId, receipt)];
        if (f.state != RefundState.REFUND_RECORDED) revert NoOpenRefund();
        bytes32 digest = _hashTypedDataV4(keccak256(abi.encode(CONFIRM_REFUND, programId, receipt, f.refundReceipt, receivedHash)));
        (address signer, ECDSA.RecoverError err,) = ECDSA.tryRecover(digest, v, r, s);
        if (err != ECDSA.RecoverError.NoError || signer != f.recipient) revert BadSignature();
        bool matches = receivedHash == f.amountHash;
        f.state = matches ? RefundState.REFUND_CONFIRMED : RefundState.REFUND_DISPUTED;
        f.receivedHash = receivedHash;
        f.confirmedAt = _now();
        // the only external calls before this are staticcalls (AcademicAnchor views, the ecrecover precompile)
        // forge-lint: disable-next-line(reentrancy-events)
        emit RefundConfirmed(programId, receipt, matches);
    }

    // ---- views ----

    function entry(bytes32 programId, bytes32 receipt) external view returns (Entry memory) {
        return entries[_key(programId, receipt)];
    }

    /// The refund linked to a receipt; state NONE when there is none.
    function refund(bytes32 programId, bytes32 receipt) external view returns (Refund memory) {
        return refunds[_key(programId, receipt)];
    }

    function ledgerLength(bytes32 programId) external view returns (uint256) {
        return receipts[programId].length;
    }

    /// Receipts either side recorded for a program, in first-seen order, `limit` at a time.
    function ledgerPage(bytes32 programId, uint256 offset, uint256 limit) public view returns (bytes32[] memory ids, Entry[] memory rows) {
        bytes32[] storage all = receipts[programId];
        uint256 end = offset + limit > all.length ? all.length : offset + limit;
        uint256 n = end > offset ? end - offset : 0;
        ids = new bytes32[](n);
        rows = new Entry[](n);
        for (uint256 i; i < n; i++) {
            ids[i] = all[offset + i];
            rows[i] = entries[_key(programId, ids[i])];
        }
    }

    /// Every receipt for a program. Convenient for small programs; use `ledgerPage` beyond that.
    function ledger(bytes32 programId) external view returns (bytes32[] memory ids, Entry[] memory rows) {
        return ledgerPage(programId, 0, receipts[programId].length);
    }

    function domainSeparator() external view returns (bytes32) {
        return _domainSeparatorV4();
    }

    function _entry(bytes32 programId, bytes32 receipt, uint8 feeType) private returns (Entry storage e) {
        _active();
        if (receipt == bytes32(0)) revert EmptyReceipt();
        _checkFeeType(feeType);
        e = entries[_key(programId, receipt)];
        if (e.programId == bytes32(0)) {
            e.programId = programId;
            e.feeType = feeType;
            receipts[programId].push(receipt);
        } else if (e.feeType != feeType) {
            revert FeeTypeMismatch();
        }
    }

    function _active() private view {
        if (anchor.paused()) revert AnchorPaused();
    }

    function _key(bytes32 programId, bytes32 receipt) private pure returns (bytes32) {
        return keccak256(abi.encode(programId, receipt));
    }

    function _now() private view returns (uint64) {
        // casting to uint64 is safe: block timestamps fit in 64 bits for billions of years
        // forge-lint: disable-next-line(unsafe-typecast)
        return uint64(block.timestamp);
    }
}
