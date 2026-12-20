// The QBFT hash rule and eth_getProof, against a block of a real Hyperledger Besu QBFT network (test/fixture-besu.json,
// written by `scripts/capture-fixture.ts --besu`): its extraData carries the commit seals of three validators.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { afterEach, test } from 'node:test'
import { anchorRegistryAbi } from '@elise/chain'
import { CONSORTIUM_VALIDATORS_FILE, readValidators } from '@elise/chain/node'
import { encodeFunctionResult, fromRlp, getAddress, type Hex, toRlp } from 'viem'
import {
  credentialSlots,
  headerHash,
  headerHashes,
  type PinnedValidator,
  parseQbftExtraData,
  proveAnchoredStorage,
  proveAt,
  qbftHeaderHash,
  qbftQuorum,
  type RpcHeader,
  type RpcProof,
  verifyAccount,
  verifyProofResponse,
  verifyQbftSeals,
} from '../src/index.ts'

type Fixture = {
  note: string
  header: RpcHeader & { hash: Hex }
  contract: Hex
  slots: Hex[]
  expected: Hex[]
  proof: RpcProof
  missingAccount: RpcProof
  credentialProof: RpcProof
}
const fx: Fixture = JSON.parse(readFileSync(new URL('./fixture-besu.json', import.meta.url), 'utf8'))
const ZERO32 = `0x${'0'.repeat(64)}` as Hex
type Extra = [Hex, Hex[], Hex[], Hex, Hex[]]
const extra = (h: RpcHeader) => fromRlp(h.extraData, 'hex') as unknown as Extra
const withExtra = (e: Extra): RpcHeader => ({ ...fx.header, extraData: toRlp(e as never) })

