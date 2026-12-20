// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {AnchorTest} from "./utils/AnchorTest.sol";
import {AcademicAnchor} from "../src/AcademicAnchor.sol";
import {DiplomaSBT} from "../src/DiplomaSBT.sol";

/// TypeScript ↔ Solidity parity: the fixture is produced by packages/hashing (the code the campus,
/// the attester and the browser verifier all use). Here every leaf is rebuilt from its raw fields in
/// Solidity and every proof is checked through AcademicAnchor.verify against the fixture's root.
contract MerkleParityTest is AnchorTest {
    AcademicAnchor anchor;
    string json;
    bytes32 programId;
    uint32 semesterId;
    bytes32 root;
    uint256 count;

    function setUp() public {
        json = vm.readFile(string.concat(vm.projectRoot(), "/test/fixtures/merkle.json"));
        programId = vm.parseJsonBytes32(json, ".programId");
        semesterId = uint32(vm.parseJsonUint(json, ".semesterId"));
        root = vm.parseJsonBytes32(json, ".root");
        count = vm.parseJsonUint(json, ".count");

        anchor = new AcademicAnchor(address(this));
        anchor.registerProgram(programId, address(0xCA));
        anchor.grantRole(anchor.AUTHORITY(), address(0xDD));
        _align(anchor, address(0xCA), address(0xDD), programId, semesterId, root, uint32(count));
    }

    function _key(uint256 i, string memory field) internal pure returns (string memory) {
        return string.concat(".leaves[", vm.toString(i), "].", field);
    }

    /// Same encoding as packages/hashing leafHash: keccak256(keccak256(abi.encode(fields))).
    function _leaf(bytes32 nimHash, string memory course, uint8 credits, string memory letter, uint16 scoreX100, uint32 version)
        internal
        pure
        returns (bytes32)
    {
        return keccak256(bytes.concat(keccak256(abi.encode(nimHash, course, credits, letter, scoreX100, version))));
    }

    function _fields(uint256 i)
        internal
        view
        returns (bytes32 nimHash, string memory course, uint8 credits, string memory letter, uint16 scoreX100, uint32 version)
    {
        nimHash = vm.parseJsonBytes32(json, _key(i, "nimHash"));
        course = vm.parseJsonString(json, _key(i, "courseCode"));
        credits = uint8(vm.parseJsonUint(json, _key(i, "credits")));
        letter = vm.parseJsonString(json, _key(i, "letterGrade"));
        scoreX100 = uint16(vm.parseJsonUint(json, _key(i, "scoreX100")));
        version = uint32(vm.parseJsonUint(json, _key(i, "version")));
    }

    function _record(uint256 i) internal view returns (AcademicAnchor.Record memory r) {
        (r.nimHash, r.courseCode, r.credits, r.letterGrade, r.scoreX100, r.version) = _fields(i);
    }

    function test_solidityRebuildsEveryLeafAndVerifiesEveryProof() public view {
        assertEq(count, 8);
        for (uint256 i; i < count; i++) {
            (bytes32 nimHash, string memory course, uint8 credits, string memory letter, uint16 scoreX100, uint32 version) = _fields(i);
            bytes32 leaf = _leaf(nimHash, course, credits, letter, scoreX100, version);
            bytes32[] memory proof = vm.parseJsonBytes32Array(json, _key(i, "proof"));
            assertEq(leaf, vm.parseJsonBytes32(json, _key(i, "leaf")), "leaf encoding differs from packages/hashing");
            assertEq(anchor.leafOf(_record(i)), leaf, "on-chain leafOf differs");
            assertTrue(anchor.verify(programId, semesterId, leaf, proof), "proof rejected");
            assertTrue(anchor.verifyRecord(programId, semesterId, _record(i), proof), "record rejected");
        }
    }

    function test_editedGradeCannotBeProven() public view {
        AcademicAnchor.Record memory r = _record(2); // "C, 61.00"
        bytes32[] memory proof = vm.parseJsonBytes32Array(json, _key(2, "proof"));
        assertTrue(anchor.verifyRecord(programId, semesterId, r, proof));

        AcademicAnchor.Record memory upgraded = _record(2);
        (upgraded.letterGrade, upgraded.scoreX100) = ("A", 9000); // quietly upgraded after reporting
        assertFalse(anchor.verifyRecord(programId, semesterId, upgraded, proof));

        AcademicAnchor.Record memory bumped = _record(2);
        bumped.scoreX100 += 1;
        assertFalse(anchor.verifyRecord(programId, semesterId, bumped, proof));

        AcademicAnchor.Record memory reversioned = _record(2);
        reversioned.version += 1;
        assertFalse(anchor.verifyRecord(programId, semesterId, reversioned, proof));
    }

    function test_proofOfOneRecordDoesNotProveAnother() public view {
        assertFalse(anchor.verifyRecord(programId, semesterId, _record(0), vm.parseJsonBytes32Array(json, _key(1, "proof"))));
    }

    /// `verify` takes a raw leaf, so an internal node plus a shorter proof passes it (true of any
    /// Merkle check). That is why callers must derive the leaf from fields, and why contracts get
    /// `verifyRecord`: no record's fields hash to an internal node, since leaves are double-hashed.
    function test_rawVerifyAcceptsInternalNodesSoContractsUseVerifyRecord() public view {
        bytes32[] memory proof = vm.parseJsonBytes32Array(json, _key(0, "proof"));
        bytes32 leaf0 = vm.parseJsonBytes32(json, _key(0, "leaf"));
        bytes32 node = leaf0 < proof[0] ? keccak256(abi.encode(leaf0, proof[0])) : keccak256(abi.encode(proof[0], leaf0));
        bytes32[] memory rest = new bytes32[](proof.length - 1);
        for (uint256 i = 1; i < proof.length; i++) {
            rest[i - 1] = proof[i];
        }
        assertTrue(anchor.verify(programId, semesterId, node, rest), "raw verify cannot tell a node from a leaf");
    }

    function test_nothingVerifiesForAnotherSemester() public view {
        assertFalse(anchor.verifyRecord(programId, semesterId + 1, _record(0), vm.parseJsonBytes32Array(json, _key(0, "proof"))));
    }

    /// The YUDISIUM record and proof built by packages/hashing are exactly what DiplomaSBT.mint demands.
    function test_typescriptGraduationProofMintsADiploma() public {
        uint256 g = 5; // the graduation record, followed by the KTM and scholarship records
        AcademicAnchor.Record memory grad = _record(g);
        assertEq(grad.courseCode, "YUDISIUM");
        assertEq(grad.letterGrade, "LULUS");
        assertEq(grad.scoreX100, 362);

        DiplomaSBT sbt = new DiplomaSBT(address(this), anchor);
        vm.prank(address(0xCA));
        uint256 id =
            sbt.mint(address(0x6AD), keccak256("vc"), programId, semesterId, grad, vm.parseJsonBytes32Array(json, _key(g, "proof")));
        assertEq(sbt.credential(id).subject, grad.nimHash);
    }
}
