// Smoke test of the Besu consortium (`pnpm test:besu`, needs Docker; not part of `pnpm verify`): a throwaway QBFT
// network (its own compose project, random RPC ports, another subnet, volumes removed afterwards), the launcher with
// --consortium besu on random ports, the demo's diploma and KTM links verified with @elise/credentials and
// @elise/stateproof against Besu, Ctrl-C (SIGINT), and a second start that reuses the deployment on the same chain.

import assert from 'node:assert/strict'
import { type ChildProcess, spawn } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, before, test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { anchorRegistryAbi, connect } from '@elise/chain'
import {
  type AnchoredRead,
  decodeCardPackage,
  decodeDiplomaPackage,
  decodeGradePackage,
  verifyCardPackage,
  verifyDiplomaPackage,
  verifyGradePackage,
} from '@elise/credentials'
import { readCardChain, readDiplomaLink, readGradeChain } from '@elise/credentials/reads'
import {
  credentialSlots,
  decodeCredential,
  headerHash,
  proveAnchoredStorage,
  proveReport,
  qbftHeaderHash,
  type RpcHeader,
  verifyQbftSeals,
} from '@elise/stateproof'
import { createPublicClient, type Hex, http, numberToHex } from 'viem'
import { destroy, type NetworkOptions, rpc, rpcUrlOf, up } from '../src/index.ts'

const MAIN = fileURLToPath(new URL('../../local/src/main.ts', import.meta.url))
const dataDir = mkdtempSync(join(tmpdir(), 'elise-besu-'))
const COUNCIL_DELAY = 30
/** fixed for both starts: a different public chain id would make the second start wipe and redeploy */
const PUBLIC_CHAIN_ID = 846400 + Math.floor(Math.random() * 1000)
let net: NetworkOptions = {}
let rpcUrl = ''
let networkUp = false
const running = new Set<ChildProcess>()

/** Ports other projects on the dev machine use, never bound here (as in infra/local/src/ports.ts). */
const RESERVED = new Set([3000, 3100, 4000, 5174, 8546, 8577, 8787, 8788, 18545, 18546])
const freePort = async (taken: Set<number>): Promise<number> => {
  for (;;) {
    const port = await new Promise<number>((resolve, reject) => {
      const s = createServer()
      s.once('error', reject)
      s.listen(0, '127.0.0.1', () => {
        const p = (s.address() as { port: number }).port
        s.close(() => resolve(p))
      })
    })
    if (!RESERVED.has(port) && !taken.has(port) && (port < 4700 || port > 4799)) {
      taken.add(port)
      return port
    }
  }
}

before(async () => {
  const taken = new Set<number>()
  net = {
    project: `elise-besu-test-${process.pid}`,
    rpcPort: await freePort(taken),
    rpcPort2: await freePort(taken),
    subnet: `10.247.${100 + (process.pid % 100)}`,
  }
  rpcUrl = rpcUrlOf(net)
  networkUp = true
  await up(net)
})

after(async () => {
  for (const p of running) await stop(p).catch(() => p.kill('SIGKILL'))
  if (networkUp) destroy(net)
  rmSync(dataDir, { recursive: true, force: true })
})

type Config = {
  consortiumRpc: string
  consortiumChainId: number
  publicRpc: string
  sbt: Hex
  anchor: Hex
  anchorRegistry: Hex
  cards: Hex
  validators: { address: Hex; name: string }[]
}

