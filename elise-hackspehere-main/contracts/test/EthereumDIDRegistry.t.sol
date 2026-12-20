// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test} from "forge-std/Test.sol";
import {EthereumDIDRegistry} from "../src/EthereumDIDRegistry.sol";

contract EthereumDIDRegistryTest is Test {
    EthereumDIDRegistry reg;
    uint256 studentKey = 0xA11CE;
    address student;
    bytes32 constant NAME = "elise/nikHash";
    bytes value = abi.encodePacked(keccak256("3201010101010001|salt"));

    bytes32 constant SET_ATTRIBUTE = keccak256("SetAttribute(address identity,bytes32 name,bytes value,uint256 validity,uint256 nonce)");
    bytes32 constant REVOKE_ATTRIBUTE = keccak256("RevokeAttribute(address identity,bytes32 name,bytes value,uint256 nonce)");
    bytes32 constant CHANGE_OWNER = keccak256("ChangeOwner(address identity,address newOwner,uint256 nonce)");

    function setUp() public {
        reg = new EthereumDIDRegistry();
        student = vm.addr(studentKey);
    }

    /// Independent EIP-712 domain, built the way viem/ethers signTypedData does it.
    function _domain(address registry, uint256 chainId) internal pure returns (bytes32) {
        return keccak256(
            abi.encode(
                keccak256("EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)"),
                keccak256("EthereumDIDRegistry"),
                keccak256("1"),
                chainId,
                registry
            )
        );
    }

    function _digest(bytes32 structHash) internal view returns (bytes32) {
        return keccak256(abi.encodePacked("\x19\x01", _domain(address(reg), block.chainid), structHash));
    }

    function _signSet(uint256 key, uint256 validity) internal view returns (uint8 v, bytes32 r, bytes32 s) {
        bytes32 sh = keccak256(abi.encode(SET_ATTRIBUTE, student, NAME, keccak256(value), validity, reg.nonce(reg.identityOwner(student))));
        return vm.sign(key, _digest(sh));
    }

    function test_domainSeparatorMatchesStandardEncoding() public view {
        assertEq(reg.domainSeparator(), _domain(address(reg), block.chainid));
    }

    function test_selfOwnedAndChangeOwner() public {
        assertEq(reg.identityOwner(student), student);
        vm.prank(address(0xBAD));
        vm.expectRevert(EthereumDIDRegistry.BadActor.selector);
        reg.changeOwner(student, address(0xBAD));

        vm.prank(student);
        reg.changeOwner(student, address(0x0E1));
        assertEq(reg.identityOwner(student), address(0x0E1));
    }

    function test_setAttributeOwnerOnly() public {
        vm.prank(address(0xBAD));
        vm.expectRevert(EthereumDIDRegistry.BadActor.selector);
        reg.setAttribute(student, NAME, value, 365 days);

        vm.prank(student);
        vm.expectEmit(true, false, false, true);
        emit EthereumDIDRegistry.DIDAttributeChanged(student, NAME, value, block.timestamp + 365 days, 0);
        reg.setAttribute(student, NAME, value, 365 days);
        assertEq(reg.changed(student), block.number);
    }

    function test_setAttributeSignedRelayedOnceOnly() public {
        (uint8 v, bytes32 r, bytes32 s) = _signSet(studentKey, 365 days);

        vm.prank(address(0x5E7)); // identity service relays
        reg.setAttributeSigned(student, v, r, s, NAME, value, 365 days);
        assertEq(reg.nonce(student), 1);

        vm.expectRevert(EthereumDIDRegistry.BadSignature.selector);
        reg.setAttributeSigned(student, v, r, s, NAME, value, 365 days);
    }

    function test_setAttributeSignedRejectsWrongSigner() public {
        (uint8 v, bytes32 r, bytes32 s) = _signSet(0xB0B, 365 days);
        vm.expectRevert(EthereumDIDRegistry.BadSignature.selector);
        reg.setAttributeSigned(student, v, r, s, NAME, value, 365 days);
    }

    function test_signatureCannotChangeTheMessage() public {
        (uint8 v, bytes32 r, bytes32 s) = _signSet(studentKey, 365 days);
        vm.expectRevert(EthereumDIDRegistry.BadSignature.selector);
        reg.setAttributeSigned(student, v, r, s, NAME, abi.encodePacked(keccak256("other nik")), 365 days);
        vm.expectRevert(EthereumDIDRegistry.BadSignature.selector);
        reg.setAttributeSigned(student, v, r, s, NAME, value, 3650 days);
    }

    /// The original ERC-1056 digest had no chain id: the same signature worked on any chain, and on a
    /// fresh deployment at the same address after a reset. EIP-712 binds both.
    function test_signatureNotReplayableOnOtherChainOrDeployment() public {
        (uint8 v, bytes32 r, bytes32 s) = _signSet(studentKey, 365 days);

        uint256 home = block.chainid;
        vm.chainId(84532);
        vm.expectRevert(EthereumDIDRegistry.BadSignature.selector);
        reg.setAttributeSigned(student, v, r, s, NAME, value, 365 days);
        vm.chainId(home);

        EthereumDIDRegistry fresh = new EthereumDIDRegistry();
        vm.expectRevert(EthereumDIDRegistry.BadSignature.selector);
        fresh.setAttributeSigned(student, v, r, s, NAME, value, 365 days);

        reg.setAttributeSigned(student, v, r, s, NAME, value, 365 days); // still valid where it was meant for
    }

    function test_malleableSignatureRejected() public {
        (uint8 v, bytes32 r, bytes32 s) = _signSet(studentKey, 365 days);
        uint256 n = 0xFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFEBAAEDCE6AF48A03BBFD25E8CD0364141;
        bytes32 highS = bytes32(n - uint256(s));
        uint8 flippedV = v == 27 ? 28 : 27;
        vm.expectRevert(EthereumDIDRegistry.BadSignature.selector);
        reg.setAttributeSigned(student, flippedV, r, highS, NAME, value, 365 days);
    }

    function test_revokeAttributeSignedEmitsValidToZero() public {
        bytes32 sh = keccak256(abi.encode(REVOKE_ATTRIBUTE, student, NAME, keccak256(value), reg.nonce(student)));
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(studentKey, _digest(sh));
        vm.expectEmit(true, false, false, true);
        emit EthereumDIDRegistry.DIDAttributeChanged(student, NAME, value, 0, 0);
        reg.revokeAttributeSigned(student, v, r, s, NAME, value);
        assertEq(reg.nonce(student), 1);

        vm.prank(address(0xBAD));
        vm.expectRevert(EthereumDIDRegistry.BadActor.selector);
        reg.revokeAttribute(student, NAME, value);
    }

    function test_changeOwnerSignedThenNewOwnerSigns() public {
        uint256 newKey = 0xB0B;
        address newOwner = vm.addr(newKey);
        bytes32 sh = keccak256(abi.encode(CHANGE_OWNER, student, newOwner, reg.nonce(student)));
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(studentKey, _digest(sh));
        reg.changeOwnerSigned(student, v, r, s, newOwner);
        assertEq(reg.identityOwner(student), newOwner);

        (v, r, s) = _signSet(studentKey, 365 days);
        vm.expectRevert(EthereumDIDRegistry.BadSignature.selector);
        reg.setAttributeSigned(student, v, r, s, NAME, value, 365 days);

        (v, r, s) = _signSet(newKey, 365 days);
        reg.setAttributeSigned(student, v, r, s, NAME, value, 365 days);
        assertEq(reg.nonce(newOwner), 1);
    }

    /// Student wallets sign with viem's signTypedData; this replays signatures produced by that same code
    /// (contracts/test/fixtures/did.json, regenerated by `pnpm fixtures`) against the contract: the NIK binding
    /// (value = packages/hashing nikCommitment, recomputed here) and then its revocation.
    function test_viemSignedTypedDataIsAccepted() public {
        string memory json = vm.readFile(string.concat(vm.projectRoot(), "/test/fixtures/did.json"));
        address registry = vm.parseJsonAddress(json, ".registry");
        vm.chainId(vm.parseJsonUint(json, ".chainId"));
        deployCodeTo("EthereumDIDRegistry.sol:EthereumDIDRegistry", registry);
        EthereumDIDRegistry r = EthereumDIDRegistry(registry);

        address identity = vm.parseJsonAddress(json, ".identity");
        bytes32 name = vm.parseJsonBytes32(json, ".name");
        bytes memory val = vm.parseJsonBytes(json, ".value");
        uint256 validity = vm.parseJsonUint(json, ".validity");
        bytes32 commitment = keccak256(abi.encode("ELISE/nik/v1", vm.parseJsonString(json, ".nik"), vm.parseJsonBytes32(json, ".salt")));
        assertEq(val, abi.encodePacked(commitment), "nikCommitment parity");
        vm.expectEmit(true, false, false, true);
        emit EthereumDIDRegistry.DIDAttributeChanged(identity, name, val, block.timestamp + validity, 0);
        r.setAttributeSigned(
            identity,
            uint8(vm.parseJsonUint(json, ".v")),
            vm.parseJsonBytes32(json, ".r"),
            vm.parseJsonBytes32(json, ".s"),
            name,
            val,
            validity
        );
        assertEq(r.nonce(identity), 1);

        vm.expectEmit(true, false, false, true);
        emit EthereumDIDRegistry.DIDAttributeChanged(identity, name, val, 0, block.number);
        r.revokeAttributeSigned(
            identity,
            uint8(vm.parseJsonUint(json, ".revoke.v")),
            vm.parseJsonBytes32(json, ".revoke.r"),
            vm.parseJsonBytes32(json, ".revoke.s"),
            name,
            val
        );
        assertEq(r.nonce(identity), 2);
    }
}
