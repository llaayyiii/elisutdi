// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {AccessControl} from "@openzeppelin/contracts/access/AccessControl.sol";
import {MerkleProof} from "@openzeppelin/contracts/utils/cryptography/MerkleProof.sol";

/// Dual attestation of semester reports: the campus key registered for a program and PDDikti
/// (AUTHORITY) each submit the Merkle root of the same dataset, and the contract decides the status.
/// Revealed entries are append-only; the latest revealed entry on each side defines status.
///
/// Commit-reveal: each side first submits a seal, keccak256(root, count, salt, sender, program, semester),
/// and roots can only be revealed once BOTH seals of the round are in. So PDDikti can't copy the campus
/// root off the chain instead of recomputing it from Neo Feeder, and neither side can adjust its answer
/// after seeing the other's. A seal names its sender, so one side's seal is useless to the other.
/// A campus submission that isn't matched yet (an open round) already counts as DISCREPANCY when an
/// earlier report exists, so a revision is visible the moment it is sealed.
///
/// Seals are final once a root is public: `attestRoot` reverts with `RoundRevealing` as soon as EITHER side has
/// revealed in the round. Otherwise PDDikti could wait for the campus reveal, re-seal the campus root with a
/// reason and reveal it, reaching ALIGNED without computing anything itself. The symmetric case is the campus
/// after PDDikti revealed: it can't touch its seal in the running round either; its only move is `commitRoot`,
/// which opens a NEW round (a revision with a reason hash, kept in the history) and clears PDDikti's seal, so
/// PDDikti has to seal again from its own Feeder data before anything is revealed. Copying PDDikti's root that
/// way gains the campus nothing it could not get by fixing its report, and the revision stays on record.
/// A side that sealed a wrong root and sees the other reveal first can only reveal it (DISCREPANCY) or leave
/// the round open; the campus then opens a new round with a reason.
///
/// Roles:
/// - DEFAULT_ADMIN_ROLE: the GovernanceCouncil after deployment. Registers programs, rotates
///   campus keys, grants AUTHORITY/GUARDIAN, unpauses. It can never write roots or edit history.
/// - AUTHORITY: PDDikti's attester key. Never the same address as a campus key (`RoleConflict`): one key on both
///   sides would turn dual attestation into a single party agreeing with itself. Enforced both ways, in
///   `registerProgram`/`rotateIssuer` and when AUTHORITY is granted.
/// - GUARDIAN: may only pause (emergency stop for a leaked key). A guardian pause ends on its own after
///   `pauseWindow` (default 14 days, longer than the council's 7-day timelock so a key rotation can land
///   while paused), and each guardian can pause once per cooldown, so a rogue guardian can't keep the system
///   down; the council can end or extend a pause and revoke the role.
/// Stuck rounds: the council sets `roundDeadline` (default 30 days). `roundProgress` tells monitors whether
/// the current round has run past it and which side still owes its seal or reveal. It is informational
/// only: status, seals and reveals behave the same before and after the deadline.
///
/// DiplomaSBT and PaymentLedger read `programIssuer` and `paused()` from here, so rotating a key
/// or pausing takes effect across all ELISE contracts at once.
contract AcademicAnchor is AccessControl {
    bytes32 public constant AUTHORITY = keccak256("AUTHORITY");
    bytes32 public constant GUARDIAN = keccak256("GUARDIAN");

    enum Status {
        PENDING,
        ALIGNED,
        DISCREPANCY
    }

    /// One reported grade, in the canonical encoding of packages/hashing.
    struct Record {
        bytes32 nimHash; // keccak256(abi.encode(nim, salt))
        string courseCode;
        uint8 credits;
        string letterGrade;
        uint16 scoreX100;
        uint32 version;
    }

    struct Entry {
        bytes32 root;
        uint32 count;
        uint64 timestamp;
        bytes32 reasonHash;
    }

    /// The current attestation round of a program/semester. A campus commit opens a new round.
    struct Round {
        bytes32 issuerSeal;
        bytes32 authoritySeal;
        bytes32 issuerReason;
        bytes32 authorityReason;
        uint64 openedAt;
        bool issuerRevealed;
        bool authorityRevealed;
    }

    /// Campus key allowed to report for a program; address(0) while suspended.
    mapping(bytes32 programId => address) public programIssuer;
    mapping(bytes32 programId => bool) public isProgram;
    /// Number of programs an address is currently the campus key of (0: not an issuer).
    mapping(address issuer => uint256) public issuerPrograms;
    mapping(bytes32 => mapping(uint32 => Entry[])) private issuerEntries;
    mapping(bytes32 => mapping(uint32 => Entry[])) private authorityEntries;
    mapping(bytes32 => mapping(uint32 => Status)) private lastStatus;
    mapping(bytes32 => mapping(uint32 => Round)) private rounds;
    /// Root that proofs verify against: the last root both sides agreed on.
    mapping(bytes32 => mapping(uint32 => bytes32)) public alignedRoot;

    uint64 public constant MIN_PAUSE_WINDOW = 1 hours;
    uint64 public constant MAX_PAUSE = 90 days;
    /// Writes are stopped while block.timestamp < pausedUntil.
    uint64 public pausedUntil;
    uint64 public pauseWindow = 14 days;
    /// Earliest time each guardian may pause again (one pause per window + cooldown).
    mapping(address guardian => uint64) public guardianReadyAt;

    /// Who still has to act in the current round.
    enum Waiting {
        NONE, // no open round, or both sides revealed
        CAMPUS, // PDDikti revealed, the campus hasn't
        AUTHORITY, // the campus sealed (or revealed) and PDDikti hasn't sealed (or revealed)
        BOTH // both sealed, neither revealed
    }

    uint64 public constant MIN_ROUND_DEADLINE = 1 days;
    uint64 public constant MAX_ROUND_DEADLINE = 180 days;
    /// Time a round may stay open, counted from the campus commit, before it shows as overdue.
    uint64 public roundDeadline = 30 days;

    event ProgramRegistered(bytes32 indexed programId, address indexed issuer);
    event IssuerRotated(bytes32 indexed programId, address indexed previous, address indexed next);
    event RootCommitted(bytes32 indexed programId, uint32 indexed semesterId, bytes32 seal, bytes32 reasonHash);
    event RootAttested(bytes32 indexed programId, uint32 indexed semesterId, bytes32 seal, bytes32 reasonHash);
    event RootRevealed(
        bytes32 indexed programId,
        uint32 indexed semesterId,
        bool indexed byAuthority,
        bytes32 root,
        uint32 count,
        bytes32 reasonHash,
        uint256 revision
    );
    event StatusChanged(bytes32 indexed programId, uint32 indexed semesterId, Status status);
    event Paused(address indexed by, uint64 until);
    event Unpaused(address indexed by);
    event PauseWindowChanged(uint64 window);
    event RoundDeadlineChanged(uint64 deadline);

    error NotProgramIssuer();
    error EmptyRoot();
    error EmptySeal();
    error NoOpenRound();
    error NotSealedByBoth();
    error BadReveal();
    error AlreadyRevealed();
    error RoundRevealing();
    error ReasonRequired();
    error ZeroAddress();
    error ProgramExists();
    error UnknownProgram();
    error EnforcedPause();
    error GuardianCoolingDown();
    error BadPause();
    error BadDeadline();
    error RoleConflict();

    modifier whenNotPaused() {
        if (paused()) revert EnforcedPause();
        _;
    }

    constructor(address admin) {
        if (admin == address(0)) revert ZeroAddress();
        _grantRole(DEFAULT_ADMIN_ROLE, admin);
    }

    // ---- governance ----

    /// Write-once: an existing program's key can only change through `rotateIssuer`.
    function registerProgram(bytes32 programId, address issuer) external onlyRole(DEFAULT_ADMIN_ROLE) {
        if (issuer == address(0)) revert ZeroAddress();
        if (isProgram[programId]) revert ProgramExists();
        if (hasRole(AUTHORITY, issuer)) revert RoleConflict();
        isProgram[programId] = true;
        programIssuer[programId] = issuer;
        issuerPrograms[issuer]++;
        emit ProgramRegistered(programId, issuer);
    }

    /// Replace a campus key (lost or leaked), or suspend the program with address(0).
    /// The old key immediately loses commit, mint, revoke and booking rights.
    function rotateIssuer(bytes32 programId, address next) external onlyRole(DEFAULT_ADMIN_ROLE) {
        if (!isProgram[programId]) revert UnknownProgram();
        if (next != address(0) && hasRole(AUTHORITY, next)) revert RoleConflict();
        address previous = programIssuer[programId];
        if (previous != address(0)) issuerPrograms[previous]--;
        if (next != address(0)) issuerPrograms[next]++;
        programIssuer[programId] = next;
        emit IssuerRotated(programId, previous, next);
    }

    /// Guardian emergency stop for `pauseWindow`. The same guardian can pause again only a full window
    /// after this pause would end.
    function pause() external onlyRole(GUARDIAN) {
        if (block.timestamp < guardianReadyAt[msg.sender]) revert GuardianCoolingDown();
        uint64 until = uint64(block.timestamp) + pauseWindow;
        if (until > pausedUntil) pausedUntil = until; // never shortens a longer council pause
        guardianReadyAt[msg.sender] = until + pauseWindow;
        emit Paused(msg.sender, pausedUntil);
    }

    /// Council: stop (or keep stopping) writes until `until`, e.g. to cover a long incident.
    function pauseUntil(uint64 until) external onlyRole(DEFAULT_ADMIN_ROLE) {
        if (until <= block.timestamp || until > block.timestamp + MAX_PAUSE) revert BadPause();
        pausedUntil = until;
        emit Paused(msg.sender, until);
    }

    function unpause() external onlyRole(DEFAULT_ADMIN_ROLE) {
        pausedUntil = 0;
        emit Unpaused(msg.sender);
    }

    function setPauseWindow(uint64 window) external onlyRole(DEFAULT_ADMIN_ROLE) {
        if (window < MIN_PAUSE_WINDOW || window > MAX_PAUSE) revert BadPause();
        pauseWindow = window;
        emit PauseWindowChanged(window);
    }

    /// Applies to rounds already open as well, since `roundProgress` reads it at call time.
    function setRoundDeadline(uint64 deadline) external onlyRole(DEFAULT_ADMIN_ROLE) {
        if (deadline < MIN_ROUND_DEADLINE || deadline > MAX_ROUND_DEADLINE) revert BadDeadline();
        roundDeadline = deadline;
        emit RoundDeadlineChanged(deadline);
    }

    /// AUTHORITY can't go to an address that is a campus key of any program (see the role notes above).
    function _grantRole(bytes32 role, address account) internal override returns (bool) {
        if (role == AUTHORITY && issuerPrograms[account] > 0) revert RoleConflict();
        return super._grantRole(role, account);
    }

    function paused() public view returns (bool) {
        return block.timestamp < pausedUntil;
    }

    // ---- dual attestation (commit-reveal) ----

    /// The seal a side submits before revealing; `sealer` is the address that will reveal it.
    function sealOf(bytes32 root, uint32 count, bytes32 salt, address sealer, bytes32 programId, uint32 semesterId)
        public
        pure
        returns (bytes32)
    {
        return keccak256(abi.encode(root, count, salt, sealer, programId, semesterId));
    }

    /// Campus side: opens a new round with its seal. Every submission after the first is a revision and
    /// must carry a reason hash; PDDikti has to seal again for the new round.
    function commitRoot(bytes32 programId, uint32 semesterId, bytes32 seal, bytes32 reasonHash) external whenNotPaused {
        if (msg.sender != programIssuer[programId]) revert NotProgramIssuer();
        if (seal == bytes32(0)) revert EmptySeal();
        Round storage r = rounds[programId][semesterId];
        bool revision = issuerEntries[programId][semesterId].length > 0 || r.issuerSeal != bytes32(0);
        if (revision && reasonHash == bytes32(0)) revert ReasonRequired();
        rounds[programId][semesterId] = Round(seal, bytes32(0), reasonHash, bytes32(0), uint64(block.timestamp), false, false);
        emit RootCommitted(programId, semesterId, seal, reasonHash);
        _refresh(programId, semesterId);
    }

    /// PDDikti side: seals its own root for the campus's open round. Like the campus, any seal after its
    /// first ever (a re-attestation, or replacing a seal before anyone revealed) must say why. Once either
    /// side has revealed in the round the seal is final (`RoundRevealing`), so a revealed campus root can't be
    /// copied into a fresh PDDikti seal.
    function attestRoot(bytes32 programId, uint32 semesterId, bytes32 seal, bytes32 reasonHash) external onlyRole(AUTHORITY) whenNotPaused {
        if (!isProgram[programId]) revert UnknownProgram();
        if (seal == bytes32(0)) revert EmptySeal();
        Round storage r = rounds[programId][semesterId];
        if (r.issuerSeal == bytes32(0)) revert NoOpenRound();
        if (r.issuerRevealed || r.authorityRevealed) revert RoundRevealing();
        bool again = authorityEntries[programId][semesterId].length > 0 || r.authoritySeal != bytes32(0);
        if (again && reasonHash == bytes32(0)) revert ReasonRequired();
        r.authoritySeal = seal;
        r.authorityReason = reasonHash;
        emit RootAttested(programId, semesterId, seal, reasonHash);
    }

    /// Either side opens its own seal, only once both seals of the round are in.
    function reveal(bytes32 programId, uint32 semesterId, bytes32 root, uint32 count, bytes32 salt) external whenNotPaused {
        Round storage r = rounds[programId][semesterId];
        if (r.issuerSeal == bytes32(0) || r.authoritySeal == bytes32(0)) revert NotSealedByBoth();
        if (root == bytes32(0)) revert EmptyRoot();
        bytes32 expected = sealOf(root, count, salt, msg.sender, programId, semesterId);
        if (msg.sender == programIssuer[programId] && expected == r.issuerSeal) {
            if (r.issuerRevealed) revert AlreadyRevealed();
            r.issuerRevealed = true;
            _append(issuerEntries[programId][semesterId], programId, semesterId, false, root, count, r.issuerReason);
        } else if (hasRole(AUTHORITY, msg.sender) && expected == r.authoritySeal) {
            if (r.authorityRevealed) revert AlreadyRevealed();
            r.authorityRevealed = true;
            _append(authorityEntries[programId][semesterId], programId, semesterId, true, root, count, r.authorityReason);
        } else {
            revert BadReveal();
        }
        _refresh(programId, semesterId);
    }

    function _append(
        Entry[] storage entries,
        bytes32 programId,
        uint32 semesterId,
        bool byAuthority,
        bytes32 root,
        uint32 count,
        bytes32 reason
    ) private {
        entries.push(Entry(root, count, uint64(block.timestamp), reason));
        emit RootRevealed(programId, semesterId, byAuthority, root, count, reason, entries.length - 1);
    }

    /// The current round (seals, reasons, who has revealed), for monitoring stuck or pending rounds.
    function round(bytes32 programId, uint32 semesterId) external view returns (Round memory) {
        return rounds[programId][semesterId];
    }

    /// Whether the current round is past `roundDeadline` and who it is waiting on. `dueAt` is 0 when no
    /// round is open or the round is complete; `overdue` is only ever true while someone still has to act.
    function roundProgress(bytes32 programId, uint32 semesterId) external view returns (bool overdue, Waiting waitingOn, uint64 dueAt) {
        Round storage r = rounds[programId][semesterId];
        if (r.issuerSeal == bytes32(0) || (r.issuerRevealed && r.authorityRevealed)) return (false, Waiting.NONE, 0);
        if (r.authoritySeal == bytes32(0) || r.issuerRevealed) waitingOn = Waiting.AUTHORITY;
        else if (r.authorityRevealed) waitingOn = Waiting.CAMPUS;
        else waitingOn = Waiting.BOTH;
        dueAt = r.openedAt + roundDeadline;
        // a day-scale deadline: validator timestamp drift of a few seconds doesn't matter here
        // forge-lint: disable-next-line(block-timestamp)
        overdue = block.timestamp > dueAt;
    }

    /// countDiff = issuer count - authority count of the latest revealed entries (0 while PENDING).
    /// An open round (a campus submission not yet matched by both reveals) is DISCREPANCY once an
    /// earlier report exists, and PENDING before the first report is agreed.
    function status(bytes32 programId, uint32 semesterId) public view returns (Status, int256 countDiff) {
        Entry[] storage a = issuerEntries[programId][semesterId];
        Entry[] storage b = authorityEntries[programId][semesterId];
        if (a.length == 0 || b.length == 0) return (Status.PENDING, 0);
        Entry storage x = a[a.length - 1];
        Entry storage y = b[b.length - 1];
        countDiff = int256(uint256(x.count)) - int256(uint256(y.count));
        Round storage r = rounds[programId][semesterId];
        bool open = !(r.issuerRevealed && r.authorityRevealed);
        bool same = x.root == y.root && x.count == y.count;
        return (same && !open ? Status.ALIGNED : Status.DISCREPANCY, countDiff);
    }

    function history(bytes32 programId, uint32 semesterId) external view returns (Entry[] memory issuer, Entry[] memory authority) {
        return (issuerEntries[programId][semesterId], authorityEntries[programId][semesterId]);
    }

    /// `leaf` is the StandardMerkleTree leaf: keccak256(bytes.concat(keccak256(abi.encode(fields)))).
    /// The caller must compute it from the record's fields: like any Merkle check, this also accepts
    /// an internal node with a shorter proof. Contracts should use `verifyRecord` instead.
    function verify(bytes32 programId, uint32 semesterId, bytes32 leaf, bytes32[] calldata proof) public view returns (bool) {
        bytes32 root = alignedRoot[programId][semesterId];
        return root != bytes32(0) && MerkleProof.verifyCalldata(proof, root, leaf);
    }

    /// Builds the leaf on-chain from the record's fields, so only a real reported grade can pass.
    function verifyRecord(bytes32 programId, uint32 semesterId, Record calldata r, bytes32[] calldata proof) external view returns (bool) {
        return verify(programId, semesterId, leafOf(r), proof);
    }

    /// Same as packages/hashing leafHash.
    function leafOf(Record calldata r) public pure returns (bytes32) {
        return keccak256(bytes.concat(keccak256(abi.encode(r.nimHash, r.courseCode, r.credits, r.letterGrade, r.scoreX100, r.version))));
    }

    function _refresh(bytes32 programId, uint32 semesterId) private {
        (Status s,) = status(programId, semesterId);
        if (s == Status.ALIGNED) {
            Entry[] storage a = issuerEntries[programId][semesterId];
            alignedRoot[programId][semesterId] = a[a.length - 1].root;
        }
        if (s != lastStatus[programId][semesterId]) {
            lastStatus[programId][semesterId] = s;
            emit StatusChanged(programId, semesterId, s);
        }
    }
}
