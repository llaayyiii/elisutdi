// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {AcademicAnchor} from "./AcademicAnchor.sol";

/// Notarization of campus documents: evidence for a grade revision, an SK yudisium, a scan of a
/// pre-digital diploma, a KHS/transcript file. The file stays off-chain (encrypted at the campus);
/// only its SHA-256 is recorded here, so anyone holding the file can check it in their own browser.
///
/// Records are keyed by (programId, hash), like PaymentLedger receipts: a campus that learns another
/// campus's file hash (e.g. from a pending transaction) can't record it first and lock the rightful
/// campus out. Every claim on a hash stays visible through `recordsOf`, so a verifier sees when more
/// than one program recorded the same file.
///
/// Append-only: each (program, hash) is recorded once by the program's current campus key from
/// AcademicAnchor and can only be marked revoked (with a reason hash), never deleted or re-attached.
/// `ref` is keccak256 of an app-chosen context string (e.g. "revision:<program>:<id>"), binding the
/// document to the record it supports. Writes stop while the anchor is paused.
contract DocumentRegistry {
    uint8 public constant BUKTI_REVISI = 1;
    uint8 public constant SK_YUDISIUM = 2;
    uint8 public constant IJAZAH_LAMA = 3;
    uint8 public constant DOKUMEN_NILAI = 4;
    uint8 public constant LAINNYA = 5;

    AcademicAnchor public immutable anchor;

    struct Document {
        bytes32 programId;
        uint8 kind;
        address issuer;
        uint64 recordedAt;
        bytes32 ref;
        bool revoked;
        bytes32 reasonHash;
    }

    mapping(bytes32 key => Document) private documents;
    /// Programs that recorded a hash, in recording order (at most one entry per program).
    mapping(bytes32 sha256Hash => bytes32[]) private claimants;

    event DocumentRecorded(bytes32 indexed sha256Hash, bytes32 indexed programId, uint8 kind, bytes32 ref, address issuer);
    event DocumentRevoked(bytes32 indexed sha256Hash, bytes32 indexed programId, bytes32 reasonHash);

    error NotProgramIssuer();
    error AnchorPaused();
    error EmptyHash();
    error BadKind();
    error AlreadyRecorded();
    error UnknownDocument();
    error AlreadyRevoked();
    error ReasonRequired();

    constructor(AcademicAnchor anchor_) {
        anchor = anchor_;
    }

    function record(bytes32 programId, bytes32 sha256Hash, uint8 kind, bytes32 ref) external {
        _writable(programId);
        if (sha256Hash == bytes32(0)) revert EmptyHash();
        if (kind == 0 || kind > LAINNYA) revert BadKind();
        Document storage d = documents[_key(programId, sha256Hash)];
        if (d.recordedAt != 0) revert AlreadyRecorded();
        // casting to uint64 is safe: block timestamps fit in 64 bits for billions of years
        // forge-lint: disable-next-line(unsafe-typecast)
        documents[_key(programId, sha256Hash)] = Document(programId, kind, msg.sender, uint64(block.timestamp), ref, false, bytes32(0));
        claimants[sha256Hash].push(programId);
        emit DocumentRecorded(sha256Hash, programId, kind, ref, msg.sender);
    }

    /// Only the program's current campus key; the record stays, marked revoked with the reason's hash.
    function revoke(bytes32 programId, bytes32 sha256Hash, bytes32 reasonHash) external {
        Document storage d = documents[_key(programId, sha256Hash)];
        if (d.recordedAt == 0) revert UnknownDocument();
        _writable(programId);
        if (reasonHash == bytes32(0)) revert ReasonRequired();
        if (d.revoked) revert AlreadyRevoked();
        d.revoked = true;
        d.reasonHash = reasonHash;
        emit DocumentRevoked(sha256Hash, programId, reasonHash);
    }

    /// One program's record of a hash; recordedAt == 0 means that program never recorded it.
    function document(bytes32 programId, bytes32 sha256Hash) external view returns (Document memory) {
        return documents[_key(programId, sha256Hash)];
    }

    /// Every program's record of a hash, oldest first. What a verifier holding only the file calls.
    function recordsOf(bytes32 sha256Hash) external view returns (Document[] memory records) {
        bytes32[] storage programs = claimants[sha256Hash];
        records = new Document[](programs.length);
        for (uint256 i; i < programs.length; i++) {
            records[i] = documents[_key(programs[i], sha256Hash)];
        }
    }

    function _writable(bytes32 programId) private view {
        if (anchor.paused()) revert AnchorPaused();
        if (msg.sender != anchor.programIssuer(programId)) revert NotProgramIssuer();
    }

    function _key(bytes32 programId, bytes32 sha256Hash) private pure returns (bytes32) {
        return keccak256(abi.encode(programId, sha256Hash));
    }
}
