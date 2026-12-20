// Trust-minimised reads of consortium contract storage, safe to run in the browser (fetch only, no keys).
//
// The consortium RPC is NOT trusted. The only trusted input is the block hash that AnchorRegistry
// recorded on the public chain. From there:
//   1. the consortium block header is re-hashed locally (keccak256(RLP(header)), or Besu QBFT's rule: the
//      same with the commit seals left out of extraData) and must equal the anchored hash, which pins
//      header.stateRoot;
//   2. eth_getProof's account proof is walked from stateRoot (Merkle-Patricia trie, key
//      keccak256(address)) to get the contract's storageRoot;
//   3. each storage proof is walked from storageRoot (key keccak256(slot)) to get the slot value.
// Every value returned is derived from hashed proof nodes; the `value`, `storageHash`, `hash` etc.
// fields the RPC reports are ignored. State written after the latest anchor cannot be proven against the anchor; with a
// pinned validator set it can be proven against the latest block sealed by a quorum of QBFT validators instead
// (`at: 'sealed'`), which is evidence but not yet final.

import { anchorRegistryAbi, STATUS, type Status } from '@elise/chain'
import {
  decodeFunctionResult,
  encodeAbiParameters,
  encodeFunctionData,
  fromRlp,
  type Hex,
  hexToBigInt,
  hexToBytes,
  isAddress,
  keccak256,
  numberToHex,
  pad,
  recoverAddress,
  toRlp,
} from 'viem'
import { type Field, STORAGE_LAYOUT } from './layout.ts'

export { type Field, STORAGE_LAYOUT } from './layout.ts'

export type StorageProofResult = ({ ok: true; values: Hex[] } & BlockEvidence) | { ok: false; reason: string }

/** keccak256(RLP("")): the root of an empty trie (no storage / empty state). */
export const EMPTY_TRIE_ROOT: Hex = '0x56e81f171bcc55a6ff8345e692c0f86e5b48e01b996cadc001622fb5e363b421'
const ZERO32: Hex = `0x${'0'.repeat(64)}`

// ---------------------------------------------------------------------------------------------
// JSON-RPC

async function rpc<T>(url: string, method: string, params: unknown[]): Promise<T> {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
  })
  if (!res.ok) throw new Error(`${method}: HTTP ${res.status}`)
  const body = (await res.json()) as { result?: T; error?: { message?: string } }
  if (body.error) throw new Error(`${method}: ${body.error.message ?? 'RPC error'}`)
  if (body.result === undefined || body.result === null) throw new Error(`${method}: empty result`)
  return body.result
}

// ---------------------------------------------------------------------------------------------
// Block header hashing

/** The raw header object returned by eth_getBlockByNumber (only the fields we hash). */
export type RpcHeader = {
  parentHash: Hex
  sha3Uncles: Hex
  miner: Hex
  stateRoot: Hex
  transactionsRoot: Hex
  receiptsRoot: Hex
  logsBloom: Hex
  difficulty: Hex
  number: Hex
  gasLimit: Hex
  gasUsed: Hex
  timestamp: Hex
  extraData: Hex
  mixHash: Hex
  nonce: Hex
  baseFeePerGas?: Hex // London
  withdrawalsRoot?: Hex // Shanghai
  blobGasUsed?: Hex // Cancun
  excessBlobGas?: Hex // Cancun
  parentBeaconBlockRoot?: Hex // Cancun
  requestsHash?: Hex // Prague
  hash?: Hex
}

/** RLP integer: minimal big-endian bytes, zero = empty string. */
function quantity(h: Hex): Hex {
  const n = hexToBigInt(h)
  if (n === 0n) return '0x'
  const s = n.toString(16)
  return `0x${s.length % 2 ? '0' : ''}${s}`
}

function fixed(h: Hex, bytes: number, name: string): Hex {
  if (!/^0x[0-9a-fA-F]*$/.test(h) || h.length !== 2 + bytes * 2) throw new Error(`header.${name} is not ${bytes} bytes`)
  return h.toLowerCase() as Hex
}

function data(h: Hex, name: string): Hex {
  if (!/^0x([0-9a-fA-F]{2})*$/.test(h)) throw new Error(`header.${name} is not hex bytes`)
  return h.toLowerCase() as Hex
}

const OPTIONAL_FIELDS = [
  ['baseFeePerGas', 'q'],
  ['withdrawalsRoot', 32],
  ['blobGasUsed', 'q'],
  ['excessBlobGas', 'q'],
  ['parentBeaconBlockRoot', 32],
  ['requestsHash', 32],
] as const

/** RLP field list of a header, in consensus order. Optional fork fields must be contiguous. */
export function headerFields(h: RpcHeader): Hex[] {
  const fields: Hex[] = [
    fixed(h.parentHash, 32, 'parentHash'),
    fixed(h.sha3Uncles, 32, 'sha3Uncles'),
    fixed(h.miner, 20, 'miner'),
    fixed(h.stateRoot, 32, 'stateRoot'),
    fixed(h.transactionsRoot, 32, 'transactionsRoot'),
    fixed(h.receiptsRoot, 32, 'receiptsRoot'),
    fixed(h.logsBloom, 256, 'logsBloom'),
    quantity(h.difficulty),
    quantity(h.number),
    quantity(h.gasLimit),
    quantity(h.gasUsed),
    quantity(h.timestamp),
    data(h.extraData, 'extraData'),
    fixed(h.mixHash, 32, 'mixHash'),
    fixed(h.nonce, 8, 'nonce'),
  ]
  let ended = false
  for (const [name, kind] of OPTIONAL_FIELDS) {
    const v = h[name]
    if (v === undefined || v === null) {
      ended = true
      continue
    }
    if (ended) throw new Error(`header.${name} present after a missing earlier fork field`)
    fields.push(kind === 'q' ? quantity(v) : fixed(v, kind, name))
  }
  return fields
}

/** keccak256(RLP(header)), computed locally. The RPC's own `hash` field is ignored. */
export function headerHash(h: RpcHeader): Hex {
  return keccak256(toRlp(headerFields(h)))
}