test('the fixture is a sealed Besu QBFT block', () => {
  assert.match(fx.note, /^besu\//)
  const [vanity, validators, vote, round, seals] = extra(fx.header)
  assert.equal(vanity.length, 66)
  assert.equal(validators.length, 4)
  assert.deepEqual(vote, [])
  assert.equal(round, '0x')
  assert.ok(seals.length >= 3, 'a quorum of 4 validators is 3 commit seals')
  assert.equal(fx.header.mixHash, '0x63746963616c2062797a616e74696e65206661756c7420746f6c6572616e6365')
})

test("Besu's block hash is keccak256(RLP(header)) with the commit seals left out of extraData", () => {
  assert.notEqual(headerHash(fx.header), fx.header.hash, 'the plain Ethereum rule does not give the Besu hash')
  assert.equal(qbftHeaderHash(fx.header), fx.header.hash)
  assert.equal(qbftHeaderHash({ ...fx.header, hash: ZERO32 }), fx.header.hash)
  assert.deepEqual(
    headerHashes(fx.header).map(x => x.rule),
    ['ethereum', 'qbft'],
  )

  // the seals are outside the hash (they sign it): other or no seals give the same hash
  const [vanity, validators, vote, round, seals] = extra(fx.header)
  assert.equal(qbftHeaderHash(withExtra([vanity, validators, vote, round, []])), fx.header.hash)
  assert.equal(qbftHeaderHash(withExtra([vanity, validators, vote, round, seals.slice(1)])), fx.header.hash)
  // everything else is inside: state, validators, vote, round, vanity
  assert.notEqual(qbftHeaderHash({ ...fx.header, stateRoot: ZERO32 }), fx.header.hash)
  assert.notEqual(qbftHeaderHash(withExtra([vanity, validators.slice(1), vote, round, seals])), fx.header.hash)
  assert.notEqual(qbftHeaderHash(withExtra([vanity, validators, vote, '0x01', seals])), fx.header.hash)
  assert.notEqual(qbftHeaderHash(withExtra([vanity, validators, [validators[0]!, '0x'], round, seals])), fx.header.hash)
  assert.notEqual(qbftHeaderHash(withExtra([ZERO32, validators, vote, round, seals])), fx.header.hash)

  // not QBFT extra data: only the Ethereum rule applies
  assert.throws(() => qbftHeaderHash({ ...fx.header, extraData: '0x' }), /QBFT/)
  assert.throws(() => qbftHeaderHash({ ...fx.header, extraData: toRlp([vanity, validators, vote, round]) as Hex }), /QBFT/)
  assert.deepEqual(
    headerHashes({ ...fx.header, extraData: '0x1234' }).map(x => x.rule),
    ['ethereum'],
  )
})

test("Besu's eth_getProof verifies against the header's stateRoot (storage, empty slot, missing account)", () => {
  const values = verifyProofResponse(fx.header.stateRoot, fx.contract, fx.slots, fx.proof)
  assert.deepEqual(
    values,
    fx.expected.map(v => v.toLowerCase()),
  )
  assert.notEqual(values[0], ZERO32)
  assert.equal(values[1], ZERO32)
  assert.equal(verifyAccount(fx.header.stateRoot, fx.missingAccount.address, fx.missingAccount.accountProof).exists, false)
  assert.deepEqual(
    verifyProofResponse(fx.header.stateRoot, fx.contract, Object.values(credentialSlots(1n)), fx.credentialProof),
    Array(7).fill(ZERO32),
  )
})

const realFetch = globalThis.fetch
afterEach(() => {
  globalThis.fetch = realFetch
})

test('proveAnchoredStorage accepts a Besu block anchored by its RPC hash, and only that block', async () => {
  const registry = getAddress('0xe7f1725e7734ce288f8367e1bb143e90bb3f0512')
  const serve = (header: RpcHeader) => {
    globalThis.fetch = (async (_url: string, init: { body: string }) => {
      const { method } = JSON.parse(init.body) as { method: string }
      const result =
        method === 'eth_call'
          ? encodeFunctionResult({ abi: anchorRegistryAbi, functionName: 'latest', result: [BigInt(fx.header.number), fx.header.hash] })
          : method === 'eth_getBlockByNumber'
            ? header
            : fx.proof
      return new Response(JSON.stringify({ jsonrpc: '2.0', id: 1, result }))
    }) as typeof fetch
  }
  const prove = () =>
    proveAnchoredStorage({
      consortiumRpc: 'http://besu.test',
      publicRpc: 'http://public.test',
      anchorRegistry: registry,
      contract: fx.contract,
      slots: fx.slots,
    })

  serve(fx.header)
  const r = await prove()
  assert.ok(r.ok, r.ok ? '' : r.reason)
  assert.equal(r.blockHash, fx.header.hash)
  assert.deepEqual(
    r.values,
    fx.expected.map(v => v.toLowerCase()),
  )

  serve({ ...fx.header, stateRoot: ZERO32 })
  const bad = await prove()
  assert.equal(bad.ok, false)
  assert.match((bad as { reason: string }).reason, /\(ethereum\), .*\(qbft\) does not match anchored hash/)
})

// ---- QBFT commit seals: each is a validator's signature over the QBFT block hash (seal list emptied, round kept) ----

/** The validator set docs/deployments pins for the consortium: the fixture block's seals must come from it. */
const PINNED: PinnedValidator[] = readValidators(CONSORTIUM_VALIDATORS_FILE, 902026)
const OUTSIDER = '0x000000000000000000000000000000000000bEEF' as Hex

test('parseQbftExtraData reads vanity, validators, round and seals; the pinned set is the genesis one', () => {
  assert.deepEqual(
    PINNED.map(v => v.name),
    ['Kemdikti', 'LLDIKTI', 'PTN', 'PTS'],
  )
  const e = parseQbftExtraData(fx.header.extraData)
  assert.equal(e.validators.length, 4)
  assert.deepEqual([...e.validators].map(a => a.toLowerCase()).sort(), PINNED.map(v => v.address.toLowerCase()).sort())
  assert.equal(e.round, 0n)
  assert.equal(e.seals.length, 3)
  assert.ok(e.seals.every(s => s.length === 132))
  assert.throws(() => parseQbftExtraData('0x'), /QBFT/)
  assert.equal(qbftQuorum(4), 3)
  assert.equal(qbftQuorum(7), 5)
  assert.equal(qbftQuorum(1), 1)
})

test('the commit seals of the Besu block recover to 3 of the 4 pinned validators over the QBFT block hash', async () => {
  const s = await verifyQbftSeals(fx.header, PINNED)
  assert.equal(s.state, 'sealed')
  if (s.state !== 'sealed') return
  assert.deepEqual(
    s.signers.map(v => v.name),
    ['Kemdikti', 'LLDIKTI', 'PTS'],
  )
  assert.deepEqual(s.unknownSigners, [])
  assert.equal(s.total, 4)
  assert.equal(s.quorum, 3)
})

test('seals count only distinct pinned signers over this exact header', async () => {
  const [vanity, validators, vote, round, seals] = extra(fx.header)
  // a signer outside the pinned set does not count towards the quorum
  const swapped = await verifyQbftSeals(fx.header, [...PINNED.slice(0, 3), { address: OUTSIDER, name: 'X' }])
  assert.equal(swapped.state, 'insufficient')
  if (swapped.state === 'insufficient') {
    assert.deepEqual(
      swapped.signers.map(v => v.name),
      ['Kemdikti', 'LLDIKTI'],
    )
    assert.deepEqual(swapped.unknownSigners, ['0x31dcc473c6285310a2a89c2a8e5d126527395ab0'])
  }
  // the same seal three times is one signer
  const repeated = withExtra([vanity, validators, vote, round, [seals[0]!, seals[0]!, seals[0]!]])
  assert.equal((await verifyQbftSeals(repeated, PINNED)).state, 'insufficient')
  // two seals are not a quorum of four
  assert.equal((await verifyQbftSeals(withExtra([vanity, validators, vote, round, seals.slice(0, 2)]), PINNED)).state, 'insufficient')
  // the seals sign the state root and the round: change either and they recover to strangers
  for (const h of [{ ...fx.header, stateRoot: ZERO32 }, withExtra([vanity, validators, vote, '0x01', seals])]) {
    const r = await verifyQbftSeals(h, PINNED)
    assert.equal(r.state, 'insufficient')
    if (r.state === 'insufficient') assert.equal(r.signers.length, 0)
  }
  // malformed seals are ignored, not fatal
  const junk = withExtra([vanity, validators, vote, round, ['0x1234', `0x${'00'.repeat(64)}05`, ...seals]])
  assert.equal((await verifyQbftSeals(junk, PINNED)).state, 'sealed')
})

test('no pinned set: unpinned; a non-QBFT header (anvil): seal check not applicable', async () => {
  assert.equal((await verifyQbftSeals(fx.header, [])).state, 'unpinned')
  assert.equal((await verifyQbftSeals(fx.header, null)).state, 'unpinned')
  const anvil = JSON.parse(readFileSync(new URL('./fixture.json', import.meta.url), 'utf8')).header as RpcHeader
  assert.equal((await verifyQbftSeals(anvil, PINNED)).state, 'notApplicable')
})

test("proveAt('sealed') proves storage at the latest block when a quorum of pinned validators sealed it", async () => {
  const serve = (header: RpcHeader) => {
    globalThis.fetch = (async (_url: string, init: { body: string }) => {
      const { method, params } = JSON.parse(init.body) as { method: string; params: unknown[] }
      if (method === 'eth_getBlockByNumber') assert.equal(params[0], 'latest')
      const result = method === 'eth_getBlockByNumber' ? header : method === 'eth_getProof' ? fx.proof : assert.fail(method)
      return new Response(JSON.stringify({ jsonrpc: '2.0', id: 1, result }))
    }) as typeof fetch
  }
  const opts = { consortiumRpc: 'http://besu.test', publicRpc: 'http://unused.test', anchorRegistry: OUTSIDER, at: 'sealed' as const }
  const read = (get: (c: Hex, s: Hex[]) => Promise<Hex[]>) => get(fx.contract, fx.slots)

  serve(fx.header)
  const r = await proveAt({ ...opts, validators: PINNED }, read)
  assert.ok(r.ok, r.ok ? '' : r.reason)
  assert.equal(r.basis, 'sealed')
  assert.equal(r.blockHash, fx.header.hash)
  assert.equal(r.seal.state, 'sealed')
  assert.deepEqual(
    r.value,
    fx.expected.map(v => v.toLowerCase()),
  )

  // without a pinned set, or with too few seals, the latest block is not trusted at all
  serve(fx.header)
  assert.match(((await proveAt(opts, read)) as { reason: string }).reason, /no pinned validator set/)
  const [vanity, validators, vote, round, seals] = extra(fx.header)
  serve(withExtra([vanity, validators, vote, round, seals.slice(0, 2)]))
  assert.match(((await proveAt({ ...opts, validators: PINNED }, read)) as { reason: string }).reason, /sealed by 2 of 4/)
  // a header whose seals hold but whose state was swapped no longer matches its seals
  serve({ ...fx.header, stateRoot: ZERO32 })
  assert.equal((await proveAt({ ...opts, validators: PINNED }, read)).ok, false)
})

test('the anchored Besu block also carries its seal check', async () => {
  globalThis.fetch = (async (_url: string, init: { body: string }) => {
    const { method } = JSON.parse(init.body) as { method: string }
    const result =
      method === 'eth_call'
        ? encodeFunctionResult({ abi: anchorRegistryAbi, functionName: 'latest', result: [BigInt(fx.header.number), fx.header.hash] })
        : method === 'eth_getBlockByNumber'
          ? fx.header
          : fx.proof
    return new Response(JSON.stringify({ jsonrpc: '2.0', id: 1, result }))
  }) as typeof fetch
  const r = await proveAnchoredStorage({
    consortiumRpc: 'http://besu.test',
    publicRpc: 'http://public.test',
    anchorRegistry: getAddress('0xe7f1725e7734ce288f8367e1bb143e90bb3f0512'),
    contract: fx.contract,
    slots: fx.slots,
    validators: PINNED,
  })
  assert.ok(r.ok, r.ok ? '' : r.reason)
  assert.equal(r.basis, 'anchored')
  assert.equal(r.seal.state, 'sealed')
})
