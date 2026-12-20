// Writes test/fixture-records.json from a throwaway anvil: storage for a grade report (AcademicAnchor), a payment and
// its refund (PaymentLedger), a fund disbursement (EducationFund) and two programs' records of one file
// (DocumentRegistry), each written with anvil_setStorageAt at the slots src/layout.ts names, then proven by
// proveReport / proveLedger / proveDisbursement / proveDocuments against anvil while every JSON-RPC answer is
// recorded. The unit test replays those answers, so the multi-round reads and decoders run over real trie proofs.
// Which slots the real contracts use is pinned separately (test/layout.test.ts) and exercised end to end by tests/e2e.
//   pnpm --filter @elise/stateproof fixture:records      (needs Foundry in ~/.foundry/bin)
import { spawn } from 'node:child_process'
import { writeFileSync } from 'node:fs'
import { createServer } from 'node:net'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { anchorRegistryAbi } from '@elise/chain'
import { encodeFunctionResult, type Hex, keccak256, numberToHex, toHex } from 'viem'
import {
  claimantsSlot,
  disbursementSlots,
  documentSlots,
  type Field,
  ledgerSlots,
  proveDisbursement,
  proveDocuments,
  proveLedger,
  proveReport,
  reportEntrySlots,
  reportSlots,
  STORAGE_LAYOUT,
} from '../src/index.ts'

const RESERVED = new Set([3000, 3100, 8546, 8577, 18545, 18546])
const { structs: S } = STORAGE_LAYOUT

async function freePort(): Promise<number> {
  for (;;) {
    const port = await new Promise<number>((resolve, reject) => {
      const s = createServer()
      s.once('error', reject)
      s.listen(0, '127.0.0.1', () => {
        const p = (s.address() as { port: number }).port
        s.close(() => resolve(p))
      })
    })
    if (!RESERVED.has(port) && (port < 4700 || port > 4730)) return port
  }
}

const port = await freePort()
const url = `http://127.0.0.1:${port}`
const realFetch = globalThis.fetch
async function rpc<T>(method: string, params: unknown[]): Promise<T> {
  const res = await realFetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
  })
  const body = (await res.json()) as { result: T; error?: { message: string } }
  if (body.error) throw new Error(`${method}: ${body.error.message}`)
  return body.result
}

/** One 32-byte word holding `parts` at their [_, offset, bytes] positions. */
const word = (parts: [Field, bigint | number | boolean | Hex][]): Hex => {
  let w = 0n
  for (const [[, offset, bytes], v] of parts) {
    const n = typeof v === 'boolean' ? (v ? 1n : 0n) : BigInt(v)
    if (n >= 1n << BigInt(bytes * 8)) throw new Error('value does not fit its field')
    w |= n << BigInt(offset * 8)
  }
  return numberToHex(w, { size: 32 })
}
const h = (label: string) => keccak256(toHex(label))