/**
 * Hyperledger Besu QBFT block hash. A QBFT header's extraData is RLP([vanity, validators, vote, round, commitSeals]);
 * the seals are only known after the block is agreed, so Besu hashes the header with the seal list emptied (vanity,
 * validators, vote and round stay as they are) and that is the block's `hash`, the next block's parentHash, and what
 * the anchoring job records. Every other header field, stateRoot included, is hashed as usual. Throws when extraData
 * is not QBFT-shaped.
 */
export function qbftHeaderHash(h: RpcHeader): Hex {
  const fields = headerFields(h)
  const extra = decodeRlp(data(h.extraData, 'extraData'))
  if (typeof extra === 'string' || extra.length !== 5) throw new Error('extraData is not QBFT extra data (RLP list of 5 items)')
  const [vanity, validators, vote, round, seals] = extra as readonly [RlpItem, RlpItem, RlpItem, RlpItem, RlpItem]
  if (typeof vanity !== 'string' || typeof validators === 'string' || typeof vote === 'string' || typeof round !== 'string')
    throw new Error('extraData is not QBFT extra data')
  if (typeof seals === 'string') throw new Error('QBFT commit seals are not a list')
  fields[12] = toRlp([vanity, validators, vote, round, []] as never)
  return keccak256(toRlp(fields))
}

/**
 * The header's hash under each hashing rule ELISE accepts: plain Ethereum (anvil, geth) first, then QBFT (Besu). Both
 * are keccak256 over the RLP of every header field, so either one pins stateRoot; an anchored hash matches at most one.
 */
export function headerHashes(h: RpcHeader): { rule: 'ethereum' | 'qbft'; hash: Hex }[] {
  const out: { rule: 'ethereum' | 'qbft'; hash: Hex }[] = [{ rule: 'ethereum', hash: headerHash(h) }]
  try {
    out.push({ rule: 'qbft', hash: qbftHeaderHash(h) })
  } catch {}
  return out
}

// ---------------------------------------------------------------------------------------------
// Merkle-Patricia trie proof verification

type RlpItem = Hex | readonly RlpItem[]
const decodeRlp = (raw: Hex): RlpItem => fromRlp(raw, 'hex') as RlpItem

function toNibbles(bytes: Uint8Array): number[] {
  const out: number[] = []
  for (const b of bytes) out.push(b >> 4, b & 0x0f)
  return out
}

/** Hex-prefix decoding of a leaf/extension path. */
function decodeHexPrefix(path: Hex): { leaf: boolean; nibbles: number[] } {
  const nib = toNibbles(hexToBytes(path))
  if (nib.length === 0) throw new Error('empty hex-prefix path')
  const flag = nib[0] ?? 0
  if (flag > 3) throw new Error('bad hex-prefix flag')
  const odd = flag & 1
  if (!odd && nib[1] !== 0) throw new Error('bad hex-prefix padding')
  return { leaf: flag >= 2, nibbles: nib.slice(odd ? 1 : 2) }
}

/**
 * Walk a Merkle-Patricia proof (as returned by eth_getProof) from `root` along `key` (already
 * hashed for secure tries). Returns the leaf value bytes, or null when the proof shows the key is
 * absent (exclusion proof). Throws when the proof is malformed or does not hash up to `root`.
 */
export function verifyMptProof(root: Hex, key: Hex, proof: Hex[]): Hex | null {
  const path = toNibbles(hexToBytes(key))
  let pos = 0
  let next = 0
  let ref: RlpItem = root.toLowerCase() as Hex // a 32-byte hash, or an inline (already-decoded) node

  if (proof.length === 0) {
    if (ref === EMPTY_TRIE_ROOT) return null
    throw new Error('empty proof for a non-empty trie')
  }

  for (;;) {
    let node: RlpItem
    if (typeof ref === 'string') {
      if (ref === '0x') return null // empty child slot
      if (ref.length !== 66) throw new Error('child reference is neither a hash nor an inline node')
      const raw = proof[next]
      if (raw === undefined) throw new Error('proof ends before the key is resolved')
      if (keccak256(raw).toLowerCase() !== ref) throw new Error(`proof node ${next} does not match its parent hash`)
      next++
      node = decodeRlp(raw)
    } else {
      node = ref // inline node (< 32 bytes), embedded in its parent
    }

    if (typeof node === 'string') {
      // only the empty trie's root node is an RLP string ("0x80")
      if (node === '0x' && next === 1) break
      throw new Error('unexpected string node')
    }

    if (node.length === 17) {
      if (pos === path.length) {
        const v = node[16]
        if (typeof v !== 'string') throw new Error('branch value is not a string')
        if (next !== proof.length) throw new Error('extra nodes after the proof resolved')
        return v === '0x' ? null : v
      }
      const child: RlpItem | undefined = node[path[pos++] ?? 16]
      if (child === undefined) throw new Error('branch child out of range')
      ref = child
      continue
    }

    if (node.length === 2) {
      const [p, v] = node as readonly [RlpItem, RlpItem]
      if (typeof p !== 'string') throw new Error('leaf/extension path is not a string')
      const { leaf, nibbles } = decodeHexPrefix(p)
      const rest = path.slice(pos)
      if (leaf) {
        if (next !== proof.length) throw new Error('extra nodes after the leaf')
        if (typeof v !== 'string') throw new Error('leaf value is not a string')
        const match = nibbles.length === rest.length && nibbles.every((n, i) => n === rest[i])
        return match ? v : null // a different leaf on our path proves our key is absent
      }
      if (nibbles.length === 0) throw new Error('empty extension')
      const prefix = nibbles.length <= rest.length && nibbles.every((n, i) => n === rest[i])
      if (!prefix) {
        if (next !== proof.length) throw new Error('extra nodes after a diverging extension')
        return null
      }
      pos += nibbles.length
      ref = v
      continue
    }

    throw new Error(`node with ${node.length} items is neither branch nor leaf/extension`)
  }

  if (next !== proof.length) throw new Error('extra nodes in proof')
  return null
}

// ---------------------------------------------------------------------------------------------
// Account + storage proofs

