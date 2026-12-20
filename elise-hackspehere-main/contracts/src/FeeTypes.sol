// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// Campus fee categories shared by PaymentLedger (what a receipt paid for) and FeeSchedule (the official
/// tariff for it). 0 is never valid, so an unset field can't pass as a fee type. packages/hashing mirrors
/// these codes in FEE_TYPE.
abstract contract FeeTypes {
    uint8 public constant UKT = 1;
    uint8 public constant SPI_IPI = 2;
    uint8 public constant WISUDA = 3;
    uint8 public constant KKN = 4;
    uint8 public constant DENDA = 5;
    uint8 public constant LAINNYA = 6;

    error BadFeeType();

    function _checkFeeType(uint8 feeType) internal pure {
        if (feeType == 0 || feeType > LAINNYA) revert BadFeeType();
    }
}
