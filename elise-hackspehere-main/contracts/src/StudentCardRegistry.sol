// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {AccessControl} from "@openzeppelin/contracts/access/AccessControl.sol";
import {AcademicAnchor} from "./AcademicAnchor.sol";

/// Digital student ID cards (KTM). The card itself is a credential the campus signs off-chain: salted per-field
/// digests (name, NIM, campus e-mail, programme, faculty, level, intake year, photo hash) plus the always-visible
/// status and issuer name. Only its hash, the holder wallet, the issuing key, the validity and the revocation (with a
/// reason hash) are recorded here, so nothing personal is on-chain.
///
/// "Aktif" is backed by the agreed report: issuing or renewing a card needs the student's reserved KTM record of a
/// semester (reserved course code CARD_RECORD, one per student in every report) with a Merkle proof against that semester's ALIGNED
/// root. The record's NIM hash is salted for KTMs only, so the card's `subject` can't be matched to the NIM hash a
/// diploma or grade proof discloses, nor to the student's scholarships or objections; the holder is likewise the
/// student's KTM-only wallet address. The subject is what one agreed record backs: at most one live card. A card can't outlive its
/// basis by more than `maxValidity`: validUntil is bounded by the time that semester was agreed, so keeping a card
/// alive needs a newer agreed report.
///
/// Only the program's current campus key in AcademicAnchor writes (a rotation or suspension applies here at once),
/// and nothing is written while the anchor is paused. Each program has at most one live card per subject and per
/// holder wallet: issuing a new one marks the earlier card as replaced (`replacedBy`); `replaces` names a card to
/// supersede when neither the subject nor the wallet carries over (a new semester and a new wallet). Revocation is
/// recorded with a reason hash, never deleted.
///
/// DEFAULT_ADMIN_ROLE (the GovernanceCouncil after deployment) can only change `maxValidity`.
contract StudentCardRegistry is AccessControl {
    enum State {
        NONE,
        ACTIVE,
        EXPIRED,
        REVOKED,
        REPLACED
    }

    struct Card {
        bytes32 programId;
        bytes32 cardHash; // keccak256 of the signed card credential (packages/credentials cardHash)
        bytes32 subject; // salted NIM hash of the agreed record behind the latest issue or renewal
        bytes32 reasonHash; // revocation reason, 0 while not revoked
        address holder; // the student's wallet
        address issuer; // campus key that issued (and signed) the card
        uint32 semesterId; // semester whose agreed report backs the card
        uint64 issuedAt;
        uint64 validUntil;
        uint64 revokedAt;
        uint256 replacedBy;
    }

    bytes32 private constant CARD_RECORD = keccak256("@KTM");
    uint64 public constant MIN_VALIDITY = 30 days;
    uint64 public constant MAX_VALIDITY = 4 * 365 days;

    AcademicAnchor public immutable anchor;
    /// Longest time a card may stay valid after the semester behind it was agreed.
    uint64 public maxValidity = 365 days;
    uint256 public totalIssued;
    mapping(uint256 id => Card) private cards;
    /// Card id of a card hash; each hash is issued once.
    mapping(bytes32 cardHash => uint256) public cardOf;
    /// Live (not revoked, not replaced; possibly expired) card per subject and per holder in a program; 0 when none.
    mapping(bytes32 programId => mapping(bytes32 subject => uint256)) public currentBySubject;
    mapping(bytes32 programId => mapping(address holder => uint256)) public currentByHolder;

    event CardIssued(
        uint256 indexed id,
        bytes32 indexed programId,
        address indexed holder,
        bytes32 cardHash,
        bytes32 subject,
        uint32 semesterId,
        uint64 validUntil
    );
    event CardRenewed(uint256 indexed id, bytes32 subject, uint32 semesterId, uint64 validUntil);
    event CardReplaced(uint256 indexed id, uint256 indexed by);
    event CardRevoked(uint256 indexed id, bytes32 reasonHash);
    event MaxValidityChanged(uint64 maxValidity);

    error NotProgramIssuer();
    error AnchorPaused();
    error EmptyCard();
    error CardExists();
    error ZeroHolder();
    error NotAligned();
    error NotInReport();
    error NotEnrolment();
    error BadValidity();
    error UnknownCard();
    error NotLive();
    error AlreadyRevoked();
    error ReasonRequired();
    error BadReplacement();
    error SubjectTaken();
    error OlderSemester();

    constructor(address admin, AcademicAnchor anchor_) {
        _grantRole(DEFAULT_ADMIN_ROLE, admin);
        anchor = anchor_;
    }

    /// Council: how long after its basis semester was agreed a card may stay valid.
    function setMaxValidity(uint64 v) external onlyRole(DEFAULT_ADMIN_ROLE) {
        if (v < MIN_VALIDITY || v > MAX_VALIDITY) revert BadValidity();
        maxValidity = v;
        emit MaxValidityChanged(v);
    }

    /// `enrolment` is one of the student's records in the ALIGNED report of `semesterId`, `proof` its Merkle proof.
    /// `replaces` (0 = none) is a live card of the same program this one supersedes.
    function issue(
        bytes32 programId,
        bytes32 cardHash,
        address holder,
        uint64 validUntil,
        uint32 semesterId,
        AcademicAnchor.Record calldata enrolment,
        bytes32[] calldata proof,
        uint256 replaces
    ) external returns (uint256 id) {
        _writable(programId);
        if (cardHash == bytes32(0)) revert EmptyCard();
        if (cardOf[cardHash] != 0) revert CardExists();
        if (holder == address(0)) revert ZeroHolder();
        bytes32 subject = _checkEnrolment(programId, semesterId, enrolment, proof, validUntil);
        id = ++totalIssued;
        _supersede(programId, subject, holder, replaces, id);
        Card storage c = cards[id];
        c.programId = programId;
        c.cardHash = cardHash;
        c.subject = subject;
        c.holder = holder;
        c.issuer = msg.sender;
        c.semesterId = semesterId;
        // casting to uint64 is safe: block timestamps fit in 64 bits for billions of years
        // forge-lint: disable-next-line(unsafe-typecast)
        c.issuedAt = uint64(block.timestamp);
        c.validUntil = validUntil;
        cardOf[cardHash] = id;
        currentBySubject[programId][subject] = id;
        currentByHolder[programId][holder] = id;
        emit CardIssued(id, programId, holder, cardHash, subject, semesterId, validUntil);
    }

    /// Extends a live card (an expired one too) for a later period, backed by an agreed report of the same or a later
    /// semester. The card hash, holder and issuer stay; the subject follows the new record.
    function renew(uint256 id, uint64 validUntil, uint32 semesterId, AcademicAnchor.Record calldata enrolment, bytes32[] calldata proof)
        external
    {
        Card storage c = cards[id];
        if (c.issuedAt == 0) revert UnknownCard();
        _writable(c.programId);
        if (c.revokedAt != 0 || c.replacedBy != 0) revert NotLive();
        if (semesterId < c.semesterId) revert OlderSemester();
        if (validUntil <= c.validUntil) revert BadValidity();
        bytes32 subject = _checkEnrolment(c.programId, semesterId, enrolment, proof, validUntil);
        if (subject != c.subject) {
            if (currentBySubject[c.programId][subject] != 0) revert SubjectTaken();
            delete currentBySubject[c.programId][c.subject];
            currentBySubject[c.programId][subject] = id;
            c.subject = subject;
        }
        c.semesterId = semesterId;
        c.validUntil = validUntil;
        emit CardRenewed(id, subject, semesterId, validUntil);
    }

    /// Only the program's current campus key; the card stays on record, marked revoked with the reason's hash.
    function revoke(uint256 id, bytes32 reasonHash) external {
        Card storage c = cards[id];
        if (c.issuedAt == 0) revert UnknownCard();
        _writable(c.programId);
        if (reasonHash == bytes32(0)) revert ReasonRequired();
        if (c.revokedAt != 0) revert AlreadyRevoked();
        // forge-lint: disable-next-line(unsafe-typecast)
        c.revokedAt = uint64(block.timestamp);
        c.reasonHash = reasonHash;
        _release(id, c);
        emit CardRevoked(id, reasonHash);
    }

    function card(uint256 id) external view returns (Card memory) {
        return cards[id];
    }

    /// What a verifier shows: revoked beats replaced beats expired.
    function state(uint256 id) public view returns (State) {
        Card storage c = cards[id];
        if (c.issuedAt == 0) return State.NONE;
        if (c.revokedAt != 0) return State.REVOKED;
        if (c.replacedBy != 0) return State.REPLACED;
        // validity is counted in days and months; a few seconds of validator drift don't matter
        // forge-lint: disable-next-line(block-timestamp)
        if (block.timestamp > c.validUntil) return State.EXPIRED;
        return State.ACTIVE;
    }

    /// Marks `replaces` (checked to be a live card of the program) and any live card of the same subject or holder as
    /// replaced by the new card `by`.
    function _supersede(bytes32 programId, bytes32 subject, address holder, uint256 replaces, uint256 by) private {
        if (replaces != 0) {
            Card storage old = cards[replaces];
            if (old.programId != programId || old.revokedAt != 0 || old.replacedBy != 0) revert BadReplacement();
            _replace(replaces, by);
        }
        uint256 bySubject = currentBySubject[programId][subject];
        if (bySubject != 0) _replace(bySubject, by);
        uint256 byHolder = currentByHolder[programId][holder];
        if (byHolder != 0) _replace(byHolder, by);
    }

    function _replace(uint256 oldId, uint256 by) private {
        Card storage old = cards[oldId];
        old.replacedBy = by;
        _release(oldId, old);
        emit CardReplaced(oldId, by);
    }

    /// Frees the live-card slots this card still holds.
    function _release(uint256 id, Card storage c) private {
        if (currentBySubject[c.programId][c.subject] == id) delete currentBySubject[c.programId][c.subject];
        if (currentByHolder[c.programId][c.holder] == id) delete currentByHolder[c.programId][c.holder];
    }

    /// ALIGNED semester + the student's reserved KTM record in it + a validity no later than `maxValidity` after that semester was
    /// agreed. Returns the record's salted NIM hash.
    function _checkEnrolment(
        bytes32 programId,
        uint32 semesterId,
        AcademicAnchor.Record calldata enrolment,
        bytes32[] calldata proof,
        uint64 validUntil
    ) private view returns (bytes32) {
        (AcademicAnchor.Status s,) = anchor.status(programId, semesterId);
        if (s != AcademicAnchor.Status.ALIGNED) revert NotAligned();
        if (keccak256(bytes(enrolment.courseCode)) != CARD_RECORD) revert NotEnrolment();
        if (!anchor.verifyRecord(programId, semesterId, enrolment, proof)) revert NotInReport();
        // forge-lint: disable-next-line(block-timestamp)
        if (validUntil <= block.timestamp || validUntil > agreedAt(programId, semesterId) + maxValidity) revert BadValidity();
        return enrolment.nimHash;
    }

    /// When the semester's current agreement was reached: the later of the two sides' latest reveals.
    function agreedAt(bytes32 programId, uint32 semesterId) public view returns (uint64 at) {
        (AcademicAnchor.Entry[] memory a, AcademicAnchor.Entry[] memory b) = anchor.history(programId, semesterId);
        if (a.length > 0) at = a[a.length - 1].timestamp;
        if (b.length > 0 && b[b.length - 1].timestamp > at) at = b[b.length - 1].timestamp;
    }

    function _writable(bytes32 programId) private view {
        if (anchor.paused()) revert AnchorPaused();
        if (msg.sender != anchor.programIssuer(programId)) revert NotProgramIssuer();
    }
}