export type RpcProof = {
  address: Hex
  accountProof: Hex[]
  storageProof: { key: Hex; value?: Hex; proof: Hex[] }[]
}

export type VerifiedAccount = {
  nonce: bigint
  balance: bigint
  storageRoot: Hex
  codeHash: Hex
  exists: boolean
}

const EMPTY_CODE_HASH: Hex = '0xc5d2460186f7233c927e7db2dcc703c0e500b653ca82273b7bfad8045d85a470'

function rlpUint(v: RlpItem, name: string): bigint {
  if (typeof v !== 'string') throw new Error(`${name} is not a string`)
  if (v === '0x') return 0n
  if (v.startsWith('0x00')) throw new Error(`${name} has leading zeros`)
  return hexToBigInt(v)
}

/** Verify the account proof against `stateRoot`. Missing accounts verify as empty. */
export function verifyAccount(stateRoot: Hex, address: Hex, accountProof: Hex[]): VerifiedAccount {
  const leaf = verifyMptProof(stateRoot, keccak256(address), accountProof)
  if (leaf === null) return { nonce: 0n, balance: 0n, storageRoot: EMPTY_TRIE_ROOT, codeHash: EMPTY_CODE_HASH, exists: false }
  const acct = decodeRlp(leaf)
  if (typeof acct === 'string' || acct.length !== 4) throw new Error('account leaf is not RLP[nonce, balance, storageRoot, codeHash]')
  const [nonce, balance, storageRoot, codeHash] = acct as readonly [RlpItem, RlpItem, RlpItem, RlpItem]
  if (typeof storageRoot !== 'string' || storageRoot.length !== 66) throw new Error('bad storageRoot')
  if (typeof codeHash !== 'string' || codeHash.length !== 66) throw new Error('bad codeHash')
  return {
    nonce: rlpUint(nonce, 'nonce'),
    balance: rlpUint(balance, 'balance'),
    storageRoot: storageRoot.toLowerCase() as Hex,
    codeHash,
    exists: true,
  }
}

/** Verify one storage proof against `storageRoot`. Returns the 32-byte slot value (zero if empty). */
export function verifyStorage(storageRoot: Hex, slot: Hex, proof: Hex[]): Hex {
  const leaf = verifyMptProof(storageRoot, keccak256(pad(slot, { size: 32 })), proof)
  if (leaf === null) return ZERO32
  const v = decodeRlp(leaf)
  if (typeof v !== 'string') throw new Error('storage leaf is not an RLP string')
  if (v === '0x' || v.startsWith('0x00') || v.length > 66) throw new Error('storage value is not a minimal non-zero 32-byte integer')
  return pad(v, { size: 32 })
}

/** Verify an eth_getProof response for `address`/`slots` against a trusted `stateRoot`. */
export function verifyProofResponse(stateRoot: Hex, address: Hex, slots: Hex[], res: RpcProof): Hex[] {
  if (res.address.toLowerCase() !== address.toLowerCase()) throw new Error('proof is for a different address')
  if (res.storageProof.length !== slots.length) throw new Error('proof has the wrong number of storage proofs')
  const { storageRoot } = verifyAccount(stateRoot, address, res.accountProof)
  return slots.map((slot, i) => {
    const sp = res.storageProof[i]
    if (!sp) throw new Error(`storage proof ${i} is missing`)
    if (hexToBigInt(sp.key) !== hexToBigInt(slot)) throw new Error(`storage proof ${i} is for a different slot`)
    return verifyStorage(storageRoot, slot, sp.proof)
  })
}

// ---------------------------------------------------------------------------------------------
// QBFT commit seals
//
// A Besu QBFT header's extraData is RLP([vanity, validators, vote, round, commitSeals]). Each commit seal is a validator's
// secp256k1 signature (65 bytes r ‖ s ‖ recovery id 0/1) over the QBFT block hash: keccak256(RLP(header)) with the seal
// list emptied and vanity, validators, vote and round kept, i.e. exactly qbftHeaderHash (Besu
// BftBlockHashing.calculateDataHashForCommittedSeal, QbftExtraDataCodec EXCLUDE_COMMIT_SEALS). A block is final when
// ceil(2n/3) of the n validators sealed it. The validator set is pinned by the verifier's own configuration, never taken
// from the header or the RPC.

/** A consortium validator the verifier trusts, with the institution that runs it. */
export type PinnedValidator = { address: Hex; name: string }

export type QbftExtraData = { vanity: Hex; validators: Hex[]; round: bigint; seals: Hex[] }

/** Decodes QBFT extraData. Throws when it is not RLP([vanity, validators, vote, round, seals]). */
export function parseQbftExtraData(extraData: Hex): QbftExtraData {
  const extra = decodeRlp(data(extraData, 'extraData'))
  if (typeof extra === 'string' || extra.length !== 5) throw new Error('extraData is not QBFT extra data (RLP list of 5 items)')
  const [vanity, validators, vote, round, seals] = extra as readonly [RlpItem, RlpItem, RlpItem, RlpItem, RlpItem]
  if (typeof vanity !== 'string' || typeof validators === 'string' || typeof vote === 'string' || typeof round !== 'string')
    throw new Error('extraData is not QBFT extra data')
  if (typeof seals === 'string') throw new Error('QBFT commit seals are not a list')
  if (!validators.every(v => typeof v === 'string' && v.length === 42)) throw new Error('QBFT validator list is malformed')
  if (!seals.every(s => typeof s === 'string')) throw new Error('QBFT commit seal list is malformed')
  return { vanity, validators: validators as Hex[], round: round === '0x' ? 0n : hexToBigInt(round), seals: seals as Hex[] }
}

/** Seals QBFT needs from n validators: ceil(2n/3) (3 of 4, 5 of 7). */
export const qbftQuorum = (n: number) => Math.ceil((2 * n) / 3)

/**
 * - `sealed`: at least `quorum` distinct pinned validators signed this block
 * - `insufficient`: QBFT header, but fewer than `quorum` pinned validators signed it
 * - `notApplicable`: the header carries no QBFT extra data (anvil or another development chain)
 * - `unpinned`: QBFT header, but the verifier has no pinned validator set to check against
 */
