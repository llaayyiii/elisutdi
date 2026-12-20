// Smoke test of `pnpm demo`: the launcher runs non-interactively in a temp data dir on random ports and chain ids,
// the printed diploma and grade links are verified with @elise/credentials against the running chains (using the
// verifier's own config.json), the story's on-chain trail can't link one student's diploma, KTM, scholarships, objections,
// refunds and DID to each other, Ctrl-C (SIGINT) stops every process it started, and a second start reuses the
// persisted chains without redeploying or reseeding.

import assert from 'node:assert/strict'
import { type ChildProcess, spawn } from 'node:child_process'
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'
import { fileURLToPath } from 'node:url'
import {
  type Connection,
  connect,
  diplomaSBTAbi,
  educationFundAbi,
  ethereumDIDRegistryAbi,
  objectionRegistryAbi,
  paymentLedgerAbi,
  studentCardRegistryAbi,
} from '@elise/chain'
import { readConsortium } from '@elise/chain/node'
import {
  type AnchoredRead,
  assessDocument,
  decodeCardPackage,
  decodeDiplomaPackage,
  decodeGradePackage,
  decodeKwitansi,
  sha256Hex,
  verifyCardPackage,
  verifyDiplomaPackage,
  verifyGradePackage,
  verifyKwitansi,
} from '@elise/credentials'
import { readCardChain, readDiplomaLink, readDocumentRecords, readGradeChain, readKwitansiChain } from '@elise/credentials/reads'
import { WALLET_CONTEXTS, type WalletContext } from '@elise/hashing/contexts'
import { credentialSlots, decodeCredential, proveAnchoredStorage } from '@elise/stateproof'
import type { Abi, AbiEvent, Hex } from 'viem'
import { addr, devKey, STUDENT_WALLET_INDEX, studentKey } from '../src/parties.ts'

const MAIN = fileURLToPath(new URL('../src/main.ts', import.meta.url))
const dataDir = mkdtempSync(join(tmpdir(), 'elise-demo-'))
const chainIds = { consortium: 930000 + Math.floor(Math.random() * 10000), public: 846400 + Math.floor(Math.random() * 1000) }
const running = new Set<ChildProcess>()

after(async () => {
  for (const p of running) await stop(p).catch(() => p.kill('SIGKILL'))
  rmSync(dataDir, { recursive: true, force: true })
})

type Config = {
  consortiumRpc: string
  consortiumChainId: number
  publicRpc: string
  sbt: Hex
  anchor: Hex
  anchorRegistry: Hex
  payments: Hex
  fund: Hex
  cards: Hex
  documents: Hex
}

/** Starts the launcher and resolves with its output once it prints that it is ready. */
function launch(): Promise<{ proc: ChildProcess; out: string }> {
  const args = [
    MAIN,
    '--data-dir',
    dataDir,
    '--random-ports',
    '--no-web',
    '--consortium-chain-id',
    String(chainIds.consortium),
    '--public-chain-id',
    String(chainIds.public),
  ]
  const proc = spawn(process.execPath, args, { stdio: ['ignore', 'pipe', 'pipe'] })
  running.add(proc)
  let out = ''
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`launcher belum siap setelah 5 menit:\n${out}`)), 300_000)
    const onData = (b: Buffer) => {
      out += b.toString()
      if (out.includes('ELISE is ready') && out.includes('Log: ')) {
        clearTimeout(timer)
        resolve({ proc, out })
      }
    }
    proc.stdout.on('data', onData)
    proc.stderr.on('data', onData)
    proc.once('exit', code => {
      clearTimeout(timer)
      reject(new Error(`launcher berhenti (kode ${code}):\n${out}`))
    })
  })
}

/** SIGINT, as Ctrl-C would send, and the exit code. */
function stop(proc: ChildProcess): Promise<number | null> {
  running.delete(proc)
  if (proc.exitCode !== null) return Promise.resolve(proc.exitCode)
  return new Promise(resolve => {
    const timer = setTimeout(() => proc.kill('SIGKILL'), 60_000)
    proc.once('exit', code => {
      clearTimeout(timer)
      resolve(code)
    })
    proc.kill('SIGINT')
  })
}

