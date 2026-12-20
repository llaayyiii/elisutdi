// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test} from "forge-std/Test.sol";
import {AcademicAnchor} from "../../src/AcademicAnchor.sol";

/// Commit-reveal helpers shared by the tests: seal → seal → reveal → reveal.
/// Seals are computed before vm.prank, since a view call in between would consume the prank.
abstract contract AnchorTest is Test {
    bytes32 internal constant CAMPUS_SALT = keccak256("campus-salt");
    bytes32 internal constant PDDIKTI_SALT = keccak256("pddikti-salt");

    function _commit(AcademicAnchor a, address campus, bytes32 prog, uint32 sem, bytes32 root, uint32 count, bytes32 reason) internal {
        bytes32 seal = a.sealOf(root, count, CAMPUS_SALT, campus, prog, sem);
        vm.prank(campus);
        a.commitRoot(prog, sem, seal, reason);
    }

    function _attest(AcademicAnchor a, address pddikti, bytes32 prog, uint32 sem, bytes32 root, uint32 count, bytes32 reason) internal {
        bytes32 seal = a.sealOf(root, count, PDDIKTI_SALT, pddikti, prog, sem);
        vm.prank(pddikti);
        a.attestRoot(prog, sem, seal, reason);
    }

    function _revealCampus(AcademicAnchor a, address campus, bytes32 prog, uint32 sem, bytes32 root, uint32 count) internal {
        vm.prank(campus);
        a.reveal(prog, sem, root, count, CAMPUS_SALT);
    }

    function _revealPddikti(AcademicAnchor a, address pddikti, bytes32 prog, uint32 sem, bytes32 root, uint32 count) internal {
        vm.prank(pddikti);
        a.reveal(prog, sem, root, count, PDDIKTI_SALT);
    }

    /// A full round where each side may submit a different root.
    function _round(
        AcademicAnchor a,
        address campus,
        address pddikti,
        bytes32 prog,
        uint32 sem,
        bytes32 campusRoot,
        uint32 campusCount,
        bytes32 pddiktiRoot,
        uint32 pddiktiCount,
        bytes32 campusReason,
        bytes32 pddiktiReason
    ) internal {
        _commit(a, campus, prog, sem, campusRoot, campusCount, campusReason);
        _attest(a, pddikti, prog, sem, pddiktiRoot, pddiktiCount, pddiktiReason);
        _revealCampus(a, campus, prog, sem, campusRoot, campusCount);
        _revealPddikti(a, pddikti, prog, sem, pddiktiRoot, pddiktiCount);
    }

    /// First report, both sides agree.
    function _align(AcademicAnchor a, address campus, address pddikti, bytes32 prog, uint32 sem, bytes32 root, uint32 count) internal {
        _round(a, campus, pddikti, prog, sem, root, count, root, count, 0, 0);
    }
}