type Sealers = { signers: PinnedValidator[]; unknownSigners: Hex[]; total: number; quorum: number }
export type SealCheck =
  | ({ state: 'sealed' } & Sealers)
  | ({ state: 'insufficient' } & Sealers)
  | { state: 'notApplicable'; reason: string }
  | { state: 'unpinned'; reason: string }

/** Recovers every commit seal over the QBFT block hash and counts the distinct pinned validators among the signers. */
export async function verifyQbftSeals(header: RpcHeader, pinned?: readonly PinnedValidator[] | null): Promise<SealCheck> {
  let extra: QbftExtraData
  let hash: Hex
  try {
    extra = parseQbftExtraData(header.extraData)
    hash = qbftHeaderHash(header)
  } catch {
    return { state: 'notApplicable', reason: 'not a QBFT block (development chain)' }
  }
  const set = new Map<string, PinnedValidator>()
  for (const v of pinned ?? []) if (isAddress(v.address, { strict: false })) set.set(v.address.toLowerCase(), v)
  if (set.size === 0) return { state: 'unpinned', reason: 'no pinned validator set is configured' }
  const signed = new Set<string>()
  for (const seal of extra.seals) {
    if (seal.length !== 132) continue
    const v = Number.parseInt(seal.slice(130), 16)
    if (v !== 0 && v !== 1) continue
    try {
      const signer = await recoverAddress({
        hash,
        signature: { r: `0x${seal.slice(2, 66)}`, s: `0x${seal.slice(66, 130)}`, yParity: v },
      })
      signed.add(signer.toLowerCase())
    } catch {}
  }
  const signers = [...set.values()].filter(v => signed.has(v.address.toLowerCase()))
  const unknownSigners = [...signed].filter(a => !set.has(a)) as Hex[]
  const quorum = qbftQuorum(set.size)
  const sealers = { signers, unknownSigners, total: set.size, quorum }
  return signers.length >= quorum ? { state: 'sealed', ...sealers } : { state: 'insufficient', ...sealers }
}

// ---------------------------------------------------------------------------------------------
// Proofs at a trusted block

/**
 * Where the block whose stateRoot a proof is checked against gets its trust:
 * - `anchored`: the latest consortium block hash recorded in AnchorRegistry on the public chain (final)
 * - `sealed`: the consortium's latest block, sealed by a quorum of the pinned validators but not anchored yet
 */
export type ProofBasis = 'anchored' | 'sealed'

export type BlockEvidence = { basis: ProofBasis; blockNumber: bigint; blockHash: Hex; timestamp: number; seal: SealCheck }

export type ProofOptions = {
  consortiumRpc: string
  publicRpc: string
  anchorRegistry: Hex
  /** the consortium validators pinned in the verifier's config; required for `at: 'sealed'` */
  validators?: readonly PinnedValidator[] | null
  /** default `anchored` */
  at?: ProofBasis
}

/** Reads `slots` of `contract` at the trusted block, every value checked against its stateRoot. */
export type StorageReader = (contract: Hex, slots: Hex[]) => Promise<Hex[]>

/** On failure, `seal` tells why a sealed block could not be used (e.g. `notApplicable` on a development chain). */
export type ProvenBlock<T> = ({ ok: true; value: T } & BlockEvidence) | { ok: false; reason: string; seal?: SealCheck }

class SealError extends Error {
  readonly seal: SealCheck
  constructor(message: string, seal: SealCheck) {
    super(message)
    this.seal = seal
  }
}

/** Storage proofs per eth_getProof request (the public RPC proxy serves at most 32). */
const SLOTS_PER_REQUEST = 32

async function trustedHeader(opts: ProofOptions): Promise<{ header: RpcHeader; evidence: BlockEvidence }> {
  if (opts.at === 'sealed') {
    const header = await rpc<RpcHeader>(opts.consortiumRpc, 'eth_getBlockByNumber', ['latest', false])
    const seal = await verifyQbftSeals(header, opts.validators)
    if (!('signers' in seal)) throw new SealError(`seal check not possible: ${seal.reason}`, seal)
    if (seal.state !== 'sealed')
      throw new SealError(
        `block ${hexToBigInt(header.number)} is sealed by ${seal.signers.length} of ${seal.total} pinned validators`,
        seal,
      )
    const evidence: BlockEvidence = {
      basis: 'sealed',
      blockNumber: hexToBigInt(header.number),
      blockHash: qbftHeaderHash(header),
      timestamp: Number(hexToBigInt(header.timestamp)),
      seal,
    }
    return { header, evidence }
  }

  if (!isAddress(opts.anchorRegistry)) throw new Error('invalid address')
  // the trusted root: the latest consortium block hash recorded on the public chain
  const out = await rpc<Hex>(opts.publicRpc, 'eth_call', [
    { to: opts.anchorRegistry, data: encodeFunctionData({ abi: anchorRegistryAbi, functionName: 'latest' }) },
    'latest',
  ])
  const [blockNumber, blockHash] = decodeFunctionResult({ abi: anchorRegistryAbi, functionName: 'latest', data: out })
  if (blockHash === ZERO32) throw new Error('no consortium block has been anchored yet')

  // the header, re-hashed locally
  const header = await rpc<RpcHeader>(opts.consortiumRpc, 'eth_getBlockByNumber', [numberToHex(blockNumber), false])
  if (hexToBigInt(header.number) !== blockNumber) throw new Error('consortium returned a different block number')
  const hashes = headerHashes(header)
  const computed = hashes.find(x => x.hash === blockHash.toLowerCase())?.hash
  if (!computed) {
    const tried = hashes.map(x => `${x.hash} (${x.rule})`).join(', ')
    throw new Error(`header hash ${tried} does not match anchored hash ${blockHash} for block ${blockNumber}`)
  }
  const seal = await verifyQbftSeals(header, opts.validators)
  return {
    header,
    evidence: { basis: 'anchored', blockNumber, blockHash: computed, timestamp: Number(hexToBigInt(header.timestamp)), seal },
  }
}