const anvil = spawn(join(homedir(), '.foundry', 'bin', 'anvil'), ['--host', '127.0.0.1', '--port', String(port), '--chain-id', '31337'], {
  stdio: 'ignore',
})
try {
  for (let i = 0; ; i++) {
    if (
      await rpc('eth_chainId', []).then(
        () => true,
        () => false,
      )
    )
      break
    if (i > 100) throw new Error('anvil tidak bisa dijalankan')
    await new Promise(r => setTimeout(r, 100))
  }

  // one address per contract (no code needed for storage proofs)
  const at = {
    anchor: '0x00000000000000000000000000000000000a4c40' as Hex,
    payments: '0x00000000000000000000000000000000000b4e40' as Hex,
    fund: '0x00000000000000000000000000000000000f0e40' as Hex,
    documents: '0x00000000000000000000000000000000000d0c40' as Hex,
  }
  const writes: [Hex, Hex, Hex][] = []
  const set = (contract: Hex, slot: Hex, value: Hex) => {
    writes.push([contract, slot, value])
  }

  // --- a report: two campus entries, two PDDikti entries, both revealed, aligned on the second root
  const programId = h('KSA/S1-INFORMATIKA')
  const semesterId = 20251
  const entries = [
    { root: h('laporan v1'), count: 40, timestamp: 1_760_000_000 },
    { root: h('laporan v2'), count: 41, timestamp: 1_760_100_000 },
  ]
  const rs = reportSlots(programId, semesterId)
  const E = S['AcademicAnchor.Entry'].fields
  const R = S['AcademicAnchor.Round'].fields
  for (const lengthSlot of [rs.issuerLength, rs.authorityLength]) {
    set(at.anchor, lengthSlot, numberToHex(entries.length, { size: 32 }))
    entries.forEach((e, i) => {
      const s = reportEntrySlots(lengthSlot, i)
      set(at.anchor, s.root, e.root)
      set(
        at.anchor,
        s.packed,
        word([
          [E.count, e.count],
          [E.timestamp, e.timestamp],
        ]),
      )
    })
  }
  set(
    at.anchor,
    rs.roundFlags,
    word([
      [R.openedAt, 1_760_050_000],
      [R.issuerRevealed, true],
      [R.authorityRevealed, true],
    ]),
  )
  set(at.anchor, rs.alignedRoot, entries[1]!.root)

  // --- a payment, booked by the campus, refunded and confirmed
  const receipt = h('kwitansi #1')
  const ledger = {
    entry: { programId, feeType: 1, bankAt: 1_760_200_000, campusAt: 1_760_200_100 },
    refund: {
      state: 2,
      recipient: '0x00000000000000000000000000000000000ca5e5' as Hex,
      refundReceipt: h('refund #1'),
      amountHash: h('amount'),
      receivedHash: h('received'),
      recordedAt: 1_760_300_000,
      confirmedAt: 1_760_300_500,
    },
  }
  const PE = S['PaymentLedger.Entry'].fields
  const PR = S['PaymentLedger.Refund'].fields
  const ls = ledgerSlots(programId, receipt)
  const ledgerWords = [
    ledger.entry.programId,
    word([
      [PE.feeType, ledger.entry.feeType],
      [PE.bankAt, ledger.entry.bankAt],
      [PE.campusAt, ledger.entry.campusAt],
    ]),
    word([
      [PR.state, ledger.refund.state],
      [PR.recipient, ledger.refund.recipient],
    ]),
    ledger.refund.refundReceipt,
    ledger.refund.amountHash,
    ledger.refund.receivedHash,
    word([
      [PR.recordedAt, ledger.refund.recordedAt],
      [PR.confirmedAt, ledger.refund.confirmedAt],
    ]),
  ]
  for (const [i, s] of ls.entries()) set(at.payments, s, ledgerWords[i] as Hex)

  // --- a fund disbursement, acknowledged by the student
  const fundId = h('KIP Kuliah')
  const nimHash = h('nim bergaram')
  const disbursement = {
    state: 3,
    programId,
    recipient: '0x00000000000000000000000000000000000ca5e5' as Hex,
    amountHash: h('dana'),
    receivedHash: h('dana diterima'),
    receipt: h('pencairan #1'),
    authorizedAt: 1_760_400_000,
    settledAt: 1_760_400_100,
    acknowledgedAt: 1_760_400_200,
  }
  const nameHash = h('KIP Kuliah 2025')
  const D = S['EducationFund.Disbursement'].fields
  const ds = disbursementSlots(fundId, semesterId, nimHash)
  const fundWords = [
    word([[D.state, disbursement.state]]),
    disbursement.programId,
    word([[D.recipient, disbursement.recipient]]),
    disbursement.amountHash,
    disbursement.receivedHash,
    disbursement.receipt,
    word([
      [D.authorizedAt, disbursement.authorizedAt],
      [D.settledAt, disbursement.settledAt],
      [D.acknowledgedAt, disbursement.acknowledgedAt],
    ]),
    nameHash,
  ]
  for (const [i, s] of ds.entries()) set(at.fund, s, fundWords[i] as Hex)

  // --- one file recorded by two programs, the second revoked
  const sha256 = h('berkas.pdf')
  const other = h('KSB/S1-HUKUM')
  const records = [
    {
      programId,
      kind: 2,
      issuer: '0x00000000000000000000000000000000000ca001' as Hex,
      recordedAt: 1_760_500_000,
      ref: h('ref 1'),
      revoked: false,
      reasonHash: `0x${'0'.repeat(64)}` as Hex,
    },
    {
      programId: other,
      kind: 5,
      issuer: '0x00000000000000000000000000000000000ca002' as Hex,
      recordedAt: 1_760_600_000,
      ref: h('ref 2'),
      revoked: true,
      reasonHash: h('salah unggah'),
    },
  ]
  const cs = claimantsSlot(sha256)
  set(at.documents, cs, numberToHex(records.length, { size: 32 }))
  const first = BigInt(keccak256(cs))
  for (const [i, r] of records.entries()) set(at.documents, numberToHex(first + BigInt(i), { size: 32 }), r.programId)
  const DF = S['DocumentRegistry.Document'].fields
  for (const r of records) {
    const words = [
      r.programId,
      word([
        [DF.kind, r.kind],
        [DF.issuer, r.issuer],
        [DF.recordedAt, r.recordedAt],
      ]),
      r.ref,
      word([[DF.revoked, r.revoked]]),
      r.reasonHash,
    ]
    for (const [i, s] of documentSlots(r.programId, sha256).entries()) set(at.documents, s, words[i] as Hex)
  }

  for (const [contract, slot, value] of writes) await rpc('anvil_setStorageAt', [contract, slot, value])
  await rpc('evm_mine', [])
  const header = await rpc<Record<string, unknown> & { number: Hex; hash: Hex }>('eth_getBlockByNumber', ['latest', false])
  const { transactions: _t, uncles: _u, size: _s, totalDifficulty: _d, withdrawals: _w, ...fields } = header

  // prove everything against anvil, recording each consortium answer; the public chain "anchored" this block
  const recorded: { method: string; params: unknown[]; result: unknown }[] = []
  globalThis.fetch = (async (target: string, init: { body: string }) => {
    const { method, params } = JSON.parse(init.body) as { method: string; params: unknown[] }
    if (target === 'http://public.fixture') {
      const result = encodeFunctionResult({ abi: anchorRegistryAbi, functionName: 'latest', result: [BigInt(header.number), header.hash] })
      return new Response(JSON.stringify({ jsonrpc: '2.0', id: 1, result }))
    }
    const result = await rpc(method, params)
    recorded.push({ method, params, result })
    return new Response(JSON.stringify({ jsonrpc: '2.0', id: 1, result }))
  }) as typeof fetch
  const opts = {
    consortiumRpc: url,
    publicRpc: 'http://public.fixture',
    anchorRegistry: '0x00000000000000000000000000000000000a0c0e' as Hex,
  }
  const proven = {
    report: await proveReport({ ...opts, anchor: at.anchor, programId, semesterId }),
    ledger: await proveLedger({ ...opts, payments: at.payments, programId, receipt }),
    disbursement: await proveDisbursement({ ...opts, fund: at.fund, fundId, semesterId, nimHash }),
    documents: await proveDocuments({ ...opts, documents: at.documents, sha256 }),
  }
  globalThis.fetch = realFetch
  for (const [k, v] of Object.entries(proven)) if (v.state !== 'proven') throw new Error(`${k}: ${v.reason}`)

  const version = await rpc<string>('web3_clientVersion', [])
  const fixture = {
    note: `${version}, block ${BigInt(header.number)}: storage written with anvil_setStorageAt and proven. Written by scripts/capture-records.ts.`,
    header: fields,
    at,
    keys: { programId, semesterId, receipt, fundId, nimHash, sha256 },
    expected: {
      report: { alignedRoot: entries[1]!.root, issuer: entries, authority: entries, issuerRevealed: true, authorityRevealed: true },
      ledger,
      disbursement: { disbursement, nameHash },
      documents: { records },
    },
    rpc: recorded.map(r => ({ ...r, params: r.params })),
  }
  writeFileSync(new URL('../test/fixture-records.json', import.meta.url), `${JSON.stringify(fixture, null, 1)}\n`)
  console.log(`test/fixture-records.json ditulis (blok ${BigInt(header.number)}, ${recorded.length} jawaban RPC)`)
} finally {
  anvil.kill('SIGKILL')
}
