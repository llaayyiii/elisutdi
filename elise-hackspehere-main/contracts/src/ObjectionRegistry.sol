// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {EIP712} from "@openzeppelin/contracts/utils/cryptography/EIP712.sol";
import {ECDSA} from "@openzeppelin/contracts/utils/cryptography/ECDSA.sol";
import {Nonces} from "@openzeppelin/contracts/utils/Nonces.sol";
import {AcademicAnchor} from "./AcademicAnchor.sol";

/// Student objections (keberatan) about a grade, a payment, an education fund or anything else, with a
/// public trail of how the campus and PDDikti handled them.
///
///   FILED      the student's wallet signs (EIP-712, bound to this chain and contract, single-use nonce) the
///              program, semester, kind, subject (the salted nimHash the objection is about) and an evidence
///              hash (e.g. a DocumentRegistry SHA-256); anyone may relay it, so the student needs no gas.
///   RESPONDED  the program's current campus key answers with a response hash.
///   ESCALATED  the campus or PDDikti (AUTHORITY in AcademicAnchor) hands it to PDDikti, with a reason hash.
///   RESOLVED   the campus or PDDikti closes it with an outcome hash; once escalated, only PDDikti can.
///
/// Every transition is appended to the objection's trail with who made it and when; nothing is overwritten.
/// The contract only checks that the signer is the wallet that filed: tying that wallet to the student's NIM
/// is done off-chain through the DID binding. Writes stop while the anchor is paused. No admin: all rights
/// come from AcademicAnchor.
contract ObjectionRegistry is EIP712, Nonces {
    uint8 public constant GRADE = 1;
    uint8 public constant PAYMENT = 2;
    uint8 public constant FUND = 3;
    uint8 public constant OTHER = 4;

    bytes32 private constant FILE_OBJECTION = keccak256(
        "FileObjection(address student,bytes32 programId,uint32 semesterId,uint8 kind,bytes32 subject,bytes32 evidenceHash,uint256 nonce)"
    );

    enum State {
        NONE,
        FILED,
        RESPONDED,
        ESCALATED,
        RESOLVED
    }

    /// What the student signs (with its nonce) to file an objection.
    struct Filing {
        address student;
        bytes32 programId;
        uint32 semesterId;
        uint8 kind;
        bytes32 subject;
        bytes32 evidenceHash;
    }

    struct Objection {
        bytes32 programId;
        uint32 semesterId;
        uint8 kind;
        State state;
        address student;
        bytes32 subject;
        bytes32 evidenceHash;
        uint64 filedAt;
        uint64 updatedAt;
    }

    /// One transition. `dataHash` is the evidence, response, escalation reason or outcome hash.
    struct Step {
        State state;
        address by;
        uint64 at;
        bytes32 dataHash;
    }

    AcademicAnchor public immutable anchor;
    Objection[] private objections;
    mapping(uint256 id => Step[]) private trails;
    mapping(bytes32 programId => uint256[]) private byProgram;
    mapping(address student => uint256[]) private byStudent;

    event ObjectionFiled(
        uint256 indexed id,
        bytes32 indexed programId,
        address indexed student,
        uint32 semesterId,
        uint8 kind,
        bytes32 subject,
        bytes32 evidenceHash
    );
    event ObjectionUpdated(uint256 indexed id, State indexed state, address indexed by, bytes32 dataHash);

    error AnchorPaused();
    error UnknownProgram();
    error BadKind();
    error ZeroValue();
    error BadSignature();
    error UnknownObjection();
    error BadState();
    error NotAllowed();

    constructor(AcademicAnchor anchor_) EIP712("ELISE ObjectionRegistry", "1") {
        anchor = anchor_;
    }

    /// Relayed by anyone; `f.student` must have signed FileObjection (the Filing fields plus its current nonce).
    function file(Filing calldata f, uint8 v, bytes32 r, bytes32 s) external returns (uint256 id) {
        _active();
        if (!anchor.isProgram(f.programId)) revert UnknownProgram();
        if (f.kind == 0 || f.kind > OTHER) revert BadKind();
        if (f.student == address(0) || f.subject == bytes32(0)) revert ZeroValue();
        bytes32 structHash = keccak256(
            abi.encode(FILE_OBJECTION, f.student, f.programId, f.semesterId, f.kind, f.subject, f.evidenceHash, _useNonce(f.student))
        );
        (address signer, ECDSA.RecoverError err,) = ECDSA.tryRecover(_hashTypedDataV4(structHash), v, r, s);
        if (err != ECDSA.RecoverError.NoError || signer != f.student) revert BadSignature();

        id = objections.length;
        uint64 t = _now();
        objections.push(Objection(f.programId, f.semesterId, f.kind, State.FILED, f.student, f.subject, f.evidenceHash, t, t));
        trails[id].push(Step(State.FILED, f.student, t, f.evidenceHash));
        byProgram[f.programId].push(id);
        byStudent[f.student].push(id);
        // the only external calls before this are staticcalls (AcademicAnchor views, the ecrecover precompile)
        // forge-lint: disable-next-line(reentrancy-events)
        emit ObjectionFiled(id, f.programId, f.student, f.semesterId, f.kind, f.subject, f.evidenceHash);
    }

    /// The program's current campus key answers a filed objection, once.
    function respond(uint256 id, bytes32 responseHash) external {
        Objection storage o = _open(id, responseHash);
        if (msg.sender != anchor.programIssuer(o.programId)) revert NotAllowed();
        if (o.state != State.FILED) revert BadState();
        _move(id, o, State.RESPONDED, responseHash);
    }

    /// The campus or PDDikti hands an open objection to PDDikti.
    function escalate(uint256 id, bytes32 reasonHash) external {
        Objection storage o = _open(id, reasonHash);
        if (!_isCampus(o) && !_isAuthority()) revert NotAllowed();
        if (o.state != State.FILED && o.state != State.RESPONDED) revert BadState();
        _move(id, o, State.ESCALATED, reasonHash);
    }

    /// The campus or PDDikti closes an objection; after escalation only PDDikti can.
    function resolve(uint256 id, bytes32 outcomeHash) external {
        Objection storage o = _open(id, outcomeHash);
        if (o.state == State.ESCALATED) {
            if (!_isAuthority()) revert NotAllowed();
        } else if (!_isCampus(o) && !_isAuthority()) {
            revert NotAllowed();
        }
        _move(id, o, State.RESOLVED, outcomeHash);
    }

    // ---- views ----

    function objection(uint256 id) external view returns (Objection memory) {
        _exists(id);
        return objections[id];
    }

    /// Every transition of an objection, oldest first (the first step is the filing).
    function trail(uint256 id) external view returns (Step[] memory) {
        _exists(id);
        return trails[id];
    }

    function objectionCount() external view returns (uint256) {
        return objections.length;
    }

    function objectionsOf(bytes32 programId) external view returns (uint256[] memory) {
        return byProgram[programId];
    }

    function objectionsBy(address student) external view returns (uint256[] memory) {
        return byStudent[student];
    }

    function domainSeparator() external view returns (bytes32) {
        return _domainSeparatorV4();
    }

    // ---- internals ----

    function _open(uint256 id, bytes32 dataHash) private view returns (Objection storage o) {
        _active();
        _exists(id);
        if (dataHash == bytes32(0)) revert ZeroValue();
        o = objections[id];
        if (o.state == State.RESOLVED) revert BadState();
    }

    function _move(uint256 id, Objection storage o, State next, bytes32 dataHash) private {
        uint64 t = _now();
        o.state = next;
        o.updatedAt = t;
        trails[id].push(Step(next, msg.sender, t, dataHash));
        emit ObjectionUpdated(id, next, msg.sender, dataHash);
    }

    function _isCampus(Objection storage o) private view returns (bool) {
        return msg.sender == anchor.programIssuer(o.programId);
    }

    function _isAuthority() private view returns (bool) {
        return anchor.hasRole(anchor.AUTHORITY(), msg.sender);
    }

    function _active() private view {
        if (anchor.paused()) revert AnchorPaused();
    }

    function _exists(uint256 id) private view {
        if (id >= objections.length) revert UnknownObjection();
    }

    function _now() private view returns (uint64) {
        // casting to uint64 is safe: block timestamps fit in 64 bits for billions of years
        // forge-lint: disable-next-line(unsafe-typecast)
        return uint64(block.timestamp);
    }
}