/**
 * Fixes one trusted block (`opts.at`), then runs `read`, whose every storage read is proven against that block's
 * stateRoot. `read` may read in several rounds (e.g. an array's length, then its elements); all rounds use the same
 * block. Never throws.
 */
export async function proveAt<T>(opts: ProofOptions, read: (get: StorageReader) => Promise<T>): Promise<ProvenBlock<T>> {
  try {
    const { header, evidence } = await trustedHeader(opts)
    const stateRoot = header.stateRoot.toLowerCase() as Hex
    const blockTag = numberToHex(evidence.blockNumber)
    const get: StorageReader = async (contract, slots) => {
      if (!isAddress(contract)) throw new Error('invalid address')
      const padded = slots.map(s => pad(s, { size: 32 }))
      const out: Hex[] = []
      for (let i = 0; i < padded.length; i += SLOTS_PER_REQUEST) {
        const chunk = padded.slice(i, i + SLOTS_PER_REQUEST)
        const proof = await rpc<RpcProof>(opts.consortiumRpc, 'eth_getProof', [contract, chunk, blockTag])
        out.push(...verifyProofResponse(stateRoot, contract, chunk, proof))
      }
      return out
    }
    return { ok: true, value: await read(get), ...evidence }
  } catch (e) {
    const reason = e instanceof Error ? e.message : String(e)
    return e instanceof SealError ? { ok: false, reason, seal: e.seal } : { ok: false, reason }
  }
}

/** `contract`'s `slots` at the latest anchored block (or, with `at: 'sealed'`, the latest validator-sealed block). */
export async function proveAnchoredStorage(opts: ProofOptions & { contract: Hex; slots: Hex[] }): Promise<StorageProofResult> {
  if (!isAddress(opts.anchorRegistry) || !isAddress(opts.contract)) return { ok: false, reason: 'invalid address' }
  const r = await proveAt(opts, get => get(opts.contract, opts.slots))
  if (!r.ok) return { ok: false, reason: r.reason }
  const { value, ok: _ok, ...evidence } = r
  return { ok: true, ...evidence, values: value }
}

/** A decoded record proven at a trusted block, or why it could not be. */
export type Proven<D> = ({ state: 'proven' } & BlockEvidence & D) | { state: 'unavailable'; reason: string; seal?: SealCheck }

async function provenState<D extends object>(opts: ProofOptions, read: (get: StorageReader) => Promise<D>): Promise<Proven<D>> {
  const r = await proveAt(opts, read)
  if (!r.ok) return { state: 'unavailable', reason: r.reason, ...(r.seal ? { seal: r.seal } : {}) }
  const { ok: _ok, value, ...evidence } = r
  return { state: 'proven', ...evidence, ...value } as Proven<D>
}

// ---------------------------------------------------------------------------------------------
// Slot arithmetic and word decoding (src/layout.ts)

const { vars: VARS, structs: STRUCTS } = STORAGE_LAYOUT

function mappingSlot(key: bigint, slot: bigint): bigint {
  return hexToBigInt(keccak256(encodeAbiParameters([{ type: 'uint256' }, { type: 'uint256' }], [key, slot])))
}

const slotHex = (n: bigint): Hex => numberToHex(n, { size: 32 })

/** First element slot of a dynamic array whose length is at `lengthSlot`. */
const arrayData = (lengthSlot: bigint): bigint => hexToBigInt(keccak256(numberToHex(lengthSlot, { size: 32 })))

/** The struct's words at `base` (all of them, in order). */
const structWords = (base: bigint, words: number): Hex[] => Array.from({ length: words }, (_, i) => slotHex(base + BigInt(i)))

/** Field bytes (hex, no 0x) of a struct read as consecutive words. */
function field(words: Hex[], f: Field): string {
  const [slot, offset, bytes] = f
  const w = words[slot]
  if (w === undefined) throw new Error('struct word missing')
  const hex = pad(w, { size: 32 }).toLowerCase().slice(2)
  return hex.slice(64 - 2 * (offset + bytes), 64 - 2 * offset)
}
const asHex = (h: string): Hex => `0x${h}`
const asNumber = (h: string) => Number(BigInt(`0x${h}`))
const asBool = (h: string) => BigInt(`0x${h}`) !== 0n

// ---------------------------------------------------------------------------------------------
// DiplomaSBT (forge inspect DiplomaSBT storageLayout)

export type CredentialSlots = {
  owner: Hex
  credentialHash: Hex
  programId: Hex
  sourceRoot: Hex
  reasonHash: Hex
  subject: Hex
  packed: Hex // issuer (low 20 bytes) | semesterId (next 4) | revoked (next 1)
}

/** Storage slots of a diploma token. `Object.values()` gives the order decodeCredential expects. */
export function credentialSlots(tokenId: bigint): CredentialSlots {
  const base = mappingSlot(tokenId, BigInt(VARS.DiplomaSBT.credentials))
  return {
    owner: slotHex(mappingSlot(tokenId, BigInt(VARS.DiplomaSBT._owners))),
    credentialHash: slotHex(base),
    programId: slotHex(base + 1n),
    sourceRoot: slotHex(base + 2n),
    reasonHash: slotHex(base + 3n),
    subject: slotHex(base + 4n),
    packed: slotHex(base + 5n),
  }
}

export type DecodedCredential = {
  owner: Hex
  credentialHash: Hex
  programId: Hex
  sourceRoot: Hex
  reasonHash: Hex
  subject: Hex
  issuer: Hex
  semesterId: number
  revoked: boolean
}

/** Decode values read at `Object.values(credentialSlots(id))`, in that order. */
export function decodeCredential(values: Hex[]): DecodedCredential {
  if (values.length !== 7) throw new Error('expected 7 slot values')
  const [owner, ...words] = values.map(v => pad(v, { size: 32 }).toLowerCase() as Hex) as [Hex, ...Hex[]]
  const f = STRUCTS['DiplomaSBT.Credential'].fields
  return {
    owner: `0x${owner.slice(26)}`,
    credentialHash: asHex(field(words, f.credentialHash)),
    programId: asHex(field(words, f.programId)),
    sourceRoot: asHex(field(words, f.sourceRoot)),
    reasonHash: asHex(field(words, f.reasonHash)),
    subject: asHex(field(words, f.subject)),
    issuer: asHex(field(words, f.issuer)),
    semesterId: asNumber(field(words, f.semesterId)),
    revoked: asBool(field(words, f.revoked)),
  }
}

