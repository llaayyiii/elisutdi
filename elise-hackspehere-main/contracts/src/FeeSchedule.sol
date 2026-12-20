// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {AcademicAnchor} from "./AcademicAnchor.sol";
import {FeeTypes} from "./FeeTypes.sol";

/// Official campus tariffs, so a student, the watchdog or an auditor can compare what was charged with
/// what the campus published. Tariffs are public data, so amounts are stored in the clear (rupiah).
///
/// A tariff is keyed by (programId, academicYear, feeType, golongan). `academicYear` is the year the
/// academic year starts (2025 for 2025/2026); `golongan` is the UKT group (1, 2, ...), or 0 for a fee that
/// isn't tiered. Each publication appends a version, never overwriting the previous one; every version after
/// the first must carry a reason hash, and `effectiveFrom` never moves backwards, so the version in force at
/// any moment is unambiguous.
///
/// Only the program's current campus key from AcademicAnchor can publish (a rotated-out key loses the right
/// at once), and publishing stops while the anchor is paused. No admin: all rights come from AcademicAnchor.
contract FeeSchedule is FeeTypes {
    AcademicAnchor public immutable anchor;

    struct Version {
        uint256 amount;
        uint64 effectiveFrom;
        uint64 publishedAt;
        address publisher;
        bytes32 reasonHash;
    }

    struct TariffKey {
        uint16 academicYear;
        uint8 feeType;
        uint8 golongan;
    }

    mapping(bytes32 key => Version[]) private versions;
    /// Every tariff a program ever published, in first-publication order.
    mapping(bytes32 programId => TariffKey[]) private keysOf;

    event TariffPublished(
        bytes32 indexed programId,
        uint16 indexed academicYear,
        uint8 indexed feeType,
        uint8 golongan,
        uint256 amount,
        uint64 effectiveFrom,
        bytes32 reasonHash,
        uint256 version
    );

    error NotProgramIssuer();
    error AnchorPaused();
    error BadAcademicYear();
    error BadEffectiveFrom();
    error ReasonRequired();
    error NoChange();

    constructor(AcademicAnchor anchor_) {
        anchor = anchor_;
    }

    function publish(
        bytes32 programId,
        uint16 academicYear,
        uint8 feeType,
        uint8 golongan,
        uint256 amount,
        uint64 effectiveFrom,
        bytes32 reasonHash
    ) external {
        if (anchor.paused()) revert AnchorPaused();
        if (msg.sender != anchor.programIssuer(programId)) revert NotProgramIssuer();
        if (academicYear == 0) revert BadAcademicYear();
        _checkFeeType(feeType);
        if (effectiveFrom == 0) revert BadEffectiveFrom();
        Version[] storage list = versions[_key(programId, academicYear, feeType, golongan)];
        if (list.length == 0) {
            keysOf[programId].push(TariffKey(academicYear, feeType, golongan));
        } else {
            Version storage last = list[list.length - 1];
            if (reasonHash == bytes32(0)) revert ReasonRequired();
            if (effectiveFrom < last.effectiveFrom) revert BadEffectiveFrom();
            if (amount == last.amount && effectiveFrom == last.effectiveFrom) revert NoChange();
        }
        // casting to uint64 is safe: block timestamps fit in 64 bits for billions of years
        // forge-lint: disable-next-line(unsafe-typecast)
        list.push(Version(amount, effectiveFrom, uint64(block.timestamp), msg.sender, reasonHash));
        emit TariffPublished(programId, academicYear, feeType, golongan, amount, effectiveFrom, reasonHash, list.length - 1);
    }

    /// Every version of a tariff, oldest first.
    function history(bytes32 programId, uint16 academicYear, uint8 feeType, uint8 golongan) external view returns (Version[] memory) {
        return versions[_key(programId, academicYear, feeType, golongan)];
    }

    /// The most recently published version, which may take effect in the future.
    function latest(bytes32 programId, uint16 academicYear, uint8 feeType, uint8 golongan)
        external
        view
        returns (Version memory version, bool found)
    {
        Version[] storage list = versions[_key(programId, academicYear, feeType, golongan)];
        if (list.length == 0) return (version, false);
        return (list[list.length - 1], true);
    }

    /// The version in force at `at`: the last one published whose `effectiveFrom` has been reached.
    function effectiveAt(bytes32 programId, uint16 academicYear, uint8 feeType, uint8 golongan, uint64 at)
        public
        view
        returns (Version memory version, bool found)
    {
        Version[] storage list = versions[_key(programId, academicYear, feeType, golongan)];
        for (uint256 i = list.length; i > 0; i--) {
            if (list[i - 1].effectiveFrom <= at) return (list[i - 1], true);
        }
        return (version, false);
    }

    /// The version in force now.
    function current(bytes32 programId, uint16 academicYear, uint8 feeType, uint8 golongan)
        external
        view
        returns (Version memory version, bool found)
    {
        // casting to uint64 is safe: block timestamps fit in 64 bits for billions of years
        // forge-lint: disable-next-line(unsafe-typecast)
        return effectiveAt(programId, academicYear, feeType, golongan, uint64(block.timestamp));
    }

    function versionCount(bytes32 programId, uint16 academicYear, uint8 feeType, uint8 golongan) external view returns (uint256) {
        return versions[_key(programId, academicYear, feeType, golongan)].length;
    }

    /// Every tariff key a program has published, for listing its whole schedule.
    function tariffs(bytes32 programId) external view returns (TariffKey[] memory) {
        return keysOf[programId];
    }

    function _key(bytes32 programId, uint16 academicYear, uint8 feeType, uint8 golongan) private pure returns (bytes32) {
        return keccak256(abi.encode(programId, academicYear, feeType, golongan));
    }
}
