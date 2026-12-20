// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// Council that holds the admin role of every ELISE contract: nothing (re-registering a campus key, granting the
/// PDDikti role, onboarding a bank) changes except through a public, timelocked proposal.
///
/// A proposal (target + calldata) executes only when it has approvals from at least `requiredGov`
/// government members (e.g. Kemdikti, LLDIKTI, INA Digital) AND `requiredCampus` campus members
/// (e.g. PTN and PTS representatives), and only after `delay` seconds have passed since it reached
/// that threshold. The queue is public, so the affected campus can object during the timelock:
/// any approver may withdraw, and the proposal stops being executable if the threshold is lost.
///
/// Two configurations are supported: a multi-party council (e.g. ≥2 government + ≥1 campus), or a single
/// government superadmin (requiredGov = 1, requiredCampus = 0, no campus members). In the second, one key decides,
/// but every decision is still announced on-chain with its reason hash and only takes effect after the timelock.
///
/// Approvals are tallied against current membership at every check, so removing a member also
/// removes the weight of their past approvals.
///
/// Timelock floor: `minDelay` is fixed at deployment and `delay` can never go below it, not even through the
/// council's own `setDelay` proposal, so a captured council can't shorten the objection window first and push a
/// change through quickly afterwards. Production deployments (contracts/script/Deploy.s.sol, `COUNCIL_MIN_DELAY`,
/// default 7 days) use 7 days; the local demo sets the floor to its short demo timelock (120 s) so it stays usable.
contract GovernanceCouncil {
    enum Group {
        None,
        Government,
        Campus
    }

    enum State {
        Pending, // below threshold
        Queued, // threshold met, timelock running
        Ready, // threshold met, timelock over
        Executed,
        Cancelled
    }

    struct Proposal {
        address target;
        bytes data;
        bytes32 descriptionHash;
        address proposer;
        uint64 eta; // 0 while below threshold
        bool executed;
        bool cancelled;
    }

    mapping(address member => Group) public groupOf;
    uint8 public governmentMembers;
    uint8 public campusMembers;
    uint8 public requiredGov;
    uint8 public requiredCampus;
    uint64 public delay;
    /// Lowest `delay` this council accepts, set once at deployment.
    uint64 public immutable minDelay;
    /// Upper bound so a bad proposal can't freeze the council behind an endless timelock.
    uint64 public constant MAX_DELAY = 90 days;

    Proposal[] private proposals;
    mapping(uint256 id => address[]) private approvers;
    mapping(uint256 id => mapping(address member => bool)) public approved;

    event MemberAdded(address indexed member, Group group);
    event MemberRemoved(address indexed member, Group group);
    event ThresholdsChanged(uint8 requiredGov, uint8 requiredCampus);
    event DelayChanged(uint64 delay);
    event Proposed(uint256 indexed id, address indexed proposer, address indexed target, bytes data, bytes32 descriptionHash);
    event Approved(uint256 indexed id, address indexed member);
    event ApprovalRevoked(uint256 indexed id, address indexed member);
    event Queued(uint256 indexed id, uint64 eta);
    event Unqueued(uint256 indexed id);
    event Executed(uint256 indexed id);
    event Cancelled(uint256 indexed id);

    error NotMember();
    error OnlyCouncil();
    error BadMember();
    error BadThresholds();
    error BadDelay();
    error UnknownProposal();
    error NotActive();
    error AlreadyApproved();
    error NotApproved();
    error NotReady();
    error NotProposer();
    error CallFailed(bytes reason);

    modifier onlyMember() {
        if (groupOf[msg.sender] == Group.None) revert NotMember();
        _;
    }

    /// Membership, thresholds and delay change only through the council's own proposals.
    modifier onlyCouncil() {
        if (msg.sender != address(this)) revert OnlyCouncil();
        _;
    }

    constructor(
        address[] memory government,
        address[] memory campus,
        uint8 requiredGov_,
        uint8 requiredCampus_,
        uint64 delay_,
        uint64 minDelay_
    ) {
        if (minDelay_ > MAX_DELAY) revert BadDelay();
        minDelay = minDelay_;
        for (uint256 i; i < government.length; i++) {
            _addMember(government[i], Group.Government);
        }
        for (uint256 i; i < campus.length; i++) {
            _addMember(campus[i], Group.Campus);
        }
        _setThresholds(requiredGov_, requiredCampus_);
        _setDelay(delay_);
    }

    // ---- proposals ----

    /// The proposer's approval is counted immediately.
    function propose(address target, bytes calldata data, bytes32 descriptionHash) external onlyMember returns (uint256 id) {
        if (target == address(0)) revert BadMember();
        id = proposals.length;
        proposals.push(Proposal(target, data, descriptionHash, msg.sender, 0, false, false));
        emit Proposed(id, msg.sender, target, data, descriptionHash);
        _approve(id);
    }

    function approve(uint256 id) external onlyMember {
        _active(id);
        _approve(id);
    }

    /// Withdraw an approval before execution, e.g. to object during the timelock.
    function revokeApproval(uint256 id) external onlyMember {
        _active(id);
        if (!approved[id][msg.sender]) revert NotApproved();
        approved[id][msg.sender] = false;
        emit ApprovalRevoked(id, msg.sender);
        _syncQueue(id);
    }

    /// Anyone may execute once the threshold still holds and the timelock is over.
    function execute(uint256 id) external returns (bytes memory result) {
        if (state(id) != State.Ready) revert NotReady();
        Proposal storage p = proposals[id];
        p.executed = true;
        emit Executed(id);
        bool ok;
        (ok, result) = p.target.call(p.data);
        if (!ok) revert CallFailed(result);
    }

    function cancel(uint256 id) external {
        _active(id);
        if (msg.sender != proposals[id].proposer) revert NotProposer();
        proposals[id].cancelled = true;
        emit Cancelled(id);
    }

    // ---- views ----

    function proposalCount() external view returns (uint256) {
        return proposals.length;
    }

    function proposal(uint256 id) external view returns (Proposal memory) {
        _exists(id);
        return proposals[id];
    }

    /// Current approvals that still count (approver is still a member of that group).
    function tally(uint256 id) public view returns (uint8 gov, uint8 campus) {
        _exists(id);
        address[] storage list = approvers[id];
        for (uint256 i; i < list.length; i++) {
            if (!approved[id][list[i]]) continue;
            Group g = groupOf[list[i]];
            if (g == Group.Government) gov++;
            else if (g == Group.Campus) campus++;
        }
    }

    function state(uint256 id) public view returns (State) {
        _exists(id);
        Proposal storage p = proposals[id];
        if (p.executed) return State.Executed;
        if (p.cancelled) return State.Cancelled;
        if (p.eta == 0 || !_meetsThreshold(id)) return State.Pending;
        return block.timestamp >= p.eta ? State.Ready : State.Queued;
    }

    // ---- self-administration (only via executed proposals) ----

    function addMember(address member, Group group) external onlyCouncil {
        _addMember(member, group);
        _checkThresholds(requiredGov, requiredCampus);
    }

    function removeMember(address member) external onlyCouncil {
        Group g = groupOf[member];
        if (g == Group.None) revert BadMember();
        groupOf[member] = Group.None;
        if (g == Group.Government) governmentMembers--;
        else campusMembers--;
        emit MemberRemoved(member, g);
        _checkThresholds(requiredGov, requiredCampus);
    }

    function setThresholds(uint8 requiredGov_, uint8 requiredCampus_) external onlyCouncil {
        _setThresholds(requiredGov_, requiredCampus_);
    }

    function setDelay(uint64 delay_) external onlyCouncil {
        _setDelay(delay_);
    }

    // ---- internals ----

    function _approve(uint256 id) private {
        if (approved[id][msg.sender]) revert AlreadyApproved();
        approved[id][msg.sender] = true;
        approvers[id].push(msg.sender);
        emit Approved(id, msg.sender);
        _syncQueue(id);
    }

    /// Start the timelock when the threshold is first met; stop it if the threshold is lost.
    function _syncQueue(uint256 id) private {
        Proposal storage p = proposals[id];
        bool meets = _meetsThreshold(id);
        if (meets && p.eta == 0) {
            p.eta = uint64(block.timestamp) + delay;
            emit Queued(id, p.eta);
        } else if (!meets && p.eta != 0) {
            p.eta = 0;
            emit Unqueued(id);
        }
    }

    function _meetsThreshold(uint256 id) private view returns (bool) {
        (uint8 gov, uint8 campus) = tally(id);
        return gov >= requiredGov && campus >= requiredCampus;
    }

    function _active(uint256 id) private view {
        _exists(id);
        Proposal storage p = proposals[id];
        if (p.executed || p.cancelled) revert NotActive();
    }

    function _exists(uint256 id) private view {
        if (id >= proposals.length) revert UnknownProposal();
    }

    function _addMember(address member, Group group) private {
        if (member == address(0) || member == address(this) || group == Group.None || groupOf[member] != Group.None) revert BadMember();
        groupOf[member] = group;
        if (group == Group.Government) governmentMembers++;
        else campusMembers++;
        emit MemberAdded(member, group);
    }

    function _setDelay(uint64 delay_) private {
        if (delay_ < minDelay || delay_ > MAX_DELAY) revert BadDelay();
        delay = delay_;
        emit DelayChanged(delay_);
    }

    function _setThresholds(uint8 requiredGov_, uint8 requiredCampus_) private {
        _checkThresholds(requiredGov_, requiredCampus_);
        requiredGov = requiredGov_;
        requiredCampus = requiredCampus_;
        emit ThresholdsChanged(requiredGov_, requiredCampus_);
    }

    /// At least one government approval is always needed (a campus group alone never decides), campus approvals may be
    /// zero (single-superadmin configuration), and the threshold must stay reachable.
    function _checkThresholds(uint8 gov, uint8 campus) private view {
        if (gov == 0 || gov > governmentMembers || campus > campusMembers) revert BadThresholds();
    }
}
