import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { afterEach, test } from 'node:test'
import { anchorRegistryAbi } from '@elise/chain'
import { decodeFunctionData, encodeAbiParameters, encodeFunctionResult, getAddress, type Hex, keccak256, toRlp } from 'viem'
import {
  cardSlots,
  credentialSlots,
  decodeCard,
  decodeCredential,
  EMPTY_TRIE_ROOT,
  headerHash,
  proveAnchoredStorage,
  proveCard,
  proveCredential,
  type RpcHeader,
  type RpcProof,
  verifyAccount,
  verifyMptProof,
  verifyProofResponse,
} from '../src/index.ts'

type Fixture = {
  header: RpcHeader & { hash: Hex }
  contract: Hex
  slots: Hex[]
  expected: Hex[]
  proof: RpcProof & { storageProof: { key: Hex; value: Hex; proof: Hex[] }[] }
  missingAccount: RpcProof
  credentialProof: RpcProof
  cardProof: RpcProof
}
const fx: Fixture = JSON.parse(readFileSync(new URL('./fixture.json', import.meta.url), 'utf8'))
const clone = <T>(v: T): T => structuredClone(v)
const ZERO32 = `0x${'0'.repeat(64)}` as Hex
const sp = (p: RpcProof, i: number) => p.storageProof[i]!

/** Flip one hex digit in the middle of a node so it no longer hashes to its parent's reference. */
const tamper = (node: Hex): Hex => {
  const i = Math.floor(node.length / 2)
  return `${node.slice(0, i)}${node[i] === '0' ? '1' : '0'}${node.slice(i + 1)}` as Hex
}

test('header hash is recomputed from RLP fields (all fork fields up to requestsHash)', () => {
  for (const f of ['baseFeePerGas', 'withdrawalsRoot', 'blobGasUsed', 'excessBlobGas', 'parentBeaconBlockRoot', 'requestsHash'])
    assert.ok(f in fx.header, f)
  assert.equal(headerHash(fx.header), fx.header.hash)
  // the returned `hash` field plays no part
  assert.equal(headerHash({ ...fx.header, hash: ZERO32 }), fx.header.hash)
  assert.notEqual(headerHash({ ...fx.header, gasUsed: '0x1' }), fx.header.hash)
  assert.notEqual(headerHash({ ...fx.header, stateRoot: ZERO32 }), fx.header.hash)
  // dropping the newest field changes the hash; a gap in the fork sequence is rejected
  assert.notEqual(headerHash({ ...fx.header, requestsHash: undefined }), fx.header.hash)
  assert.throws(() => headerHash({ ...fx.header, withdrawalsRoot: undefined }), /present after a missing/)
  assert.throws(() => headerHash({ ...fx.header, miner: '0x12' }), /20 bytes/)
})

test('valid account + storage proof yields the values eth_getStorageAt reported', () => {
  const values = verifyProofResponse(fx.header.stateRoot, fx.contract, fx.slots, fx.proof)
  assert.deepEqual(
    values,
    fx.expected.map(v => v.toLowerCase()),
  )
  assert.notEqual(values[0], ZERO32, 'fixture should include a non-zero slot')
  const acct = verifyAccount(fx.header.stateRoot, fx.contract, fx.proof.accountProof)
  assert.equal(acct.exists, true)
  assert.notEqual(acct.storageRoot, EMPTY_TRIE_ROOT)
})

test('RPC-reported values are ignored; tampered proof nodes are rejected', () => {
  const lying = clone(fx.proof)
  sp(lying, 0).value = '0xdeadbeef'
  sp(lying, 1).value = '0x1'
  assert.deepEqual(
    verifyProofResponse(fx.header.stateRoot, fx.contract, fx.slots, lying),
    fx.expected.map(v => v.toLowerCase()),
  )

  const badStorage = clone(fx.proof)
  const nodes = sp(badStorage, 0).proof
  nodes[nodes.length - 1] = tamper(nodes[nodes.length - 1]!)
  assert.throws(() => verifyProofResponse(fx.header.stateRoot, fx.contract, fx.slots, badStorage), /does not match its parent hash/)

  const badAccount = clone(fx.proof)
  badAccount.accountProof[0] = tamper(badAccount.accountProof[0]!)
  assert.throws(() => verifyProofResponse(fx.header.stateRoot, fx.contract, fx.slots, badAccount), /does not match its parent hash/)

  const truncated = clone(fx.proof)
  sp(truncated, 0).proof.pop()
  assert.throws(() => verifyProofResponse(fx.header.stateRoot, fx.contract, fx.slots, truncated), /proof ends/)

  // a different stateRoot (e.g. an unanchored header) cannot validate the same proof
  assert.throws(() => verifyProofResponse(ZERO32, fx.contract, fx.slots, fx.proof))
  // a proof for another slot is not accepted in place of the requested one
  const swapped = clone(fx.proof)
  swapped.storageProof.reverse()
  assert.throws(() => verifyProofResponse(fx.header.stateRoot, fx.contract, fx.slots, swapped), /different slot/)
  assert.throws(() => verifyProofResponse(fx.header.stateRoot, fx.missingAccount.address, fx.slots, fx.proof), /different address/)
})