export type ProvenCredential = Proven<DecodedCredential>

/**
 * A diploma's credential and owner as stored in DiplomaSBT at the latest anchored block (or the latest sealed block,
 * `at: 'sealed'`). A token minted after that block reads as all zero (credentialHash 0x00…); wait for the next anchor.
 */
export async function proveCredential(opts: ProofOptions & { sbt: Hex; tokenId: bigint }): Promise<ProvenCredential> {
  return provenState(opts, async get => decodeCredential(await get(opts.sbt, Object.values(credentialSlots(opts.tokenId)))))
}

// ---------------------------------------------------------------------------------------------
// StudentCardRegistry (forge inspect StudentCardRegistry storageLayout)

export type CardSlots = {
  programId: Hex
  cardHash: Hex
  subject: Hex
  reasonHash: Hex
  holder: Hex // holder (low 20 bytes)
  packed: Hex // issuer (low 20 bytes) | semesterId (next 4) | issuedAt (next 8)
  validity: Hex // validUntil (low 8 bytes) | revokedAt (next 8)
  replacedBy: Hex
}

/** Storage slots of a KTM card. `Object.values()` gives the order decodeCard expects. */
export function cardSlots(cardId: bigint): CardSlots {
  const base = mappingSlot(cardId, BigInt(VARS.StudentCardRegistry.cards))
  return {
    programId: slotHex(base),
    cardHash: slotHex(base + 1n),
    subject: slotHex(base + 2n),
    reasonHash: slotHex(base + 3n),
    holder: slotHex(base + 4n),
    packed: slotHex(base + 5n),
    validity: slotHex(base + 6n),
    replacedBy: slotHex(base + 7n),
  }
}

/** StudentCardRegistry.card(id) as stored, numbers as numbers. */
export type DecodedCard = {
  programId: Hex
  cardHash: Hex
  subject: Hex
  reasonHash: Hex
  holder: Hex
  issuer: Hex
  semesterId: number
  issuedAt: number
  validUntil: number
  revokedAt: number
  replacedBy: number
}

/** Decode values read at `Object.values(cardSlots(id))`, in that order. */
export function decodeCard(values: Hex[]): DecodedCard {
  if (values.length !== 8) throw new Error('expected 8 slot values')
  const w = values.map(v => pad(v, { size: 32 }).toLowerCase() as Hex)
  const f = STRUCTS['StudentCardRegistry.Card'].fields
  return {
    programId: asHex(field(w, f.programId)),
    cardHash: asHex(field(w, f.cardHash)),
    subject: asHex(field(w, f.subject)),
    reasonHash: asHex(field(w, f.reasonHash)),
    holder: asHex(field(w, f.holder)),
    issuer: asHex(field(w, f.issuer)),
    semesterId: asNumber(field(w, f.semesterId)),
    issuedAt: asNumber(field(w, f.issuedAt)),
    validUntil: asNumber(field(w, f.validUntil)),
    revokedAt: asNumber(field(w, f.revokedAt)),
    replacedBy: asNumber(field(w, f.replacedBy)),
  }
}

export type ProvenCard = Proven<DecodedCard>

/**
 * A KTM card as stored in StudentCardRegistry at the latest anchored block (or the latest sealed block). A card issued
 * after that block reads as all zero (issuedAt 0); wait for the next anchor.
 */
export async function proveCard(opts: ProofOptions & { cards: Hex; cardId: bigint }): Promise<ProvenCard> {
  return provenState(opts, async get => decodeCard(await get(opts.cards, Object.values(cardSlots(opts.cardId)))))
}

// ---------------------------------------------------------------------------------------------
// AcademicAnchor: a program/semester report (forge inspect AcademicAnchor storageLayout)

/** At most this many entries per side are proven; a longer history reads as unavailable. */
export const MAX_REPORT_ENTRIES = 32

export type ReportEntry = { root: Hex; count: number; timestamp: number }

/** What AcademicAnchor holds for one program/semester, and the status it derives from it. */
export type DecodedReport = {
  /** AcademicAnchor.status(), recomputed from the proven entries and round flags */
  status: Status
  alignedRoot: Hex
  issuer: ReportEntry[]
  authority: ReportEntry[]
  issuerRevealed: boolean
  authorityRevealed: boolean
}

const nested = (programId: Hex, semesterId: number, slot: number) =>
  mappingSlot(BigInt(semesterId), mappingSlot(hexToBigInt(programId), BigInt(slot)))

/** Slots of a report's fixed part: both history lengths, the round word with the reveal flags, and alignedRoot. */
export function reportSlots(programId: Hex, semesterId: number) {
  const a = VARS.AcademicAnchor
  const roundFlagsWord = STRUCTS['AcademicAnchor.Round'].fields.issuerRevealed[0]
  return {
    issuerLength: slotHex(nested(programId, semesterId, a.issuerEntries)),
    authorityLength: slotHex(nested(programId, semesterId, a.authorityEntries)),
    roundFlags: slotHex(nested(programId, semesterId, a.rounds) + BigInt(roundFlagsWord)),
    alignedRoot: slotHex(nested(programId, semesterId, a.alignedRoot)),
  }
}

/** Slots of entry `index` of the history array whose length is at `lengthSlot`: root, then count | timestamp. */
export function reportEntrySlots(lengthSlot: Hex, index: number): { root: Hex; packed: Hex } {
  const e = STRUCTS['AcademicAnchor.Entry']
  const base = arrayData(hexToBigInt(lengthSlot)) + BigInt(index * e.words)
  return { root: slotHex(base + BigInt(e.fields.root[0])), packed: slotHex(base + BigInt(e.fields.count[0])) }
}

