// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {AccessControl} from "@openzeppelin/contracts/access/AccessControl.sol";
import {ERC721} from "@openzeppelin/contracts/token/ERC721/ERC721.sol";
import {AcademicAnchor} from "./AcademicAnchor.sol";

/// Non-transferable diploma (ERC-721 + ERC-5192). Only the program's current campus key
/// (AcademicAnchor.programIssuer) can mint, only once that semester is ALIGNED, and never while
/// the anchor is paused. Rotating a campus key in AcademicAnchor stops the old key here too.
///
/// Minting is bound to the reported data: the campus must present the student's graduation record
/// (courseCode "YUDISIUM", letterGrade "LULUS") with a Merkle proof against that semester's ALIGNED root.
/// So a diploma can only exist for someone both the campus and PDDikti agreed graduated, whatever key
/// holder runs the mint. The record's salted NIM hash becomes the credential's `subject`, and the minting
/// key is stored as `issuer` so verifiers can check the VC signature against the key that actually issued it.
///
/// Each VC hash can be minted once; one active diploma per holder and per subject in a program.
/// Revocation is recorded with a reason, never burned.
contract DiplomaSBT is ERC721, AccessControl {
    struct Credential {
        bytes32 credentialHash;
        bytes32 programId;
        bytes32 sourceRoot;
        bytes32 reasonHash;
        bytes32 subject; // nimHash of the graduation record (salted, reveals nothing on its own)
        address issuer; // campus key that minted
        uint32 semesterId;
        bool revoked;
    }

    bytes32 private constant YUDISIUM = keccak256("YUDISIUM");
    bytes32 private constant LULUS = keccak256("LULUS");

    AcademicAnchor public immutable anchor;
    uint256 public totalMinted;
    mapping(uint256 tokenId => Credential) private credentials;
    mapping(bytes32 credentialHash => bool) public credentialUsed;
    /// Active (unrevoked) diploma per holder and program; 0 when none.
    mapping(address holder => mapping(bytes32 programId => uint256)) public activeDiploma;
    /// Active diploma per graduation subject (salted NIM hash) and program; 0 when none.
    mapping(bytes32 programId => mapping(bytes32 subject => uint256)) public activeBySubject;

    /// ERC-5192
    event Locked(uint256 tokenId);
    event DiplomaMinted(
        uint256 indexed tokenId,
        address indexed holder,
        bytes32 indexed programId,
        uint32 semesterId,
        bytes32 credentialHash,
        bytes32 sourceRoot
    );
    event DiplomaRevoked(uint256 indexed tokenId, bytes32 reasonHash);

    error NotProgramIssuer();
    error NotAligned();
    error Soulbound();
    error AlreadyRevoked();
    error AnchorPaused();
    error EmptyCredential();
    error CredentialUsed();
    error AlreadyHasDiploma();
    error NotGraduation();
    error NotInReport();

    constructor(address admin, AcademicAnchor anchor_) ERC721("ELISE Diploma", "ELISE") {
        _grantRole(DEFAULT_ADMIN_ROLE, admin);
        anchor = anchor_;
    }

    /// `graduation` is the student's YUDISIUM record in the semester report; `proof` proves it against
    /// that semester's ALIGNED root.
    function mint(
        address holder,
        bytes32 credentialHash,
        bytes32 programId,
        uint32 semesterId,
        AcademicAnchor.Record calldata graduation,
        bytes32[] calldata proof
    ) external returns (uint256 tokenId) {
        _onlyActiveIssuer(programId);
        if (credentialHash == bytes32(0)) revert EmptyCredential();
        if (credentialUsed[credentialHash]) revert CredentialUsed();
        if (activeDiploma[holder][programId] != 0) revert AlreadyHasDiploma();
        bytes32 subject = _checkGraduation(programId, semesterId, graduation, proof);
        if (activeBySubject[programId][subject] != 0) revert AlreadyHasDiploma();
        tokenId = ++totalMinted;
        bytes32 root = anchor.alignedRoot(programId, semesterId);
        credentials[tokenId] = Credential(credentialHash, programId, root, bytes32(0), subject, msg.sender, semesterId, false);
        credentialUsed[credentialHash] = true;
        activeDiploma[holder][programId] = tokenId;
        activeBySubject[programId][subject] = tokenId;
        // plain _mint: no receiver callback, so nothing can re-enter or reorder these events, and a
        // soulbound token never needs to be pulled out of a contract wallet anyway
        _mint(holder, tokenId);
        emit Locked(tokenId);
        emit DiplomaMinted(tokenId, holder, programId, semesterId, credentialHash, root);
    }

    function revoke(uint256 tokenId, bytes32 reasonHash) external {
        address holder = _requireOwned(tokenId);
        Credential storage c = credentials[tokenId];
        _onlyActiveIssuer(c.programId);
        if (c.revoked) revert AlreadyRevoked();
        c.revoked = true;
        c.reasonHash = reasonHash;
        delete activeDiploma[holder][c.programId];
        delete activeBySubject[c.programId][c.subject];
        emit DiplomaRevoked(tokenId, reasonHash);
    }

    function credential(uint256 tokenId) external view returns (Credential memory) {
        _requireOwned(tokenId);
        return credentials[tokenId];
    }

    /// ERC-5192: every token is locked forever.
    function locked(uint256 tokenId) external view returns (bool) {
        _requireOwned(tokenId);
        return true;
    }

    function approve(address, uint256) public pure override {
        revert Soulbound();
    }

    function setApprovalForAll(address, bool) public pure override {
        revert Soulbound();
    }

    /// Only minting (from == 0) moves tokens.
    function _update(address to, uint256 tokenId, address auth) internal override returns (address from) {
        from = _ownerOf(tokenId);
        if (from != address(0)) revert Soulbound();
        return super._update(to, tokenId, auth);
    }

    /// ALIGNED semester + a real YUDISIUM/LULUS record in it. Returns the record's salted NIM hash.
    function _checkGraduation(bytes32 programId, uint32 semesterId, AcademicAnchor.Record calldata graduation, bytes32[] calldata proof)
        private
        view
        returns (bytes32)
    {
        (AcademicAnchor.Status s,) = anchor.status(programId, semesterId);
        if (s != AcademicAnchor.Status.ALIGNED) revert NotAligned();
        if (keccak256(bytes(graduation.courseCode)) != YUDISIUM || keccak256(bytes(graduation.letterGrade)) != LULUS) {
            revert NotGraduation();
        }
        if (!anchor.verifyRecord(programId, semesterId, graduation, proof)) revert NotInReport();
        return graduation.nimHash;
    }

    function _onlyActiveIssuer(bytes32 programId) private view {
        if (anchor.paused()) revert AnchorPaused();
        if (msg.sender != anchor.programIssuer(programId)) revert NotProgramIssuer();
    }

    function supportsInterface(bytes4 id) public view override(ERC721, AccessControl) returns (bool) {
        return id == 0xb45a3c0e || super.supportsInterface(id);
    }
}