test('exclusion proofs: empty slot and missing account both read as zero', () => {
  assert.equal(fx.expected[1]!.toLowerCase(), ZERO32)
  assert.equal(verifyProofResponse(fx.header.stateRoot, fx.contract, fx.slots, fx.proof)[1], ZERO32)
  const missing = verifyAccount(fx.header.stateRoot, fx.missingAccount.address, fx.missingAccount.accountProof)
  assert.equal(missing.exists, false)
  assert.equal(missing.storageRoot, EMPTY_TRIE_ROOT)
  assert.deepEqual(verifyProofResponse(fx.header.stateRoot, fx.missingAccount.address, [ZERO32], fx.missingAccount), [ZERO32])
})

test('synthetic trie: extension + branch + inline (<32 byte) leaves', () => {
  // keys 0x01 -> 0x05 and 0x02 -> 0x07: extension [0] -> branch {1: leaf, 2: leaf}, all inline
  const leaf = (v: Hex) => ['0x20', v] as Hex[] // hex-prefix: leaf, even, empty remaining path
  const branch: (Hex | Hex[])[] = Array.from({ length: 17 }, () => '0x' as Hex)
  branch[1] = leaf('0x05')
  branch[2] = leaf('0x07')
  const root = toRlp(['0x10', branch] as never) // hex-prefix: extension, odd, path [0]
  const rootHash = keccak256(root)
  assert.equal(verifyMptProof(rootHash, '0x01', [root]), '0x05')
  assert.equal(verifyMptProof(rootHash, '0x02', [root]), '0x07')
  assert.equal(verifyMptProof(rootHash, '0x03', [root]), null) // empty branch child
  assert.equal(verifyMptProof(rootHash, '0x13', [root]), null) // diverges at the extension
  assert.throws(() => verifyMptProof(rootHash, '0x01', [root, root]), /extra nodes/)
  assert.equal(verifyMptProof(EMPTY_TRIE_ROOT, '0x01', []), null)
  assert.equal(verifyMptProof(EMPTY_TRIE_ROOT, '0x01', ['0x80']), null)
  assert.throws(() => verifyMptProof(rootHash, '0x01', []), /empty proof/)
})

test('DiplomaSBT credential slots and decoding (owners at slot 2, credentials at slot 8)', () => {
  const s = credentialSlots(1n)
  const slotOf = (k: bigint, p: bigint) => keccak256(encodeAbiParameters([{ type: 'uint256' }, { type: 'uint256' }], [k, p]))
  assert.equal(s.owner, slotOf(1n, 2n))
  const base = BigInt(slotOf(1n, 8n))
  assert.deepEqual(
    [s.credentialHash, s.programId, s.sourceRoot, s.reasonHash, s.subject, s.packed].map(BigInt),
    [0n, 1n, 2n, 3n, 4n, 5n].map(i => base + i),
  )
  const issuer = '70997970c51812dc3a010c7d01b50e0d17dc79c8'
  // revoked (1 byte) | semesterId (4 bytes, 20251 = 0x4f1b) | issuer (20 bytes), right-aligned
  const packed = `0x${'0'.repeat(14)}01${'00004f1b'}${issuer}` as Hex
  const h = (n: number) => `0x${n.toString(16).padStart(64, '0')}` as Hex
  const c = decodeCredential([`0x${'0'.repeat(24)}${'ab'.repeat(20)}`, h(1), h(2), h(3), h(4), h(5), packed])
  assert.equal(c.owner, `0x${'ab'.repeat(20)}`)
  assert.equal(c.subject, h(5))
  assert.equal(c.issuer, `0x${issuer}`)
  assert.equal(c.semesterId, 20251)
  assert.equal(c.revoked, true)
  assert.equal(decodeCredential(Array(7).fill(ZERO32)).revoked, false)
  assert.throws(() => decodeCredential([ZERO32]), /7 slot values/)
})