const alive = (pid: number) => {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

const linkAfter = (out: string, label: string) => {
  const m = out.match(new RegExp(`${label}\\s+(http\\S+)`))
  assert.ok(m, `tidak ada tautan "${label}" di output:\n${out}`)
  return m[1] as string
}

async function verifyLinks(out: string) {
  const diploma = linkAfter(out, 'Diploma \\(2 courses\\)')
  const grade = linkAfter(out, 'Grade proof')
  const origin = new URL(diploma).origin
  assert.equal(linkAfter(out, 'Public verification'), `${origin}/`)

  const page = await fetch(`${origin}/ijazah/`)
  assert.equal(page.status, 200)
  assert.match(await page.text(), /<div id="root"|<script/)
  const config = (await (await fetch(`${origin}/config.json`)).json()) as Config
  const conn: Connection = connect(config.consortiumRpc, config.consortiumChainId)
  assert.equal(config.consortiumChainId, chainIds.consortium)

  assert.ok(diploma.length <= 2953, `tautan ijazah ${diploma.length} karakter, lebih dari satu kode QR`)
  const { pkg, reads } = await readDiplomaLink(conn.client, { sbt: config.sbt, anchor: config.anchor }, decodeDiplomaPackage(diploma))
  assert.deepEqual(
    pkg.disclosures.map(d => d.record.courseCode),
    ['IF1102', 'IF2202'],
  )
  const proven = await proveAnchoredStorage({
    consortiumRpc: config.consortiumRpc,
    publicRpc: config.publicRpc,
    anchorRegistry: config.anchorRegistry,
    contract: config.sbt,
    slots: Object.values(credentialSlots(BigInt(pkg.tokenId))),
  })
  assert.ok(proven.ok, proven.ok ? '' : proven.reason)
  const anchored: AnchoredRead = { state: 'proven', blockNumber: proven.blockNumber, ...decodeCredential(proven.values) }
  const result = await verifyDiplomaPackage(pkg, { ...reads, anchored })
  assert.equal(result.valid, true, JSON.stringify(result.checks, null, 1))
  assert.deepEqual(
    result.checks.filter(c => c.status !== 'ok').map(c => c.id),
    [],
  )
  assert.equal(result.hiddenCourses, 3)

  const g = decodeGradePackage(grade)
  const gr = verifyGradePackage(g, await readGradeChain(conn.client, { anchor: config.anchor }, g))
  assert.equal(gr.outcome, 'valid', JSON.stringify(gr.checks, null, 1))
  assert.equal(gr.status, 'SELARAS')

  // the demo's hidden payment: the bank recorded it, the campus never booked it
  const k = decodeKwitansi(linkAfter(out, 'Hidden receipt'))
  const kr = verifyKwitansi(k, await readKwitansiChain(conn.client, { payments: config.payments, fund: config.fund }, k))
  assert.equal(kr.outcome, 'unbooked', JSON.stringify(kr.checks, null, 1))
  assert.match(kr.checks.find(c => c.id === 'campus')?.detail ?? '', /Belum dibukukan kampus/)

  // KTMs: Dimas's card shared with NIM and e-mail hidden is AKTIF; the card of the student who left is DICABUT
  for (const [label, outcome] of [
    ['Active KTM', 'aktif'],
    ['Revoked KTM', 'dicabut'],
  ] as const) {
    const link = linkAfter(out, label)
    assert.match(link, /\/ktm\/#/)
    const c = decodeCardPackage(link)
    const cr = await verifyCardPackage(c, await readCardChain(conn.client, { cards: config.cards, anchor: config.anchor }, c))
    assert.equal(cr.outcome, outcome, `${label}: ${JSON.stringify(cr.checks, null, 1)}`)
    assert.deepEqual(cr.hidden, ['nim', 'email'])
    assert.ok(!link.includes('2305110003') && !link.includes('2307120002'), 'no NIM in a KTM link')
  }

  // the notarized documents, written out for the verifier: each file is recorded once by its program; one changed byte is not
  assert.equal(linkAfter(out, 'Check a document'), `${origin}/dokumen/`)
  const folder = join(dataDir, 'dokumen')
  const files = readdirSync(folder).sort()
  assert.deepEqual(files, ['berita-acara-banding-si2201.pdf', 'sk-yudisium-ksa-2305110002.pdf'])
  for (const f of files) {
    const bytes = readFileSync(join(folder, f))
    const a = assessDocument(await readDocumentRecords(conn.client, { documents: config.documents }, await sha256Hex(bytes)))
    assert.equal(a.outcome, 'valid', f)
    assert.deepEqual(
      a.records.map(r => r.kind),
      [f.startsWith('sk-') ? 2 : 1],
    )
    bytes[bytes.length - 2] = (bytes[bytes.length - 2] as number) ^ 1
    const changed = assessDocument(await readDocumentRecords(conn.client, { documents: config.documents }, await sha256Hex(bytes)))
    assert.equal(changed.outcome, 'notFound', `${f} diubah`)
  }
}

/**
 * Unlinkability of the story's trail: every student address in DiplomaMinted, CardIssued, Authorized, ObjectionFiled,
 * RefundRecorded and the DID's attributes is that student's address for that context (never their wallet), no
 * address shows up in two contexts, and no event or transaction of the card, fund, payment, objection or DID contracts
 * carries one of the salted NIM hashes Siti's diploma discloses (its sources and yudisium subject).
 */
async function checkUnlinkable(out: string) {
  const origin = new URL(linkAfter(out, 'Diploma \\(2 courses\\)')).origin
  const config = (await (await fetch(`${origin}/config.json`)).json()) as Config
  const dep = readConsortium(join(dataDir, 'deployments', 'consortium.json'))
  const { client } = connect(config.consortiumRpc, config.consortiumChainId)
  type Args = { args: Record<string, unknown> }
  const logs = async (address: Hex, abi: Abi, name: string) => {
    const event = abi.find(x => x.type === 'event' && x.name === name) as AbiEvent
    return (await client.getLogs({ address, event, fromBlock: 0n, strict: true })) as unknown as Args[]
  }
  const seen: Record<WalletContext, Hex[]> = {
    diploma: (await logs(dep.sbt, diplomaSBTAbi, 'DiplomaMinted')).map(l => l.args.holder as Hex),
    card: (await logs(dep.cards, studentCardRegistryAbi, 'CardIssued')).map(l => l.args.holder as Hex),
    fund: (await logs(dep.fund, educationFundAbi, 'Authorized')).map(l => l.args.recipient as Hex),
    objection: (await logs(dep.objections, objectionRegistryAbi, 'ObjectionFiled')).map(l => l.args.student as Hex),
    payment: (await logs(dep.payments, paymentLedgerAbi, 'RefundRecorded')).map(l => l.args.recipient as Hex),
    did: (await logs(dep.did, ethereumDIDRegistryAbi, 'DIDAttributeChanged')).map(l => l.args.identity as Hex),
  }
  const students = Object.keys(STUDENT_WALLET_INDEX)
  const wallets = new Set(students.map(nim => addr(devKey(STUDENT_WALLET_INDEX[nim] as number)).toLowerCase()))
  const owner = new Map<string, { nim: string; context: WalletContext }>()
  for (const nim of students)
    for (const context of WALLET_CONTEXTS) owner.set(addr(studentKey(nim, context)).toLowerCase(), { nim, context })
  const contextsOf = new Map<string, Set<WalletContext>>()
  for (const context of WALLET_CONTEXTS)
    for (const a of seen[context]) {
      const o = owner.get(a.toLowerCase())
      assert.ok(o, `${context}: ${a} is not a student's context address`)
      assert.equal(o.context, context, `${a} is ${o.nim}'s ${o.context} address, used for ${context}`)
      assert.ok(!wallets.has(a.toLowerCase()), `${context}: a student's wallet itself is on-chain`)
      const set = contextsOf.get(o.nim) ?? new Set()
      contextsOf.set(o.nim, set.add(context))
    }
  // Siti: diploma, KIP Kuliah, refund and DID; Dimas: KTM, objection and the provincial scholarship
  assert.deepEqual([...(contextsOf.get('2305110002') ?? [])].sort(), ['did', 'diploma', 'fund', 'payment'])
  assert.deepEqual([...(contextsOf.get('2305110003') ?? [])].sort(), ['card', 'fund', 'objection'])
  const all = WALLET_CONTEXTS.flatMap(c => [...new Set(seen[c].map(a => a.toLowerCase()))])
  assert.equal(new Set(all).size, all.length, 'an address shows up in two contexts')

  // what Siti's diploma discloses: the salted NIM hash of every semester it draws on, and the yudisium subject
  const story = JSON.parse(readFileSync(join(dataDir, 'demo.json'), 'utf8')) as { diplomaFragment: string }
  const { pkg } = await readDiplomaLink(
    client,
    { sbt: config.sbt, anchor: config.anchor },
    decodeDiplomaPackage(`#${story.diplomaFragment}`),
  )
  const elise = pkg.vc.credentialSubject.elise
  const disclosed = [...new Set([...elise.sources.map(s => s.nimHash), elise.subject].map(h => h.slice(2).toLowerCase()))]
  assert.ok(disclosed.length >= 2)
  for (const address of [dep.cards, dep.fund, dep.payments, dep.objections, dep.did]) {
    const raw = await client.getLogs({ address, fromBlock: 0n })
    assert.ok(raw.length > 0, address)
    const txs = [...new Set(raw.map(l => l.transactionHash))]
    const inputs = await Promise.all(txs.map(async h => (await client.getTransaction({ hash: h })).input.toLowerCase()))
    for (const h of disclosed) {
      for (const l of raw)
        assert.ok(!`${l.topics.join('')}${l.data}`.toLowerCase().includes(h), `a disclosed NIM hash in a log of ${address}`)
      for (const input of inputs) assert.ok(!input.includes(h), `a disclosed NIM hash in a transaction to ${address}`)
    }
  }
}

/** FILES_KEY per campus-adapter: owner-only, kept across runs so the encrypted files stay readable. */
function filesKeys() {
  return ['campus-ksa', 'campus-ksb'].map(d => {
    const file = join(dataDir, 'services', d, 'files.key')
    assert.equal(statSync(file).mode & 0o777, 0o600, file)
    return readFileSync(file, 'utf8')
  })
}
let firstKeys: string[] = []

/** Every campus and PDDikti API needs a service token: no token → 401, and no service logs an open-API warning. */
async function checkAuth(out: string) {
  for (const label of ['campus-adapter KSA', 'campus-adapter KSB']) {
    const base = linkAfter(out, label)
    assert.equal((await fetch(`${base}/health`)).status, 200)
    assert.equal((await fetch(`${base}/status/20251`)).status, 401)
    assert.equal((await fetch(`${base}/reports`, { method: 'POST' })).status, 401)
    assert.equal((await fetch(`${base}/objections`)).status, 401)
  }
  assert.equal((await fetch(`${linkAfter(out, 'pddikti-attester')}/process`, { method: 'POST' })).status, 401)
  assert.equal((await fetch(`${linkAfter(out, 'anchoring-job')}/anchor`, { method: 'POST' })).status, 401)
  const gateway = linkAfter(out, 'bank-gateway')
  assert.equal((await fetch(`${gateway}/health`)).status, 200)
  for (const path of ['/settlements', '/audit', '/refunds']) assert.equal((await fetch(`${gateway}${path}`)).status, 401, path)
  for (const funder of ['PUSLAPDIK', 'PEMPROV']) {
    const fund = linkAfter(out, `fund ${funder}`)
    for (const path of ['/funds', '/batches', '/disbursements'])
      assert.equal((await fetch(`${fund}${path}`)).status, 401, `${funder} ${path}`)
  }
  // the core bank's feed needs the gateway's client key; only the students' virtual account is open
  assert.equal((await fetch(`${linkAfter(out, 'mock bank')}/events`)).status, 401)
  // NIK binding: the relayer wants a service token, Dukcapil the relayer's client key
  const identity = linkAfter(out, 'identity-relayer')
  assert.equal((await fetch(`${identity}/health`)).status, 200)
  for (const path of ['/bindings/me', '/stats', '/did/0x2546BcD3c84621e976D8185a91A922aE77ECEc30'])
    assert.equal((await fetch(`${identity}${path}`)).status, 401, path)
  assert.equal((await fetch(`${identity}/bindings`, { method: 'POST' })).status, 401)
  assert.equal((await fetch(`${linkAfter(out, 'mock Dukcapil')}/verifikasi`, { method: 'POST' })).status, 401)
  // governance: only the reasons are public; the state and every action want a service token
  const governance = linkAfter(out, 'governance')
  const registry = (await (await fetch(`${governance}/public/registry`)).json()) as { reasons: { reason: string }[] }
  assert.equal(registry.reasons.length, 2, 'the executed and the queued proposal of the story')
  assert.equal((await fetch(`${governance}/state`)).status, 401)
  for (const path of ['/proposals', '/proposals/0/execute', '/pause'])
    assert.equal((await fetch(`${governance}${path}`, { method: 'POST' })).status, 401, path)
  assert.match(out, /#0 executed: Ubah masa berlaku maksimum KTM menjadi 540 hari/)
  // each seeded proposal has its plain-language explanation, bound to its call
  const explained = (await (await fetch(`${governance}/public/registry`)).json()) as { explanations: { proposal: number; text: string }[] }
  assert.deepEqual(explained.explanations.map(e => e.proposal).sort(), [0, 1])
  assert.match(explained.explanations.find(e => e.proposal === 0)?.text ?? '', /KTM/)
  // the employer API: the printed demo key verifies the printed diploma link; a wrong key is refused
  const verifyApi = linkAfter(out, 'verify-api')
  const key = /key: (elise_vk_\S+)/.exec(out)?.[1]
  const diploma = /Diploma \(2 courses\)\s+(\S+)/.exec(out)?.[1]
  assert.ok(key && diploma)
  const verified = await fetch(`${verifyApi}/v1/verify`, {
    method: 'POST',
    headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' },
    body: JSON.stringify({ package: diploma }),
  })
  assert.equal(verified.status, 200)
  assert.equal(((await verified.json()) as { result: { outcome: string } }).result.outcome, 'valid')
  assert.equal((await fetch(`${verifyApi}/v1/verify`, { method: 'POST', headers: { authorization: 'Bearer salah' } })).status, 401)
  assert.equal((await fetch(`${verifyApi}/admin/keys`)).status, 401)
  const logs = join(dataDir, 'logs')
  for (const f of readdirSync(logs))
    assert.doesNotMatch(readFileSync(join(logs, f), 'utf8'), /PERINGATAN|TANPA autentikasi|SERVICE_AUTH_SECRET/, f)
  // the attester secret for `pnpm demo:process`: owner-only while running
  assert.equal(statSync(join(dataDir, 'run.json')).mode & 0o777, 0o600)
}

async function stopAndCheck(proc: ChildProcess) {
  const pids = JSON.parse(readFileSync(join(dataDir, 'pids.json'), 'utf8')) as { pid: number; name: string }[]
  // 2 anvils + SIAKAD, Feeder, 2 campus adapters, attester, anchoring-job, bank, bank-gateway, 2 funder services,
  // Dukcapil, identity-relayer, governance, ai-assistant, verify-api
  assert.equal(pids.length, 17, JSON.stringify(pids))
  assert.ok(pids.every(p => alive(p.pid)))
  assert.equal(await stop(proc), 0)
  assert.deepEqual(
    pids.filter(p => alive(p.pid)).map(p => p.name),
    [],
  )
  assert.equal(existsSync(join(dataDir, 'pids.json')), false)
  assert.equal(existsSync(join(dataDir, 'run.json')), false)
}

test('fresh start: deploy, story, links verify against the chains; SIGINT stops everything', { timeout: 420_000 }, async () => {
  const { proc, out } = await launch()
  assert.match(out, /deploy done/)
  assert.match(out, /KSA reports semester 20242/)
  assert.match(out, /Diploma #1 issued/)
  assert.match(out, /Semester 20251 status: KSA Verified, KSB Data differs/)
  assert.match(out, /never booked by KSA/)
  assert.match(out, /Digital KTMs issued to Dimas Pratama \(#1\), Putri Lestari \(#2\), Bagus Saputra \(#3\)/)
  assert.match(out, /KTM #3 revoked/)
  assert.match(out, /Dimas \(2305110003\) files a grade objection on IF2203 with his wallet \(#0, FILED\)/)
  assert.match(out, /Bagus's objection \(2307120002\) on SI2201 \(#1\) answered and ACCEPTED by KSB/)
  assert.match(out, /KIP Kuliah 2025 \(Puslapdik\): Siti passes .*; 2 held/)
  assert.match(out, /Beasiswa Pemprov 2025 .*Dimas .*received in full/)
  assert.match(out, /refunded, awaiting Siti’s confirmation/)
  assert.match(out, /yudisium decree recorded in DocumentRegistry/)
  assert.match(out, /with evidence recorded in DocumentRegistry/)
  firstKeys = filesKeys()
  assert.notEqual(firstKeys[0], firstKeys[1])
  // her DID is her DID-only address, never her wallet (0x2546…EEc30)
  assert.match(out, new RegExp(`Siti Rahmawati binds their NIK to did:ethr:${addr(studentKey('2305110002', 'did'))}: Dukcapil match`))
  assert.match(out, /Digital identity\s+Siti Rahmawati \(2305110002\): NIK bound/)
  assert.doesNotMatch(out, /9901015403050002/, 'no NIK printed')
  await verifyLinks(out)
  await checkUnlinkable(out)
  await checkAuth(out)
  await stopAndCheck(proc)
})

test('second start reuses the persisted chains: no deploy, no story, the same links still verify', { timeout: 420_000 }, async () => {
  const { proc, out } = await launch()
  assert.match(out, /using the saved deployment/)
  assert.doesNotMatch(out, /Demo story/)
  assert.match(out, /Semester 20251 status: KSA Verified, KSB Data differs/)
  assert.deepEqual(filesKeys(), firstKeys)
  assert.match(out, /Objections\s+#0 IF2203 by 2305110003 filed.*#1 SI2201 by 2307120002 accepted by KSB/)
  await verifyLinks(out)
  await stopAndCheck(proc)
})