function launch(): Promise<{ proc: ChildProcess; out: string }> {
  const args = [
    MAIN,
    '--consortium',
    'besu',
    '--besu-rpc',
    rpcUrl,
    '--council-delay',
    String(COUNCIL_DELAY),
    '--data-dir',
    dataDir,
    '--random-ports',
    '--no-web',
    '--public-chain-id',
    String(PUBLIC_CHAIN_ID),
  ]
  const proc = spawn(process.execPath, args, { stdio: ['ignore', 'pipe', 'pipe'] })
  running.add(proc)
  let out = ''
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`launcher belum siap setelah 10 menit:\n${out}`)), 600_000)
    const onData = (b: Buffer) => {
      out += b.toString()
      if (/ELISE (siap|is ready)/.test(out) && out.includes('Log: ')) {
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
  const config = (await (await fetch(`${new URL(diploma).origin}/config.json`)).json()) as Config
  assert.equal(config.consortiumRpc, rpcUrl)
  assert.equal(config.consortiumChainId, Number(await rpc<Hex>(rpcUrl, 'eth_chainId')))
  const conn = connect(config.consortiumRpc, config.consortiumChainId)

  // the anchored block is a sealed QBFT block: only Besu's hash rule reproduces the hash the public chain recorded
  const pub = createPublicClient({ transport: http(config.publicRpc) })
  const [anchoredNumber, anchoredHash] = await pub.readContract({
    address: config.anchorRegistry,
    abi: anchorRegistryAbi,
    functionName: 'latest',
  })
  assert.ok(anchoredNumber > 0n)
  const header = await rpc<RpcHeader>(rpcUrl, 'eth_getBlockByNumber', [numberToHex(anchoredNumber), false])
  assert.equal(qbftHeaderHash(header), anchoredHash)
  assert.notEqual(headerHash(header), anchoredHash)
  // the launcher pins the validator set of docs/deployments in config.json; a quorum of it sealed the anchored block
  assert.deepEqual(
    config.validators.map(v => v.name),
    ['Kemdikti', 'LLDIKTI', 'PTN', 'PTS'],
  )
  const seal = await verifyQbftSeals(header, config.validators)
  assert.equal(seal.state, 'sealed', JSON.stringify(seal))

  // diploma: signature, sources, revealed courses, and the SBT's storage proven against the anchored Besu block
  const { pkg, reads } = await readDiplomaLink(conn.client, { sbt: config.sbt, anchor: config.anchor }, decodeDiplomaPackage(diploma))
  const proven = await proveAnchoredStorage({
    consortiumRpc: config.consortiumRpc,
    publicRpc: config.publicRpc,
    anchorRegistry: config.anchorRegistry,
    contract: config.sbt,
    slots: Object.values(credentialSlots(BigInt(pkg.tokenId))),
  })
  assert.ok(proven.ok, proven.ok ? '' : proven.reason)
  const credential = decodeCredential(proven.values)
  assert.notEqual(BigInt(credential.credentialHash), 0n, 'the diploma was minted before the anchored block')
  const anchored: AnchoredRead = { state: 'proven', blockNumber: proven.blockNumber, ...credential }
  const result = await verifyDiplomaPackage(pkg, { ...reads, anchored })
  assert.equal(result.valid, true, JSON.stringify(result.checks, null, 1))
  assert.deepEqual(
    result.checks.filter(c => c.status !== 'ok').map(c => c.id),
    [],
  )

  const g = decodeGradePackage(linkAfter(out, 'Grade proof'))
  // the grade report proven at the anchored Besu block (AcademicAnchor storage) and at the latest sealed block
  const opts = { consortiumRpc: config.consortiumRpc, publicRpc: config.publicRpc, anchorRegistry: config.anchorRegistry }
  const report = { anchor: config.anchor, programId: g.programId, semesterId: g.semesterId }
  const [anchoredReport, sealedReport] = await Promise.all([
    proveReport({ ...opts, ...report, validators: config.validators }),
    proveReport({ ...opts, ...report, validators: config.validators, at: 'sealed' }),
  ])
  assert.equal(anchoredReport.state, 'proven', anchoredReport.state === 'unavailable' ? anchoredReport.reason : '')
  assert.equal(sealedReport.state, 'proven', sealedReport.state === 'unavailable' ? sealedReport.reason : '')
  if (sealedReport.state === 'proven') assert.equal(sealedReport.seal.state, 'sealed')
  const gr = verifyGradePackage(g, {
    ...(await readGradeChain(conn.client, { anchor: config.anchor }, g)),
    anchored: anchoredReport,
  })
  assert.equal(gr.outcome, 'valid', JSON.stringify(gr.checks, null, 1))
  assert.equal(gr.provisional, false, JSON.stringify(gr.checks, null, 1))

  for (const [label, outcome] of [
    ['Active KTM', 'aktif'],
    ['Revoked KTM', 'dicabut'],
  ] as const) {
    const c = decodeCardPackage(linkAfter(out, label))
    const cr = await verifyCardPackage(c, await readCardChain(conn.client, { cards: config.cards, anchor: config.anchor }, c))
    assert.equal(cr.outcome, outcome, `${label}: ${JSON.stringify(cr.checks, null, 1)}`)
  }
}

async function stopAndCheck(proc: ChildProcess) {
  const pids = JSON.parse(readFileSync(join(dataDir, 'pids.json'), 'utf8')) as { pid: number; name: string }[]
  // the public anvil and the 15 services (ai-assistant and verify-api included); the Besu nodes are not the launcher's processes
  assert.equal(pids.length, 16, JSON.stringify(pids))
  assert.ok(!pids.some(p => p.name.includes('konsorsium')))
  assert.equal(await stop(proc), 0)
  assert.deepEqual(
    pids.filter(p => alive(p.pid)).map(p => p.name),
    [],
  )
  // the consortium keeps producing blocks after the launcher is gone
  const head = Number(await rpc<Hex>(rpcUrl, 'eth_blockNumber'))
  await new Promise(r => setTimeout(r, 5000))
  assert.ok(Number(await rpc<Hex>(rpcUrl, 'eth_blockNumber')) > head)
}

test('fresh start on Besu: deploy, story, diploma and KTM links verify against the QBFT chain', { timeout: 900_000 }, async () => {
  const { proc, out } = await launch()
  assert.match(out, /consortium chain http:\/\/127\.0\.0\.1:\d+ \(Besu QBFT, chain \d+, 4 validators\)/)
  assert.match(out, /deploy done/)
  assert.match(out, /Diploma #1 issued/)
  assert.match(out, /Semester 20251 status: KSA Verified, KSB Data differs/)
  assert.match(out, new RegExp(`waiting period ${COUNCIL_DELAY} s`))
  assert.match(out, /#0 executed: Ubah masa berlaku maksimum KTM menjadi 540 hari/)
  await verifyLinks(out)
  await stopAndCheck(proc)
})

test('second start on the same Besu chain reuses the deployment; the links still verify', { timeout: 600_000 }, async () => {
  const { proc, out } = await launch()
  assert.match(out, /using the saved deployment/)
  assert.doesNotMatch(out, /Demo story/)
  assert.match(out, /new anchor of consortium block #\d+/)
  await verifyLinks(out)
  await stopAndCheck(proc)
})