test('StudentCardRegistry card slots and decoding (cards at slot 3, 8 slots per card)', () => {
  const s = cardSlots(7n)
  const base = BigInt(keccak256(encodeAbiParameters([{ type: 'uint256' }, { type: 'uint256' }], [7n, 3n])))
  assert.deepEqual(
    Object.values(s).map(BigInt),
    [0n, 1n, 2n, 3n, 4n, 5n, 6n, 7n].map(i => base + i),
  )
  const issuer = '70997970c51812dc3a010c7d01b50e0d17dc79c8'
  const holder = 'dd2fd4581271e230360230f9337d5c0430bf44c0'
  const h = (n: number) => `0x${n.toString(16).padStart(64, '0')}` as Hex
  const u64 = (n: number) => n.toString(16).padStart(16, '0')
  // issuedAt (8 bytes) | semesterId (4 bytes, 20251 = 0x4f1b) | issuer (20 bytes), right-aligned
  const packed = `0x${u64(1_760_000_000)}00004f1b${issuer}` as Hex
  // revokedAt (8 bytes) | validUntil (8 bytes), right-aligned
  const validity = `0x${'0'.repeat(32)}${u64(1_770_000_000)}${u64(1_790_000_000)}` as Hex
  const c = decodeCard([h(1), h(2), h(3), h(4), `0x${'0'.repeat(24)}${holder}`, packed, validity, h(9)])
  assert.deepEqual(c, {
    programId: h(1),
    cardHash: h(2),
    subject: h(3),
    reasonHash: h(4),
    holder: `0x${holder}`,
    issuer: `0x${issuer}`,
    semesterId: 20251,
    issuedAt: 1_760_000_000,
    validUntil: 1_790_000_000,
    revokedAt: 1_770_000_000,
    replacedBy: 9,
  })
  const empty = decodeCard(Array(8).fill(ZERO32))
  assert.equal(empty.issuedAt, 0)
  assert.equal(empty.revokedAt, 0)
  assert.throws(() => decodeCard([ZERO32]), /8 slot values/)
})

// ---- proveAnchoredStorage over a scripted JSON-RPC (no chain needed) ----

const REGISTRY = getAddress('0xe7f1725e7734ce288f8367e1bb143e90bb3f0512')
const realFetch = globalThis.fetch
afterEach(() => {
  globalThis.fetch = realFetch
})

/** Public chain answers AnchorRegistry.latest(); consortium answers header + proof, optionally lying. */
function scriptRpc(opts: { anchored?: { number: bigint; hash: Hex }; header?: RpcHeader; proof?: RpcProof } = {}) {
  const anchored = opts.anchored ?? { number: BigInt(fx.header.number), hash: fx.header.hash }
  const calls: string[] = []
  globalThis.fetch = (async (url: string, init: { body: string }) => {
    const { method, params } = JSON.parse(init.body) as { method: string; params: unknown[] }
    calls.push(`${new URL(url).host}:${method}`)
    let result: unknown
    if (method === 'eth_call') {
      const call = params[0] as { to: Hex; data: Hex }
      assert.equal(call.to, REGISTRY)
      assert.equal(decodeFunctionData({ abi: anchorRegistryAbi, data: call.data }).functionName, 'latest')
      result = encodeFunctionResult({ abi: anchorRegistryAbi, functionName: 'latest', result: [anchored.number, anchored.hash] })
    } else if (method === 'eth_getBlockByNumber') {
      assert.equal(BigInt(params[0] as Hex), anchored.number)
      result = opts.header ?? fx.header
    } else if (method === 'eth_getProof') {
      result = opts.proof ?? fx.proof
    } else throw new Error(`unexpected ${method}`)
    return new Response(JSON.stringify({ jsonrpc: '2.0', id: 1, result }))
  }) as typeof fetch
  return calls
}
const prove = (slots = fx.slots) =>
  proveAnchoredStorage({
    consortiumRpc: 'http://consortium.test',
    publicRpc: 'http://public.test',
    anchorRegistry: REGISTRY,
    contract: fx.contract,
    slots,
  })

