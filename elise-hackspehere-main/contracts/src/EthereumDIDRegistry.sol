// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {EIP712} from "@openzeppelin/contracts/utils/cryptography/EIP712.sol";
import {ECDSA} from "@openzeppelin/contracts/utils/cryptography/ECDSA.sol";

/// ERC-1056 (did:ethr) subset: ownership + attributes, direct or meta-signed through a relayer.
/// An identity is owned by itself until changed. Attributes live only in events, which is what
/// did:ethr resolvers read.
///
/// Difference from the original ERC-1056: meta-transactions are EIP-712 typed data whose domain
/// binds the chain id and this contract's address, so a signature can't be replayed on another
/// chain or on a fresh deployment at the same address (where nonces restart at 0).
/// Revocation emits DIDAttributeChanged with validTo = 0, as in ERC-1056.
contract EthereumDIDRegistry is EIP712 {
    bytes32 private constant SET_ATTRIBUTE =
        keccak256("SetAttribute(address identity,bytes32 name,bytes value,uint256 validity,uint256 nonce)");
    bytes32 private constant REVOKE_ATTRIBUTE = keccak256("RevokeAttribute(address identity,bytes32 name,bytes value,uint256 nonce)");
    bytes32 private constant CHANGE_OWNER = keccak256("ChangeOwner(address identity,address newOwner,uint256 nonce)");

    mapping(address identity => address) public owners;
    mapping(address identity => uint256) public changed;
    mapping(address signer => uint256) public nonce;

    event DIDOwnerChanged(address indexed identity, address owner, uint256 previousChange);
    event DIDAttributeChanged(address indexed identity, bytes32 name, bytes value, uint256 validTo, uint256 previousChange);

    error BadActor();
    error BadSignature();

    constructor() EIP712("EthereumDIDRegistry", "1") {}

    function identityOwner(address identity) public view returns (address) {
        address o = owners[identity];
        return o == address(0) ? identity : o;
    }

    // ---- direct calls by the identity owner ----

    function changeOwner(address identity, address newOwner) external {
        _onlyOwner(identity, msg.sender);
        _changeOwner(identity, newOwner);
    }

    function setAttribute(address identity, bytes32 name, bytes calldata value, uint256 validity) external {
        _onlyOwner(identity, msg.sender);
        _setAttribute(identity, name, value, validity);
    }

    function revokeAttribute(address identity, bytes32 name, bytes calldata value) external {
        _onlyOwner(identity, msg.sender);
        _revokeAttribute(identity, name, value);
    }

    // ---- relayed: the owner signs EIP-712 typed data, anyone submits; nonces make each signature single-use ----

    function changeOwnerSigned(address identity, uint8 sigV, bytes32 sigR, bytes32 sigS, address newOwner) external {
        bytes32 structHash = keccak256(abi.encode(CHANGE_OWNER, identity, newOwner, nonce[identityOwner(identity)]));
        _consumeSignature(identity, structHash, sigV, sigR, sigS);
        _changeOwner(identity, newOwner);
    }

    function setAttributeSigned(
        address identity,
        uint8 sigV,
        bytes32 sigR,
        bytes32 sigS,
        bytes32 name,
        bytes calldata value,
        uint256 validity
    ) external {
        _consumeSignature(identity, _setAttributeHash(identity, name, keccak256(value), validity), sigV, sigR, sigS);
        _setAttribute(identity, name, value, validity);
    }

    function revokeAttributeSigned(address identity, uint8 sigV, bytes32 sigR, bytes32 sigS, bytes32 name, bytes calldata value) external {
        bytes32 structHash = keccak256(abi.encode(REVOKE_ATTRIBUTE, identity, name, keccak256(value), nonce[identityOwner(identity)]));
        _consumeSignature(identity, structHash, sigV, sigR, sigS);
        _revokeAttribute(identity, name, value);
    }

    /// EIP-712 domain separator, for off-chain signers that want to check it.
    function domainSeparator() external view returns (bytes32) {
        return _domainSeparatorV4();
    }

    // ---- internals ----

    function _setAttributeHash(address identity, bytes32 name, bytes32 valueHash, uint256 validity) private view returns (bytes32) {
        return keccak256(abi.encode(SET_ATTRIBUTE, identity, name, valueHash, validity, nonce[identityOwner(identity)]));
    }

    function _consumeSignature(address identity, bytes32 structHash, uint8 v, bytes32 r, bytes32 s) private {
        address owner = identityOwner(identity);
        (address signer, ECDSA.RecoverError err,) = ECDSA.tryRecover(_hashTypedDataV4(structHash), v, r, s);
        if (err != ECDSA.RecoverError.NoError || signer != owner) revert BadSignature();
        nonce[owner]++;
    }

    function _onlyOwner(address identity, address actor) private view {
        if (actor != identityOwner(identity)) revert BadActor();
    }

    function _changeOwner(address identity, address newOwner) private {
        owners[identity] = newOwner;
        emit DIDOwnerChanged(identity, newOwner, changed[identity]);
        changed[identity] = block.number;
    }

    function _setAttribute(address identity, bytes32 name, bytes calldata value, uint256 validity) private {
        emit DIDAttributeChanged(identity, name, value, block.timestamp + validity, changed[identity]);
        changed[identity] = block.number;
    }

    function _revokeAttribute(address identity, bytes32 name, bytes calldata value) private {
        emit DIDAttributeChanged(identity, name, value, 0, changed[identity]);
        changed[identity] = block.number;
    }
}
