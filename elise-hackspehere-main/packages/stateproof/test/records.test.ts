// Grade report, payment + refund, fund disbursement and document records proven over real trie proofs: the JSON-RPC
// answers anvil gave are replayed from test/fixture-records.json (scripts/capture-records.ts).
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { afterEach, test } from 'node:test'
import { anchorRegistryAbi } from '@elise/chain'
import { encodeFunctionResult, type Hex } from 'viem'
import { decodeLedger, type ProofOptions, proveDisbursement, proveDocuments, proveLedger, proveReport, reportStatus } from '../src/index.ts'

type Call = { method: string; params: unknown[]; result: unknown }
const fx = JSON.parse(readFileSync(new URL('./fixture-records.json', import.meta.url), 'utf8')) as {
  header: { number: Hex; hash: Hex }
  at: { anchor: Hex; payments: Hex; fund: Hex; documents: Hex }
  keys: { programId: Hex; semesterId: number; receipt: Hex; fundId: Hex; nimHash: Hex; sha256: Hex }
  expected: Record<string, unknown> & { report: Record<string, unknown> }
  rpc: Call[]
}
const { keys, at } = fx

const realFetch = globalThis.fetch
afterEach(() => {
  globalThis.fetch = realFetch
})

/** Replays the recorded consortium answers; `edit` may alter one before it is served. */
function replay(edit?: (c: Call) => unknown) {
  globalThis.fetch = (async (url: string, init: { body: string }) => {
    const { method, params } = JSON.parse(init.body) as { method: string; params: unknown[] }
    let result: unknown
    if (url === 'http://public.test') {
      result = encodeFunctionResult({ abi: anchorRegistryAbi, functionName: 'latest', result: [BigInt(fx.header.number), fx.header.hash] })
    } else {
      const c = fx.rpc.find(r => r.method === method && JSON.stringify(r.params) === JSON.stringify(params))
      if (!c) throw new Error(`no recorded answer for ${method} ${JSON.stringify(params)}`)
      result = edit ? edit(structuredClone(c)) : c.result
    }
    return new Response(JSON.stringify({ jsonrpc: '2.0', id: 1, result }))
  }) as typeof fetch
}
const opts: ProofOptions = {
  consortiumRpc: 'http://consortium.test',
  publicRpc: 'http://public.test',
  anchorRegistry: '0x00000000000000000000000000000000000a0c0e',
}
const lower = (v: unknown) => JSON.parse(JSON.stringify(v).toLowerCase())

test('proveReport: both histories, round flags and alignedRoot in two rounds of proofs; status recomputed', async () => {
  replay()
  const r = await proveReport({ ...opts, anchor: at.anchor, programId: keys.programId, semesterId: keys.semesterId })
  assert.equal(r.state, 'proven', r.state === 'unavailable' ? r.reason : '')
  if (r.state !== 'proven') return
  assert.equal(r.basis, 'anchored')
  assert.equal(r.blockNumber, BigInt(fx.header.number))
  assert.equal(r.seal.state, 'notApplicable')
  const { status, ...rest } = r
  assert.equal(status, 'SELARAS')
  for (const k of Object.keys(fx.expected.report)) assert.deepEqual(lower(rest[k as keyof typeof rest]), lower(fx.expected.report[k]), k)
  assert.equal(fx.rpc.filter(c => c.method === 'eth_getProof').length >= 2, true, 'lengths first, then the entries')
})

test('proveLedger, proveDisbursement, proveDocuments decode what was stored', async () => {
  replay()
  const l = await proveLedger({ ...opts, payments: at.payments, programId: keys.programId, receipt: keys.receipt })
  assert.equal(l.state, 'proven')
  if (l.state === 'proven') assert.deepEqual(lower({ entry: l.entry, refund: l.refund }), lower(fx.expected.ledger))

  const d = await proveDisbursement({ ...opts, fund: at.fund, fundId: keys.fundId, semesterId: keys.semesterId, nimHash: keys.nimHash })
  assert.equal(d.state, 'proven')
  if (d.state === 'proven') assert.deepEqual(lower({ disbursement: d.disbursement, nameHash: d.nameHash }), lower(fx.expected.disbursement))

  const docs = await proveDocuments({ ...opts, documents: at.documents, sha256: keys.sha256 })
  assert.equal(docs.state, 'proven')
  if (docs.state === 'proven') {
    assert.deepEqual(lower(docs.records), lower((fx.expected.documents as { records: unknown }).records))
    assert.deepEqual(
      docs.records.map(x => x.revoked),
      [false, true],
    )
  }
})

test('a lying consortium RPC makes the proof unavailable, never a different answer', async () => {
  // the RPC swaps the storage proofs of the second round (entries) for those of the first
  const first = fx.rpc.find(c => c.method === 'eth_getProof') as Call
  replay(c => (c.method === 'eth_getProof' && JSON.stringify(c.params) !== JSON.stringify(first.params) ? first.result : c.result))
  const r = await proveReport({ ...opts, anchor: at.anchor, programId: keys.programId, semesterId: keys.semesterId })
  assert.equal(r.state, 'unavailable')

  // a forged value next to a real proof is ignored: the value comes from the trie
  replay(c => {
    if (c.method !== 'eth_getProof') return c.result
    const p = c.result as { storageProof: { value: Hex }[] }
    for (const s of p.storageProof) s.value = '0x1'
    return p
  })
  const l = await proveLedger({ ...opts, payments: at.payments, programId: keys.programId, receipt: keys.receipt })
  assert.equal(l.state, 'proven')
  if (l.state === 'proven') assert.equal(l.entry.bankAt, (fx.expected.ledger as { entry: { bankAt: number } }).entry.bankAt)

  // a key the holder did not have: an exclusion proof would be needed, the recorded proofs are for other slots
  replay()
  const other = await proveLedger({ ...opts, payments: at.payments, programId: keys.programId, receipt: keys.sha256 })
  assert.equal(other.state, 'unavailable')
})

test('reportStatus follows AcademicAnchor.status', () => {
  const e = (root: string, count: number) => ({ root: `0x${root.repeat(64)}` as Hex, count, timestamp: 1 })
  const base = { issuerRevealed: true, authorityRevealed: true }
  assert.equal(reportStatus({ ...base, issuer: [], authority: [] }), 'MENUNGGU')
  assert.equal(reportStatus({ ...base, issuer: [e('a', 1)], authority: [] }), 'MENUNGGU')
  assert.equal(reportStatus({ ...base, issuer: [e('a', 1)], authority: [e('a', 1)] }), 'SELARAS')
  assert.equal(reportStatus({ ...base, issuer: [e('a', 1)], authority: [e('a', 2)] }), 'SELISIH')
  assert.equal(reportStatus({ ...base, issuer: [e('a', 1), e('b', 1)], authority: [e('a', 1)] }), 'SELISIH')
  assert.equal(reportStatus({ ...base, authorityRevealed: false, issuer: [e('a', 1)], authority: [e('a', 1)] }), 'SELISIH')
})

test('decoders reject the wrong number of words', () => {
  assert.throws(() => decodeLedger([]), /7 slot values/)
})