test('proveAnchoredStorage: anchored hash → header → proofs, values from the trie', async () => {
  const calls = scriptRpc()
  const r = await prove()
  assert.ok(r.ok, r.ok ? '' : r.reason)
  assert.equal(r.blockNumber, BigInt(fx.header.number))
  assert.equal(r.blockHash, fx.header.hash)
  assert.deepEqual(
    r.values,
    fx.expected.map(v => v.toLowerCase()),
  )
  assert.deepEqual(calls, ['public.test:eth_call', 'consortium.test:eth_getBlockByNumber', 'consortium.test:eth_getProof'])
})

test('proveAnchoredStorage fails closed on a header, proof or anchor it cannot tie together', async () => {
  scriptRpc({ header: { ...fx.header, stateRoot: ZERO32 } })
  let r = await prove()
  assert.equal(r.ok, false)
  assert.match((r as { reason: string }).reason, /does not match anchored hash/)

  scriptRpc({ header: { ...fx.header, number: '0x1' } })
  assert.match(((await prove()) as { reason: string }).reason, /different block number/)

  const lying = clone(fx.proof)
  const nodes = sp(lying, 0).proof
  nodes[0] = tamper(nodes[0]!)
  scriptRpc({ proof: lying })
  assert.match(((await prove()) as { reason: string }).reason, /does not match its parent hash/)

  scriptRpc({ anchored: { number: 0n, hash: ZERO32 } })
  assert.match(((await prove()) as { reason: string }).reason, /no consortium block has been anchored/)

  r = await proveAnchoredStorage({ consortiumRpc: 'x', publicRpc: 'y', anchorRegistry: '0x12' as Hex, contract: fx.contract, slots: [] })
  assert.deepEqual(r, { ok: false, reason: 'invalid address' })

  globalThis.fetch = (async () => new Response('down', { status: 502 })) as unknown as typeof fetch
  assert.match(((await prove()) as { reason: string }).reason, /HTTP 502/)
})

test('proveCredential: decodes the anchored slots; a token not minted by that block reads as all zero', async () => {
  // the fixture contract is no DiplomaSBT, so token #1's slots are exclusion proofs against a real storage trie
  scriptRpc({ proof: fx.credentialProof })
  const opts = {
    consortiumRpc: 'http://consortium.test',
    publicRpc: 'http://public.test',
    anchorRegistry: REGISTRY,
    sbt: fx.contract,
    tokenId: 1n,
  }
  const r = await proveCredential(opts)
  assert.equal(r.state, 'proven')
  if (r.state !== 'proven') return
  assert.equal(r.blockNumber, BigInt(fx.header.number))
  assert.equal(BigInt(r.credentialHash), 0n)
  assert.equal(r.revoked, false)

  scriptRpc({ proof: fx.credentialProof })
  assert.equal((await proveCredential({ ...opts, tokenId: 2n })).state, 'unavailable') // proofs for other slots
})

test('proveCard: a card issued after the anchored block reads as all zero; proofs for other slots fail closed', async () => {
  // the fixture contract is no StudentCardRegistry, so card #1's slots are exclusion proofs against a real storage trie
  scriptRpc({ proof: fx.cardProof })
  const opts = {
    consortiumRpc: 'http://consortium.test',
    publicRpc: 'http://public.test',
    anchorRegistry: REGISTRY,
    cards: fx.contract,
    cardId: 1n,
  }
  const r = await proveCard(opts)
  assert.equal(r.state, 'proven')
  if (r.state !== 'proven') return
  assert.equal(r.blockNumber, BigInt(fx.header.number))
  assert.equal(r.issuedAt, 0)
  assert.equal(BigInt(r.cardHash), 0n)

  scriptRpc({ proof: fx.cardProof })
  const other = await proveCard({ ...opts, cardId: 2n })
  assert.equal(other.state, 'unavailable')
  assert.match((other as { reason: string }).reason, /different slot/)

  scriptRpc({ proof: fx.credentialProof })
  assert.equal((await proveCard(opts)).state, 'unavailable')
})
