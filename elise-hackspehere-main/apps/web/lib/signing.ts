// Every EIP-712 message a student wallet signs, built in one place. The demo wallet signs these definitions with
// viem; the Privy wallet gets the same definition as eth_signTypedData_v4 JSON (privyTypedData), so both wallets sign
// one digest and the contracts can't tell them apart. Pure, no browser APIs.

import { type HolderChallenge, holderTypedData } from '@elise/credentials'
import {
  ACKNOWLEDGE_TYPES,
  CONFIRM_REFUND_TYPES,
  didDomain,
  FILE_OBJECTION_TYPES,
  fundDomain,
  objectionDomain,
  paymentLedgerDomain,
  REVOKE_ATTRIBUTE_TYPES,
  SET_ATTRIBUTE_TYPES,
} from '@elise/hashing/typed-data'
import { getTypesForEIP712Domain, type Hex, serializeTypedData } from 'viem'

/** PaymentLedger.confirmRefund: the commitment of the refund amount that arrived. */
export const refundConfirmation = (
  t: { chainId: number; contract: Hex; message: { programId: Hex; receipt: Hex; refundReceipt: Hex } },
  receivedHash: Hex,
) =>
  ({
    domain: paymentLedgerDomain(t.chainId, t.contract),
    types: CONFIRM_REFUND_TYPES,
    primaryType: 'ConfirmRefund',
    message: { ...t.message, receivedHash },
  }) as const

/** EducationFund.acknowledge: the commitment of the scholarship amount that arrived. */
export const fundAcknowledgement = (
  t: { chainId: number; contract: Hex; message: { fundId: Hex; semesterId: number; nimHash: Hex } },
  receivedHash: Hex,
) =>
  ({
    domain: fundDomain(t.chainId, t.contract),
    types: ACKNOWLEDGE_TYPES,
    primaryType: 'Acknowledge',
    message: { ...t.message, receivedHash },
  }) as const

/** ObjectionRegistry.file: the campus prepares the message, the student's wallet signs it. */
export const objectionFiling = (
  t: { chainId: number; registry: Hex },
  m: { student: Hex; programId: Hex; semesterId: number; kind: number; subject: Hex; evidenceHash: Hex; nonce: string | bigint },
) =>
  ({
    domain: objectionDomain(t.chainId, t.registry),
    types: FILE_OBJECTION_TYPES,
    primaryType: 'FileObjection',
    message: { ...m, nonce: BigInt(m.nonce) },
  }) as const

/** EthereumDIDRegistry.setAttributeSigned: binds the NIK commitment to the student's DID. */
export const nikBinding = (
  t: { chainId: number; registry: Hex },
  m: { identity: Hex; name: Hex; value: Hex; validity: number | bigint; nonce: string | bigint },
) =>
  ({
    domain: didDomain(t.chainId, t.registry),
    types: SET_ATTRIBUTE_TYPES,
    primaryType: 'SetAttribute',
    message: { ...m, validity: BigInt(m.validity), nonce: BigInt(m.nonce) },
  }) as const

/** EthereumDIDRegistry.revokeAttributeSigned. */
export const nikRevocation = (t: { chainId: number; registry: Hex }, m: { identity: Hex; name: Hex; value: Hex; nonce: string | bigint }) =>
  ({
    domain: didDomain(t.chainId, t.registry),
    types: REVOKE_ATTRIBUTE_TYPES,
    primaryType: 'RevokeAttribute',
    message: { ...m, nonce: BigInt(m.nonce) },
  }) as const

/** A verifier's holder request ("Prove I'm the holder"), signed with the diploma or card context key. */
export const holderProof = (challenge: HolderChallenge) => holderTypedData(challenge)

export type StudentTypedData =
  | ReturnType<typeof holderProof>
  | ReturnType<typeof refundConfirmation>
  | ReturnType<typeof fundAcknowledgement>
  | ReturnType<typeof objectionFiling>
  | ReturnType<typeof nikBinding>
  | ReturnType<typeof nikRevocation>

/** The JSON an eth_signTypedData_v4 wallet receives: EIP712Domain spelled out, integers as decimal strings. */
export type TypedDataJson = {
  domain: { name?: string; version?: string; chainId?: number; verifyingContract?: string }
  types: Record<string, { name: string; type: string }[]>
  primaryType: string
  message: Record<string, unknown>
}

/** What Privy's signTypedData gets: exactly what viem's wallet client would send for the same definition. */
export function privyTypedData(data: StudentTypedData): TypedDataJson {
  const types = { EIP712Domain: getTypesForEIP712Domain({ domain: data.domain }), ...data.types }
  return JSON.parse(serializeTypedData({ ...data, types } as Parameters<typeof serializeTypedData>[0])) as TypedDataJson
}

const SIGNATURE = /^0x[0-9a-fA-F]{130}$/
/** A 65-byte signature from a wallet, or an error in plain words. */
export function asSignature(value: unknown): Hex {
  if (typeof value !== 'string' || !SIGNATURE.test(value)) throw new Error('The digital wallet returned an invalid signature.')
  return value as Hex
}