/** AcademicAnchor.status(programId, semesterId), computed the way the contract does. */
export function reportStatus(r: Omit<DecodedReport, 'status' | 'alignedRoot'>): Status {
  const x = r.issuer.at(-1)
  const y = r.authority.at(-1)
  if (!x || !y) return STATUS[0]
  const open = !(r.issuerRevealed && r.authorityRevealed)
  const same = x.root.toLowerCase() === y.root.toLowerCase() && x.count === y.count
  return same && !open ? STATUS[1] : STATUS[2]
}

export type ProvenReport = Proven<DecodedReport>

/**
 * A program/semester report as stored in AcademicAnchor at the latest anchored block (or the latest sealed block):
 * both histories, the round flags, alignedRoot, and the status they give. A report written after that block is
 * missing from it (shorter history, older or zero alignedRoot).
 */
export async function proveReport(opts: ProofOptions & { anchor: Hex; programId: Hex; semesterId: number }): Promise<ProvenReport> {
  return provenState(opts, async get => {
    const s = reportSlots(opts.programId, opts.semesterId)
    const [issuerLength, authorityLength, roundWord, alignedRoot] = (await get(opts.anchor, [
      s.issuerLength,
      s.authorityLength,
      s.roundFlags,
      s.alignedRoot,
    ])) as [Hex, Hex, Hex, Hex]
    const lengths = [hexToBigInt(issuerLength), hexToBigInt(authorityLength)]
    if (lengths.some(n => n > BigInt(MAX_REPORT_ENTRIES))) throw new Error(`history longer than ${MAX_REPORT_ENTRIES} entries`)
    const [ni, na] = lengths.map(Number) as [number, number]
    const entrySlots = [
      ...Array.from({ length: ni }, (_, i) => reportEntrySlots(s.issuerLength, i)),
      ...Array.from({ length: na }, (_, i) => reportEntrySlots(s.authorityLength, i)),
    ]
    const values = entrySlots.length
      ? await get(
          opts.anchor,
          entrySlots.flatMap(e => [e.root, e.packed]),
        )
      : []
    const ef = STRUCTS['AcademicAnchor.Entry'].fields
    const entries: ReportEntry[] = entrySlots.map((_, i) => {
      // the entry's words as the struct sees them: [root, packed]
      const words = [values[2 * i] as Hex, values[2 * i + 1] as Hex]
      return {
        root: asHex(field(words, ef.root)),
        count: asNumber(field(words, ef.count)),
        timestamp: asNumber(field(words, ef.timestamp)),
      }
    })
    const rf = STRUCTS['AcademicAnchor.Round'].fields
    const round = { [rf.issuerRevealed[0]]: roundWord } as Record<number, Hex>
    const words = Array.from({ length: STRUCTS['AcademicAnchor.Round'].words }, (_, i) => round[i] ?? ZERO32)
    const r = {
      alignedRoot: pad(alignedRoot, { size: 32 }).toLowerCase() as Hex,
      issuer: entries.slice(0, ni),
      authority: entries.slice(ni),
      issuerRevealed: asBool(field(words, rf.issuerRevealed)),
      authorityRevealed: asBool(field(words, rf.authorityRevealed)),
    }
    return { ...r, status: reportStatus(r) }
  })
}

// ---------------------------------------------------------------------------------------------
// PaymentLedger: a payment entry and its refund (forge inspect PaymentLedger storageLayout)

const pairKey = (a: Hex, b: Hex) => hexToBigInt(keccak256(encodeAbiParameters([{ type: 'bytes32' }, { type: 'bytes32' }], [a, b])))

/** Slots of PaymentLedger entries[key] (2 words) then refunds[key] (5 words), key = keccak256(abi.encode(programId, receipt)). */
export function ledgerSlots(programId: Hex, receipt: Hex): Hex[] {
  const key = pairKey(programId, receipt)
  return [
    ...structWords(mappingSlot(key, BigInt(VARS.PaymentLedger.entries)), STRUCTS['PaymentLedger.Entry'].words),
    ...structWords(mappingSlot(key, BigInt(VARS.PaymentLedger.refunds)), STRUCTS['PaymentLedger.Refund'].words),
  ]
}

/** PaymentLedger.entry + refund as stored, numbers as numbers. */
export type DecodedLedger = {
  entry: { programId: Hex; feeType: number; bankAt: number; campusAt: number }
  refund: { state: number; recipient: Hex; refundReceipt: Hex; amountHash: Hex; receivedHash: Hex; recordedAt: number; confirmedAt: number }
}

/** Decode values read at `ledgerSlots(programId, receipt)`, in that order. */
export function decodeLedger(values: Hex[]): DecodedLedger {
  const ew = STRUCTS['PaymentLedger.Entry'].words
  if (values.length !== ew + STRUCTS['PaymentLedger.Refund'].words) throw new Error('expected 7 slot values')
  const e = values.slice(0, ew)
  const r = values.slice(ew)
  const ef = STRUCTS['PaymentLedger.Entry'].fields
  const rf = STRUCTS['PaymentLedger.Refund'].fields
  return {
    entry: {
      programId: asHex(field(e, ef.programId)),
      feeType: asNumber(field(e, ef.feeType)),
      bankAt: asNumber(field(e, ef.bankAt)),
      campusAt: asNumber(field(e, ef.campusAt)),
    },
    refund: {
      state: asNumber(field(r, rf.state)),
      recipient: asHex(field(r, rf.recipient)),
      refundReceipt: asHex(field(r, rf.refundReceipt)),
      amountHash: asHex(field(r, rf.amountHash)),
      receivedHash: asHex(field(r, rf.receivedHash)),
      recordedAt: asNumber(field(r, rf.recordedAt)),
      confirmedAt: asNumber(field(r, rf.confirmedAt)),
    },
  }
}

export type ProvenLedger = Proven<DecodedLedger>

/** A payment's PaymentLedger entry and refund at the latest anchored (or sealed) block; a later one reads as zero. */
export async function proveLedger(opts: ProofOptions & { payments: Hex; programId: Hex; receipt: Hex }): Promise<ProvenLedger> {
  return provenState(opts, async get => decodeLedger(await get(opts.payments, ledgerSlots(opts.programId, opts.receipt))))
}

// ---------------------------------------------------------------------------------------------
// EducationFund: a disbursement and its fund's name hash (forge inspect EducationFund storageLayout)

