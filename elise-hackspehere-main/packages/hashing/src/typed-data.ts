// EIP-712 typed data signed by student wallets and checked on-chain. Wallet (client), relayer and fixture
// generator all import these, so the field order can't drift from the contracts.
import type { Hex } from 'viem'

export const didDomain = (chainId: number, registry: Hex) =>
  ({ name: 'EthereumDIDRegistry', version: '1', chainId, verifyingContract: registry }) as const

export const SET_ATTRIBUTE_TYPES = {
  SetAttribute: [
    { name: 'identity', type: 'address' },
    { name: 'name', type: 'bytes32' },
    { name: 'value', type: 'bytes' },
    { name: 'validity', type: 'uint256' },
    { name: 'nonce', type: 'uint256' },
  ],
} as const

/** EthereumDIDRegistry.revokeAttributeSigned: emits the attribute again with validTo 0. */
export const REVOKE_ATTRIBUTE_TYPES = {
  RevokeAttribute: [
    { name: 'identity', type: 'address' },
    { name: 'name', type: 'bytes32' },
    { name: 'value', type: 'bytes' },
    { name: 'nonce', type: 'uint256' },
  ],
} as const

export const fundDomain = (chainId: number, fund: Hex) =>
  ({ name: 'ELISE EducationFund', version: '1', chainId, verifyingContract: fund }) as const

export const ACKNOWLEDGE_TYPES = {
  Acknowledge: [
    { name: 'fundId', type: 'bytes32' },
    { name: 'semesterId', type: 'uint32' },
    { name: 'nimHash', type: 'bytes32' },
    { name: 'receivedHash', type: 'bytes32' },
  ],
} as const

export const paymentLedgerDomain = (chainId: number, ledger: Hex) =>
  ({ name: 'ELISE PaymentLedger', version: '1', chainId, verifyingContract: ledger }) as const

/** PaymentLedger.confirmRefund: the refund recipient signs the commitment of the amount that arrived. */
export const CONFIRM_REFUND_TYPES = {
  ConfirmRefund: [
    { name: 'programId', type: 'bytes32' },
    { name: 'receipt', type: 'bytes32' },
    { name: 'refundReceipt', type: 'bytes32' },
    { name: 'receivedHash', type: 'bytes32' },
  ],
} as const

export const objectionDomain = (chainId: number, registry: Hex) =>
  ({ name: 'ELISE ObjectionRegistry', version: '1', chainId, verifyingContract: registry }) as const

/** ObjectionRegistry kinds, identical to its GRADE/PAYMENT/FUND/OTHER constants. */
export const OBJECTION_KIND = { GRADE: 1, PAYMENT: 2, FUND: 3, OTHER: 4 } as const

/** ObjectionRegistry.file: `nonce` is the registry's nonces(student), so each signature files once. */
export const FILE_OBJECTION_TYPES = {
  FileObjection: [
    { name: 'student', type: 'address' },
    { name: 'programId', type: 'bytes32' },
    { name: 'semesterId', type: 'uint32' },
    { name: 'kind', type: 'uint8' },
    { name: 'subject', type: 'bytes32' },
    { name: 'evidenceHash', type: 'bytes32' },
    { name: 'nonce', type: 'uint256' },
  ],
} as const