/** Slot of EducationFund funds[fundId].nameHash. */
export const fundNameSlot = (fundId: Hex): Hex =>
  slotHex(mappingSlot(hexToBigInt(fundId), BigInt(VARS.EducationFund.funds)) + BigInt(STRUCTS['EducationFund.Fund'].fields.nameHash[0]))

/**
 * Slots of EducationFund disbursements[keccak256(abi.encode(fundId, semesterId, nimHash))] (7 words), then
 * funds[fundId].nameHash.
 */
export function disbursementSlots(fundId: Hex, semesterId: number, nimHash: Hex): Hex[] {
  const key = hexToBigInt(
    keccak256(encodeAbiParameters([{ type: 'bytes32' }, { type: 'uint32' }, { type: 'bytes32' }], [fundId, semesterId, nimHash])),
  )
  return [
    ...structWords(mappingSlot(key, BigInt(VARS.EducationFund.disbursements)), STRUCTS['EducationFund.Disbursement'].words),
    fundNameSlot(fundId),
  ]
}

export type DecodedDisbursement = {
  disbursement: {
    state: number
    programId: Hex
    recipient: Hex
    amountHash: Hex
    receivedHash: Hex
    receipt: Hex
    authorizedAt: number
    settledAt: number
    acknowledgedAt: number
  }
  nameHash: Hex
}

/** Decode values read at `disbursementSlots(…)`, in that order. */
export function decodeDisbursement(values: Hex[]): DecodedDisbursement {
  const dw = STRUCTS['EducationFund.Disbursement'].words
  if (values.length !== dw + 1) throw new Error('expected 8 slot values')
  const d = values.slice(0, dw)
  const f = STRUCTS['EducationFund.Disbursement'].fields
  return {
    disbursement: {
      state: asNumber(field(d, f.state)),
      programId: asHex(field(d, f.programId)),
      recipient: asHex(field(d, f.recipient)),
      amountHash: asHex(field(d, f.amountHash)),
      receivedHash: asHex(field(d, f.receivedHash)),
      receipt: asHex(field(d, f.receipt)),
      authorizedAt: asNumber(field(d, f.authorizedAt)),
      settledAt: asNumber(field(d, f.settledAt)),
      acknowledgedAt: asNumber(field(d, f.acknowledgedAt)),
    },
    nameHash: pad(values[dw] as Hex, { size: 32 }).toLowerCase() as Hex,
  }
}

export type ProvenDisbursement = Proven<DecodedDisbursement>

/** A fund disbursement at the latest anchored (or sealed) block; one authorized after it reads as state 0. */
export async function proveDisbursement(
  opts: ProofOptions & { fund: Hex; fundId: Hex; semesterId: number; nimHash: Hex },
): Promise<ProvenDisbursement> {
  return provenState(opts, async get =>
    decodeDisbursement(await get(opts.fund, disbursementSlots(opts.fundId, opts.semesterId, opts.nimHash))),
  )
}

// ---------------------------------------------------------------------------------------------
// DocumentRegistry: every program's record of a file hash (forge inspect DocumentRegistry storageLayout)

/** At most this many programs' records of one hash are proven; more read as unavailable. */
export const MAX_DOCUMENT_CLAIMS = 16

/** Slot of claimants[sha256].length; element i is at keccak256(slot) + i. */
export const claimantsSlot = (sha256: Hex): Hex => slotHex(mappingSlot(hexToBigInt(sha256), BigInt(VARS.DocumentRegistry.claimants)))

/** Slots of documents[keccak256(abi.encode(programId, sha256))] (5 words). */
export const documentSlots = (programId: Hex, sha256: Hex): Hex[] =>
  structWords(mappingSlot(pairKey(programId, sha256), BigInt(VARS.DocumentRegistry.documents)), STRUCTS['DocumentRegistry.Document'].words)

/** DocumentRegistry.Document as stored, `recordedAt` in unix seconds. */
export type DecodedDocument = { programId: Hex; kind: number; issuer: Hex; recordedAt: number; ref: Hex; revoked: boolean; reasonHash: Hex }

export function decodeDocument(values: Hex[]): DecodedDocument {
  if (values.length !== STRUCTS['DocumentRegistry.Document'].words) throw new Error('expected 5 slot values')
  const f = STRUCTS['DocumentRegistry.Document'].fields
  return {
    programId: asHex(field(values, f.programId)),
    kind: asNumber(field(values, f.kind)),
    issuer: asHex(field(values, f.issuer)),
    recordedAt: asNumber(field(values, f.recordedAt)),
    ref: asHex(field(values, f.ref)),
    revoked: asBool(field(values, f.revoked)),
    reasonHash: asHex(field(values, f.reasonHash)),
  }
}

export type ProvenDocuments = Proven<{ records: DecodedDocument[] }>

/**
 * DocumentRegistry.recordsOf(sha256) at the latest anchored (or sealed) block: the claimant programs in order, then each
 * one's record (revocation included). A record written after that block is missing from it.
 */
export async function proveDocuments(opts: ProofOptions & { documents: Hex; sha256: Hex }): Promise<ProvenDocuments> {
  return provenState(opts, async get => {
    const lengthSlot = claimantsSlot(opts.sha256)
    const [length] = (await get(opts.documents, [lengthSlot])) as [Hex]
    const n = hexToBigInt(length)
    if (n > BigInt(MAX_DOCUMENT_CLAIMS)) throw new Error(`more than ${MAX_DOCUMENT_CLAIMS} records of this hash`)
    const first = arrayData(hexToBigInt(lengthSlot))
    const programs = n
      ? await get(
          opts.documents,
          Array.from({ length: Number(n) }, (_, i) => slotHex(first + BigInt(i))),
        )
      : []
    const words = programs.length
      ? await get(
          opts.documents,
          programs.flatMap(p => documentSlots(pad(p, { size: 32 }), opts.sha256)),
        )
      : []
    const size = STRUCTS['DocumentRegistry.Document'].words
    return { records: programs.map((_, i) => decodeDocument(words.slice(i * size, (i + 1) * size))) }
  })
}
