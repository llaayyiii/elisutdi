// `pnpm demo`: the whole local stack in one command. Two anvils (consortium with a block heartbeat, public chain
// 84532), Deploy.s.sol when the persisted chains don't have it yet, the mocks (SIAKAD, Neo Feeder, bank) and one
// process per service holding only its own key, the public verifier, the portal (apps/web, next dev), and on a fresh
// deploy the demo story.
// Ctrl-C stops everything.
//
//   pnpm demo                              start (reuses the chains and data from the previous run)
//   pnpm demo -- --reset                   wipe chains, deployments and service data first
//   pnpm demo -- --consortium besu         the consortium is the Besu QBFT network of infra/besu instead of an anvil
//                                          (started with `pnpm besu:up` when it is not running; it keeps running after
//                                          Ctrl-C, `pnpm besu:down` stops it); data in infra/local/.data/besu
//
// AI (services/ai-assistant) is off unless ELISE_AI_PROVIDER is set in the launcher's environment: claude-cli (the
// developer's own `claude` login), anthropic (ANTHROPIC_API_KEY) or featherless (FEATHERLESS_API_KEY). Only the AI
// service receives those variables.
//
// Public chain: by default a second anvil (chain 84532) that this launcher deploys AnchorRegistry to. With
//   pnpm demo -- --public base-sepolia     the real Base Sepolia deployment of docs/deployments/base-sepolia.json
//                                          (nothing deployed, nothing reset); anchoring-job's key comes from env
//                                          ANCHORER_KEY and anchors every 300 s (or --anchor-interval <s>) when the
//                                          consortium changed, plus right after a diploma or KTM is issued
//   --public-rpc <url> --public-deployment <file>   any other existing public deployment (either JSON shape)
//
// Other flags: --data-dir <dir>, --random-ports, --no-web (skip the portal), --web-build (serve the portal's existing
// production build with `next start` instead of `next dev`; build it first with `pnpm build:web`), --consortium-chain-id <id>,
// --public-chain-id <id>, --besu-rpc <url> (default http://127.0.0.1:4730), --council-delay <seconds> (default 120).

import { randomBytes } from 'node:crypto'
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { rpcUrlOf as besuRpcUrl, up as besuUp, waitForBlocks } from '@elise/besu'
import type { ConsortiumDeployment, PublicDeployment } from '@elise/chain'
import { CONSORTIUM_VALIDATORS_FILE, readConsortium, readPublic, readValidators } from '@elise/chain/node'
import { reportStatusLabel } from '@elise/credentials/labels'
import type { Hex } from 'viem'
import { type Anvil, rpc, startAnvil } from './anvil.ts'
import { consortiumVars, deploymentFingerprint, forgeDeploy, publicVars, removeDeploymentFiles } from './deploy.ts'
import { filesKeyFor } from './documents.ts'
import { explainProposals, issueDemoKey, seedEmployerChecks } from './employer.ts'
import {
  addr,
  COUNCIL_DELAY_SEC,
  devKey,
  FUNDERS,
  HOLDER_INDEX,
  KEYS,
  KSA,
  KSB,
  PROGRAMS,
  programNames,
  SECOND_BANK_INDEX,
  studentKey,
  superadminKey,
} from './parties.ts'
import { pickPort } from './ports.ts'
import { type Child, ProcessGroup, stopLeftovers } from './processes.ts'
import { anchorIntervalSec, checkRemote, type RemotePublic, resolvePublic } from './public-chain.ts'
import { RUN_FILE, type RunInfo } from './run-info.ts'
import {
  call,
  DEMO_DOCUMENTS,
  type DemoStory,
  GRADUATE,
  type ServiceSecrets,
  type ServiceUrls,
  seedStory,
  servicesFor,
  statusOf,
} from './seed.ts'
import { type StaticServer, serveStatic } from './static.ts'
import { ensureVerifierBuild, verifierConfig } from './verifier.ts'

const HERE = fileURLToPath(new URL('..', import.meta.url))
const ROOT = resolve(HERE, '../..')
const HEARTBEAT_SEC = 2
const DEFAULT_DATA_DIR = join(HERE, '.data')
const PREFERRED = {
  verifier: 4700,
  consortium: 4701,
  public: 4702,
  siakad: 4710,
  feeder: 4711,
  campusA: 4712,
  campusB: 4713,
  attester: 4714,
  anchoring: 4715,
  bank: 4716,
  gateway: 4717,
  fundPuslapdik: 4718,
  fundPemprov: 4719,
  web: 4720,
  dukcapil: 4721,
  identity: 4722,
  governance: 4723,
  ai: 4724,
  scanner: 4725,
  verifyApi: 4727,
}

const { values: opts } = parseArgs({
  args: process.argv.slice(2).filter(a => a !== '--'),
  allowNegative: true,
  options: {
    reset: { type: 'boolean', default: false },
    'data-dir': { type: 'string' },
    'random-ports': { type: 'boolean', default: false },
    web: { type: 'boolean', default: true },
    'web-build': { type: 'boolean', default: false },
    consortium: { type: 'string', default: 'anvil' },
    'besu-rpc': { type: 'string' },
    'council-delay': { type: 'string', default: String(COUNCIL_DELAY_SEC) },
    'consortium-chain-id': { type: 'string' },
    'public-chain-id': { type: 'string', default: '84532' },
    public: { type: 'string' },
    'public-rpc': { type: 'string' },
    'public-deployment': { type: 'string' },
    'anchor-interval': { type: 'string' },
  },
})

if (opts.consortium !== 'anvil' && opts.consortium !== 'besu') {
  console.error(`--consortium ${opts.consortium}: choose anvil or besu`)
  process.exit(2)
}
const besu = opts.consortium === 'besu'
const besuRpc = opts['besu-rpc'] ?? besuRpcUrl()
const councilDelay = Number(opts['council-delay'])
/** An existing remote public chain (Base Sepolia), or null for the launcher's own public anvil. */
let remote: RemotePublic | null
let anchorEverySec: number
try {
  remote = resolvePublic({ public: opts.public, publicRpc: opts['public-rpc'], publicDeployment: opts['public-deployment'] }, process.env)
  anchorEverySec = anchorIntervalSec(remote !== null, opts['anchor-interval'])
} catch (e) {
  console.error(`Failed: ${(e as Error).message}`)
  process.exit(2)
}
const publicName = remote ? (remote.network.name ?? `chain ${remote.network.chainId}`) : 'public chain'
// each kind of run keeps its own chains and data: .data, .data/besu, .data/base-sepolia, .data/besu-base-sepolia
const defaultDir = [besu ? 'besu' : '', remote?.slug ?? ''].filter(Boolean).join('-')
const dataDir = resolve(opts['data-dir'] ?? (defaultDir ? join(DEFAULT_DATA_DIR, defaultDir) : DEFAULT_DATA_DIR))
// Besu's chain id is fixed by its genesis (read from the network below); a remote public chain's by its deployment file
const chainIds = {
  consortium: Number(opts['consortium-chain-id'] ?? 902026),
  public: remote ? remote.network.chainId : Number(opts['public-chain-id']),
}
/** What the deployment fingerprint file holds: the contracts and deploy settings, and which kind of consortium. */
const fingerprintOf = () =>
  `${deploymentFingerprint(councilDelay)}${besu ? ' besu' : ''}${remote ? ` public:${remote.network.deployment.anchorRegistry.toLowerCase()}` : ''}`
const paths = {
  chain: join(dataDir, 'chain'),
  consortiumState: join(dataDir, 'chain', 'consortium.json'),
  publicState: join(dataDir, 'chain', 'public.json'),
  consortiumDeployment: join(dataDir, 'deployments', 'consortium.json'),
  // a remote public chain is described by its own file (docs/deployments/<network>.json); the local one by DeployPublic's
  publicDeployment: remote ? remote.file : join(dataDir, 'deployments', 'public.json'),
  fingerprint: join(dataDir, 'deployments', 'contracts.sha256'),
  services: join(dataDir, 'services'),
  web: join(dataDir, 'web'),
  logs: join(dataDir, 'logs'),
  story: join(dataDir, 'demo.json'),
  documents: join(dataDir, 'dokumen'),
  pids: join(dataDir, 'pids.json'),
  run: join(dataDir, RUN_FILE),
  verifierBuild: join(HERE, 'dist', 'verifier'),
}

const say = (s = '') => console.log(s)

/**
 * The QBFT validators the verifier and verify-api pin for seal checks: docs/deployments/consortium/validators.json on a
 * Besu consortium (when it is for this chain), none on anvil.
 */
function pinnedValidators() {
  if (!besu) return []
  try {
    return readValidators(CONSORTIUM_VALIDATORS_FILE, chainIds.consortium)
  } catch (e) {
    say(`  (validator seals not pinned: ${(e as Error).message})`)
    return []
  }
}
const step = (s: string) => console.log(`  - ${s}`)
const shown = (p: string) => (relative(process.cwd(), p).startsWith('..') ? p : relative(process.cwd(), p) || '.')

/** The consortium chain: an anvil this launcher runs, or the Besu network of infra/besu (not ours to stop). */
type Consortium = { rpcUrl: string; chainId: number; anvil?: Anvil }

let group: ProcessGroup | undefined
let anvils: Anvil[] = []
let besuChain: Consortium | undefined
let web: StaticServer | undefined
let stopping: Promise<never> | undefined

function shutdown(code: number): Promise<never> {
  stopping ??= (async () => {
    say('\nStopping all processes...')
    if (group) {
      const chainProcs = new Set(anvils.map(a => a.proc))
      group.stopping = true
      await group.stop(group.children.filter(c => !chainProcs.has(c.proc)).reverse(), 5000)
      await group.stop(
        group.children.filter(c => chainProcs.has(c.proc)),
        20_000,
      )
      group.clearPidFile()
    }
    rmSync(paths.run, { force: true })
    await web?.close()
    say(code === 0 ? 'Done. Chain state saved for the next run.' : 'Stopped because of an error.')
    process.exit(code)
  })()
  return stopping
}

for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const) process.on(sig, () => void shutdown(0))
process.on('exit', () => group?.killAll())

function onUnexpectedExit(c: Child, code: number | null) {
  if (stopping) return
  console.error(`\n${c.name} stopped unexpectedly (code ${code}). Log: ${shown(c.log)}`)
  void shutdown(1)
}

function wipe(reason: string) {
  say(`${reason}: local data in ${shown(dataDir)} removed, starting fresh.`)
  for (const d of [paths.chain, join(dataDir, 'deployments'), paths.services, paths.story, paths.documents])
    rmSync(d, { recursive: true, force: true })
}

const readJson = <T>(p: string) => JSON.parse(readFileSync(p, 'utf8')) as T

/** What the previous run left: everything (reuse), nothing (fresh), or a partial set (wiped). */
function persistedState(): { dep: ConsortiumDeployment; pub: PublicDeployment; story: DemoStory } | null {
  // Besu keeps its own chain (Docker volumes); only the public anvil has a state file here
  const files = [
    ...(besu ? [] : [paths.consortiumState]),
    ...(remote ? [] : [paths.publicState, paths.publicDeployment]),
    paths.consortiumDeployment,
    paths.story,
  ]
  const present = files.filter(f => existsSync(f))
  if (present.length === 0) return null
  if (present.length < files.length) {
    wipe('The previous run did not finish (incomplete data)')
    return null
  }
  try {
    const dep = readConsortium(paths.consortiumDeployment)
    const pub = readPublic(paths.publicDeployment)
    if (dep.chainId !== chainIds.consortium || pub.chainId !== chainIds.public) {
      wipe(`Saved data is for chain ${dep.chainId}/${pub.chainId}, not ${chainIds.consortium}/${chainIds.public}`)
      return null
    }
    if (!existsSync(paths.fingerprint) || readFileSync(paths.fingerprint, 'utf8').trim() !== fingerprintOf()) {
      wipe('Contracts or deploy settings changed since the last deploy')
      return null
    }
    return { dep, pub, story: readJson<DemoStory>(paths.story) }
  } catch (e) {
    wipe(`Saved data could not be read (${(e as Error).message})`)
    return null
  }
}

/**
 * The Besu network at --besu-rpc. At the default address it is started (`pnpm besu:up`) when it does not answer; it
 * is left running on exit, like any shared network. Resolves once it produces blocks.
 */
async function connectBesu(): Promise<Consortium> {
  let chainId: number
  try {
    ;({ chainId } = await waitForBlocks(besuRpc, 10_000))
  } catch (e) {
    if (opts['besu-rpc'] && opts['besu-rpc'] !== besuRpcUrl())
      throw new Error(`the Besu network at ${besuRpc} does not answer: ${(e as Error).message}`)
    step('Besu network not running: pnpm besu:up (4 QBFT validators in Docker)...')
    ;({ chainId } = await besuUp())
  }
  if (opts['consortium-chain-id'] && chainId !== chainIds.consortium)
    throw new Error(`Besu at ${besuRpc} uses chain ${chainId}, not --consortium-chain-id ${chainIds.consortium}`)
  chainIds.consortium = chainId
  return { rpcUrl: besuRpc, chainId }
}

async function startChains(ports: { consortium: number; public: number }) {
  mkdirSync(paths.chain, { recursive: true })
  let consortium: Consortium
  if (besu) consortium = besuChain ??= await connectBesu()
  else {
    const anvil = await startAnvil({
      port: ports.consortium,
      chainId: chainIds.consortium,
      blockTime: HEARTBEAT_SEC,
      statePath: paths.consortiumState,
      stateInterval: 30,
      accounts: 20,
      logFile: join(paths.logs, 'anvil-consortium.log'),
      detached: true,
    })
    group!.adopt('anvil konsorsium', anvil.proc, join(paths.logs, 'anvil-consortium.log'), paths.consortiumState)
    consortium = { rpcUrl: anvil.rpcUrl, chainId: anvil.chainId, anvil }
  }
  if (remote) {
    anvils = consortium.anvil ? [consortium.anvil] : []
    for (const a of anvils) await syncClock(a.rpcUrl)
    return { consortium, pub: { rpcUrl: remote.rpcUrl, chainId: remote.network.chainId } }
  }
  const pub = await startAnvil({
    port: ports.public,
    chainId: chainIds.public,
    statePath: paths.publicState,
    stateInterval: 30,
    accounts: 20,
    logFile: join(paths.logs, 'anvil-public.log'),
    detached: true,
  })
  group!.adopt('anvil publik', pub.proc, join(paths.logs, 'anvil-public.log'), paths.publicState)
  anvils = consortium.anvil ? [consortium.anvil, pub] : [pub]
  for (const a of anvils) await syncClock(a.rpcUrl)
  return { consortium, pub: { rpcUrl: pub.rpcUrl, chainId: pub.chainId } }
}

/**
 * A shared public registry only accepts consortium blocks above the last one anchored there (possibly by an earlier
 * consortium chain). A fresh anvil consortium is fast-forwarded past it with empty blocks; a Besu network can't be, so
 * the launcher only says how long anchoring has to wait.
 */
async function passRegistryHead(consortiumRpc: string, latestAnchored: bigint) {
  const head = BigInt(await headOf(consortiumRpc))
  if (head > latestAnchored) return
  const gap = latestAnchored - head + 1n
  if (besu) {
    step(
      `WARNING: AnchorRegistry on ${publicName} already holds consortium block #${latestAnchored}, Besu is only at #${head}; new anchors wait ${gap} more blocks`,
    )
    return
  }
  await rpc(consortiumRpc, 'anvil_mine', [`0x${gap.toString(16)}`])
  step(`consortium chain advanced ${gap} empty blocks past block #${latestAnchored}, already recorded on ${publicName}`)
}

/** A chain loaded from --state resumes at the time it was dumped; move its clock to now so block times stay real. */
async function syncClock(rpcUrl: string) {
  const now = Math.floor(Date.now() / 1000)
  const latest = await rpc<{ timestamp: string }>(rpcUrl, 'eth_getBlockByNumber', ['latest', false])
  if (now > Number(latest.timestamp)) await rpc(rpcUrl, 'anvil_setTime', [now])
}

async function stopChains() {
  await group!.stop(anvils.map(a => group!.children.find(c => c.proc === a.proc)!).filter(Boolean), 20_000)
  group!.children.splice(0, group!.children.length, ...group!.children.filter(c => !anvils.some(a => a.proc === c.proc)))
  group!.stopping = false
  anvils = []
}

const validatorCount = async (rpcUrl: string) =>
  (await rpc<string[]>(rpcUrl, 'qbft_getValidatorsByBlockNumber', ['latest']).catch(() => [] as string[])).length

const hasCode = async (rpcUrl: string, address: Hex) => ((await rpc<string>(rpcUrl, 'eth_getCode', [address, 'latest'])) ?? '0x').length > 2
const headOf = async (rpcUrl: string) => Number(await rpc<string>(rpcUrl, 'eth_blockNumber'))

async function waitHttp(name: string, url: string, child: Child) {
  for (let i = 0; i < 300; i++) {
    try {
      await fetch(url)
      return
    } catch {}
    if (child.proc.exitCode !== null) throw new Error(`${name} berhenti saat dijalankan. Log: ${shown(child.log)}`)
    await new Promise(r => setTimeout(r, 100))
  }
  throw new Error(`${name} does not answer at ${url}. Log: ${shown(child.log)}`)
}

const GOVERNANCE_STATE: Record<string, string> = {
  PENDING: 'awaiting approval',
  QUEUED: 'waiting period',
  READY: 'ready to execute',
  EXECUTED: 'executed',
  CANCELLED: 'cancelled',
}

/** Names of the institutional keys of this demo, for the transparency page. */
function addressBook(): Record<string, string> {
  return {
    [addr(superadminKey())]: 'Superadmin Kemdikti',
    [addr(KEYS.pddikti)]: 'PDDikti',
    [addr(KEYS.bank)]: 'Bank mitra (simulasi)',
    [addr(devKey(SECOND_BANK_INDEX))]: 'Bank mitra kedua (simulasi)',
    [addr(KEYS.relayer)]: 'Operator identitas (relayer)',
    ...Object.fromEntries(PROGRAMS.map(p => [addr(p.key), `${p.campus} · ${p.prodi}`])),
    ...Object.fromEntries(FUNDERS.map(f => [addr(f.key), f.name])),
  }
}

/** Privy App ID from the shell that started the demo (`PRIVY_APP_ID=… pnpm demo`); public, but never printed. */
const privyAppId = process.env.PRIVY_APP_ID?.trim() || null

/** A fresh random secret (43 characters, above the 32 the services require). */
const serviceSecret = () => randomBytes(32).toString('base64url')

/**
 * apps/web in dev mode, pointed at this run's services. It holds no chain keys; it signs its calls with the same
 * per-run secrets the services were started with (one per service).
 */
async function startPortal(
  port: number,
  url: ServiceUrls,
  secrets: ServiceSecrets,
  verifier: string,
  rpcUrl: string,
  base: Record<string, string>,
  ai: { url: string; secret: string },
  extra: Record<string, string> = {},
) {
  const cwd = join(ROOT, 'apps', 'web')
  const campuses = Object.fromEntries(
    PROGRAMS.map((prog, i) => [
      prog.code,
      {
        url: i === 0 ? url.campusA : url.campusB,
        secret: i === 0 ? secrets.campusA : secrets.campusB,
        campus: prog.campus,
        prodi: prog.prodi,
      },
    ]),
  )
  const env = {
    ...base,
    NODE_ENV: opts['web-build'] ? 'production' : 'development',
    ELISE_COOKIE_SECURE: '0', // plain http on 127.0.0.1
    NEXT_TELEMETRY_DISABLED: '1',
    ELISE_SESSION_SECRET: serviceSecret(),
    ELISE_DATA_DIR: paths.web,
    CAMPUS_SERVICES: JSON.stringify(campuses),
    ATTESTER_URL: url.attester,
    ATTESTER_SECRET: secrets.attester,
    BANK_URL: url.bank,
    BANK_GATEWAY_URL: url.gateway,
    BANK_GATEWAY_SECRET: secrets.gateway,
    IDENTITY_RELAYER_URL: url.identity,
    IDENTITY_RELAYER_SECRET: secrets.identity,
    GOVERNANCE_URL: url.governance,
    GOVERNANCE_SECRET: secrets.governance,
    AI_ASSISTANT_URL: ai.url,
    AI_ASSISTANT_SECRET: ai.secret,
    // the web2 scanner front door is only wired when sebuah mesin pemindai eksternal dikonfigurasi (see services/scanner)
    ...(process.env.SCAN_ENGINE_URL?.trim() ? { SCANNER_URL: url.scanner, SCANNER_SECRET: secrets.scanner } : {}),
    FUND_SERVICES: JSON.stringify(
      Object.fromEntries(
        FUNDERS.map(f => [
          f.code,
          { url: url.funds[f.code], secret: secrets.funds[f.code], name: f.name, ...(f.agency ? { agency: f.agency } : {}) },
        ]),
      ),
    ),
    VERIFIER_URL: `${verifier}/`,
    CONSORTIUM_RPC_URL: rpcUrl,
    CONSORTIUM_CHAIN_ID: String(chainIds.consortium),
    CONSORTIUM_DEPLOYMENT: paths.consortiumDeployment,
    ELISE_SEMESTERS: '20242,20251',
    ELISE_DEMO: '1',
    // the student's wallet: a Privy embedded wallet when the shell has a Privy App ID (public), else the demo wallet
    ...(privyAppId ? { PRIVY_APP_ID: privyAppId } : {}),
    ...extra,
  }
  const next = join(cwd, 'node_modules', 'next', 'dist', 'bin', 'next')
  const log = join(paths.logs, 'portal.log')
  if (!group) throw new Error('process group not started')
  const mode = opts['web-build'] ? 'start' : 'dev'
  if (mode === 'start' && !existsSync(join(cwd, '.next', 'BUILD_ID')))
    throw new Error('--web-build: no portal build yet; run pnpm build:web first')
  const child = group.spawn('portal', process.execPath, [next, mode, '-p', String(port), '-H', '127.0.0.1'], { cwd, env, log })
  const at = `http://127.0.0.1:${port}`
  await waitHttp('portal', at, child)
  // compile the login page once so the first visit isn't slow
  await fetch(`${at}/masuk`).catch(() => {})
  return at
}

async function main() {
  say(`ELISE local demo${besu ? ', Besu QBFT consortium' : ''} (data: ${shown(dataDir)})`)
  mkdirSync(dataDir, { recursive: true })
  const leftovers = await stopLeftovers(paths.pids)
  if (leftovers.length) say(`Stopped processes left by the previous run: ${leftovers.join(', ')}`)
  if (opts.reset) {
    say('--reset: chains, deployments and service data removed.')
    for (const d of [paths.chain, join(dataDir, 'deployments'), paths.services, paths.web, paths.story, paths.documents, paths.logs])
      rmSync(d, { recursive: true, force: true })
  }
  mkdirSync(paths.logs, { recursive: true })
  for (const f of [
    ...(besu ? [] : ['anvil-consortium']),
    ...(remote ? [] : ['anvil-public']),
    'siakad',
    'neo-feeder',
    'campus-ksa',
    'campus-ksb',
    'pddikti-attester',
    'anchoring-job',
    'bank',
    'bank-gateway',
    ...FUNDERS.map(f => `fund-${f.code.toLowerCase()}`),
    'dukcapil',
    'identity-relayer',
    'governance',
    'ai-assistant',
    'verify-api',
    'portal',
  ])
    writeFileSync(join(paths.logs, `${f}.log`), '')
  group = new ProcessGroup(paths.pids, onUnexpectedExit)

  if (ensureVerifierBuild(paths.verifierBuild)) step(`apps/verifier built to ${shown(paths.verifierBuild)}`)

  const taken = new Set<number>()
  const port = async (k: keyof typeof PREFERRED) => pickPort(opts['random-ports'] ? undefined : PREFERRED[k], taken)
  const ports = { consortium: besu ? 0 : await port('consortium'), public: remote ? 0 : await port('public') }
  const remoteState = remote ? await checkRemote(remote) : null
  if (remote && remoteState) {
    step(
      `public chain ${publicName} ${remote.rpcUrl} (chain ${chainIds.public}), AnchorRegistry ${remote.network.deployment.anchorRegistry}, last anchor consortium block #${remoteState.latestBlock}`,
    )
    step(`anchorer ${remote.anchorer} (key from env ANCHORER_KEY), balance ${remoteState.balanceEth} ETH`)
    if (remoteState.low) step(`WARNING: anchorer balance is down to ${remoteState.balanceEth} ETH; top up from the ${publicName} faucet`)
  }

  // Besu first: its chain id (from the genesis) decides whether the persisted deployment belongs to it
  if (besu) besuChain = await connectBesu()
  let saved = persistedState()
  let { consortium, pub } = await startChains(ports)
  if (saved) {
    const problem = !(await hasCode(consortium.rpcUrl, saved.dep.anchor))
      ? 'contracts missing on the saved consortium chain'
      : !(await hasCode(pub.rpcUrl, saved.pub.anchorRegistry))
        ? `AnchorRegistry missing on ${remote ? publicName : 'the saved public chain'}`
        : (await headOf(consortium.rpcUrl)) < saved.story.headAfterSeed
          ? 'the saved consortium chain is behind the service data'
          : null
    if (problem) {
      await stopChains()
      wipe(`Chain state does not match (${problem})`)
      saved = null
      ;({ consortium, pub } = await startChains(ports))
    }
  }
  step(
    besu
      ? `consortium chain ${consortium.rpcUrl} (Besu QBFT, chain ${chainIds.consortium}, ${await validatorCount(consortium.rpcUrl)} validators)`
      : `consortium chain ${consortium.rpcUrl} (chain ${chainIds.consortium}, empty block every ${HEARTBEAT_SEC} s)`,
  )
  if (!remote) step(`public chain     ${pub.rpcUrl} (chain ${chainIds.public})`)

  let dep: ConsortiumDeployment
  let pubDep: PublicDeployment
  if (saved) {
    dep = saved.dep
    pubDep = saved.pub
    step(`using the saved deployment (AcademicAnchor ${dep.anchor})`)
  } else {
    mkdirSync(join(dataDir, 'deployments'), { recursive: true })
    step(
      remote
        ? `deploying consortium contracts (forge script DeployConsortium; the public chain uses the existing ${publicName} deployment)...`
        : 'deploying contracts (forge script DeployConsortium + DeployPublic)...',
    )
    const fingerprint = fingerprintOf()
    const targets = [
      ['consortium', consortium.rpcUrl, chainIds.consortium, consortiumVars(councilDelay), paths.consortiumDeployment],
      ['public', pub.rpcUrl, chainIds.public, publicVars(undefined, councilDelay), paths.publicDeployment],
    ] as const
    for (const [kind, rpcUrl, chainId, vars, dest] of remote ? targets.slice(0, 1) : targets) {
      try {
        copyFileSync(forgeDeploy(kind, rpcUrl, chainId, vars), dest)
      } finally {
        removeDeploymentFiles(kind, chainId)
      }
    }
    writeFileSync(paths.fingerprint, `${fingerprint}\n`)
    dep = readConsortium(paths.consortiumDeployment)
    pubDep = readPublic(paths.publicDeployment)
    step(`deploy done (AcademicAnchor ${dep.anchor}, AnchorRegistry ${pubDep.anchorRegistry})`)
  }
  if (remoteState) await passRegistryHead(consortium.rpcUrl, remoteState.latestBlock)

  const p = {
    siakad: await port('siakad'),
    feeder: await port('feeder'),
    campusA: await port('campusA'),
    campusB: await port('campusB'),
    attester: await port('attester'),
    anchoring: await port('anchoring'),
    bank: await port('bank'),
    gateway: await port('gateway'),
    fundPuslapdik: await port('fundPuslapdik'),
    fundPemprov: await port('fundPemprov'),
    dukcapil: await port('dukcapil'),
    identity: await port('identity'),
    governance: await port('governance'),
    ai: await port('ai'),
    scanner: await port('scanner'),
    verifyApi: await port('verifyApi'),
    verifier: await port('verifier'),
    web: opts.web ? await port('web') : 0,
  }
  const at = (n: number) => `http://127.0.0.1:${n}`
  const url: ServiceUrls = {
    siakad: at(p.siakad),
    feeder: `${at(p.feeder)}/ws/live2.php`,
    campusA: at(p.campusA),
    campusB: at(p.campusB),
    attester: at(p.attester),
    anchoring: at(p.anchoring),
    bank: at(p.bank),
    gateway: at(p.gateway),
    funds: { PUSLAPDIK: at(p.fundPuslapdik), PEMPROV: at(p.fundPemprov) },
    dukcapil: at(p.dukcapil),
    identity: at(p.identity),
    governance: at(p.governance),
    scanner: at(p.scanner),
  }

  // one Feeder secret per account, fresh each run; each service gets only its own
  const secret = () => randomBytes(18).toString('base64url')
  const feederSecrets: Record<string, string> = { PDDIKTI: secret(), [KSA]: secret(), [KSB]: secret() }
  for (const f of FUNDERS) feederSecrets[f.feeder] = secret()
  // one SERVICE_AUTH_SECRET per service, fresh each run; only that service and the portal (and this seeder) know it
  const secrets: ServiceSecrets = {
    campusA: serviceSecret(),
    campusB: serviceSecret(),
    attester: serviceSecret(),
    anchoring: serviceSecret(),
    gateway: serviceSecret(),
    funds: Object.fromEntries(FUNDERS.map(f => [f.code, serviceSecret()])),
    identity: serviceSecret(),
    governance: serviceSecret(),
    scanner: serviceSecret(),
  }
  // the AI service: its own secret (only it and the portal know it) and the provider settings from this shell, if any
  const ai = { url: at(p.ai), secret: serviceSecret() }
  // each campus-adapter asks anchoring-job for an anchor after issuing a diploma or KTM, with its own request secret
  const anchorRequest: Record<string, string> = Object.fromEntries(PROGRAMS.map(prog => [prog.code, serviceSecret()]))
  // the employer verification API: its own secret, shared only with the portal (key management)
  const verifyApi = { url: at(p.verifyApi), secret: serviceSecret() }
  const aiEnv = Object.fromEntries(
    [
      'ELISE_AI_PROVIDER',
      'ELISE_AI_MODEL',
      'ELISE_AI_CLAUDE_BIN',
      'ANTHROPIC_API_KEY',
      'FEATHERLESS_API_KEY',
      'AI_DOCUMENT_IMAGES',
      'AI_RATE_LIMIT',
      'AI_TIMEOUT_MS',
      // the claude CLI reads its login from the user's home and keychain
      'USER',
      'LOGNAME',
      'TMPDIR',
      'SHELL',
    ].flatMap(k => (process.env[k] ? [[k, process.env[k] as string]] : [])),
  )
  // the core bank's client keys (gateway reads the feed and refunds, Puslapdik orders payouts) and the HMAC secret of
  // the bank's notices to each campus: fresh each run, each given only to the two ends that use it
  const bankClients: Record<string, string> = { gateway: secret(), ...Object.fromEntries(FUNDERS.map(f => [f.bankClient, secret()])) }
  const callback: Record<string, string> = { [KSA]: serviceSecret(), [KSB]: serviceSecret() }
  // each campus's token for SIAKAD's bulk grade import (CSV upload): fresh each run, known only to SIAKAD and that campus
  const importTokens: Record<string, string> = { [KSA]: serviceSecret(), [KSB]: serviceSecret() }
  // the identity operator's client key at Dukcapil: fresh each run, known only to the mock and the relayer
  const dukcapilKey = serviceSecret()
  const base = { PATH: process.env.PATH ?? '', HOME: process.env.HOME ?? '', HOST: '127.0.0.1', RPC_POLL_MS: '200' }
  const chainEnv = { RPC_URL: consortium.rpcUrl, CHAIN_ID: String(chainIds.consortium), DEPLOYMENT: paths.consortiumDeployment }
  const dir = (name: string) => join(paths.services, name)
  // The web2 security scanner (services/scanner) drives an external scan engine, which is not part of this demo.
  // It only starts when the operator points SCAN_ENGINE_URL at a running engine; otherwise the portal shows it as not configured.
  const engineUrl = process.env.SCAN_ENGINE_URL?.trim()
  const services: { name: string; log: string; pkg: string; ready: string; env: Record<string, string> }[] = [
    {
      name: 'mock SIAKAD',
      log: 'siakad',
      pkg: 'mocks/siakad',
      ready: url.siakad,
      env: { DATA_DIR: dir('siakad'), PORT: String(p.siakad), IMPORT_TOKENS: JSON.stringify(importTokens) },
    },
    {
      name: 'mock Neo Feeder',
      log: 'neo-feeder',
      pkg: 'mocks/neo-feeder',
      ready: at(p.feeder),
      env: { DATA_DIR: dir('neo-feeder'), PORT: String(p.feeder), FEEDER_PASSWORDS: JSON.stringify(feederSecrets) },
    },
    ...PROGRAMS.map((prog, i) => ({
      name: `campus-adapter ${prog.code.split('/')[0]}`,
      log: i === 0 ? 'campus-ksa' : 'campus-ksb',
      pkg: 'services/campus-adapter',
      ready: i === 0 ? url.campusA : url.campusB,
      env: {
        ...chainEnv,
        CAMPUS_KEY: prog.key,
        PROGRAM_CODE: prog.code,
        CAMPUS_NAME: prog.campus,
        PROGRAM_TITLE: prog.title,
        SIAKAD_URL: url.siakad,
        SIAKAD_IMPORT_TOKEN: importTokens[prog.code] as string,
        FEEDER_URL: url.feeder,
        FEEDER_PASSWORD: feederSecrets[prog.code] as string,
        SERVICE_AUTH_SECRET: i === 0 ? secrets.campusA : secrets.campusB,
        BANK_CALLBACK_SECRET: callback[prog.code] as string,
        // the bank's notice only puts the receipt in the campus book; booking it on-chain is the campus staff's step
        AUTO_BOOK: '0',
        // uploaded documents are encrypted with this key; kept in the service's data dir so they survive restarts
        FILES_KEY: filesKeyFor(dir(i === 0 ? 'campus-ksa' : 'campus-ksb')),
        DATA_DIR: dir(i === 0 ? 'campus-ksa' : 'campus-ksb'),
        PORT: String(i === 0 ? p.campusA : p.campusB),
        POLL_MS: '3000',
        ANCHORING_URL: url.anchoring,
        ANCHOR_REQUEST_SECRET: anchorRequest[prog.code] as string,
      },
    })),
    {
      name: 'pddikti-attester',
      log: 'pddikti-attester',
      pkg: 'services/pddikti-attester',
      ready: url.attester,
      env: {
        ...chainEnv,
        AUTHORITY_KEY: KEYS.pddikti,
        FEEDER_URL: url.feeder,
        FEEDER_PASSWORD: feederSecrets.PDDIKTI as string,
        SERVICE_AUTH_SECRET: secrets.attester,
        DATA_DIR: dir('pddikti-attester'),
        PORT: String(p.attester),
        POLL_MS: '0',
      },
    },
    {
      name: 'anchoring-job',
      log: 'anchoring-job',
      pkg: 'services/anchoring-job',
      ready: url.anchoring,
      env: {
        // the only process that sees the remote anchorer key (from the launcher's env, never written anywhere)
        ANCHOR_KEY: remote ? remote.anchorKey : KEYS.anchorer,
        CONSORTIUM_RPC_URL: consortium.rpcUrl,
        PUBLIC_RPC_URL: pub.rpcUrl,
        PUBLIC_CHAIN_ID: String(chainIds.public),
        PUBLIC_DEPLOYMENT: paths.publicDeployment,
        PORT: String(p.anchoring),
        INTERVAL_MS: String(anchorEverySec * 1000),
        SERVICE_AUTH_SECRET: secrets.anchoring,
        ANCHOR_REQUEST_SECRETS: Object.entries(anchorRequest)
          .map(([code, s]) => `${code}=${s}`)
          .join(','),
        ...(remote
          ? {
              // a public RPC: poll receipts once a second (Base makes a block every 2 s) instead of the local 200 ms
              RPC_POLL_MS: '1000',
              ...(remote.network.name ? { PUBLIC_NETWORK_NAME: remote.network.name } : {}),
              ...(remote.network.explorer ? { PUBLIC_EXPLORER_URL: remote.network.explorer } : {}),
            }
          : {}),
      },
    },
    {
      name: 'mock bank',
      log: 'bank',
      pkg: 'mocks/bank',
      ready: url.bank,
      env: {
        DATA_DIR: dir('bank'),
        PORT: String(p.bank),
        BANK_CLIENTS: Object.entries(bankClients)
          .map(([name, k]) => `${name}=${k}`)
          .join(','),
        BANK_WEBHOOK_URL: `${url.gateway}/bank/events`,
      },
    },
    {
      name: 'bank-gateway',
      log: 'bank-gateway',
      pkg: 'services/bank-gateway',
      ready: url.gateway,
      env: {
        ...chainEnv,
        BANK_KEY: KEYS.bank,
        BANK_URL: url.bank,
        BANK_API_KEY: bankClients.gateway as string,
        SERVICE_AUTH_SECRET: secrets.gateway,
        CAMPUS_URLS: `${KSA}=${url.campusA},${KSB}=${url.campusB}`,
        CAMPUS_CALLBACK_SECRETS: `${KSA}=${callback[KSA] as string},${KSB}=${callback[KSB] as string}`,
        DATA_DIR: dir('bank-gateway'),
        PORT: String(p.gateway),
        POLL_MS: '5000',
      },
    },
    ...FUNDERS.map(f => ({
      name: `layanan dana ${f.code}`,
      log: `fund-${f.code.toLowerCase()}`,
      pkg: 'services/kip-service',
      ready: url.funds[f.code] as string,
      env: {
        ...chainEnv,
        FUNDER_KEY: f.key,
        FEEDER_URL: url.feeder,
        FEEDER_USERNAME: f.feeder,
        FEEDER_PASSWORD: feederSecrets[f.feeder] as string,
        BANK_URL: url.bank,
        BANK_API_KEY: bankClients[f.bankClient] as string,
        SERVICE_AUTH_SECRET: secrets.funds[f.code] as string,
        FILES_KEY: filesKeyFor(dir(`fund-${f.code.toLowerCase()}`)),
        DATA_DIR: dir(`fund-${f.code.toLowerCase()}`),
        PORT: String(url.funds[f.code]?.split(':').at(-1)),
      },
    })),
    {
      name: 'mock Dukcapil',
      log: 'dukcapil',
      pkg: 'mocks/dukcapil',
      ready: url.dukcapil,
      env: { PORT: String(p.dukcapil), DUKCAPIL_CLIENTS: `identity-relayer=${dukcapilKey}` },
    },
    {
      name: 'identity-relayer',
      log: 'identity-relayer',
      pkg: 'services/identity-relayer',
      ready: url.identity,
      env: {
        ...chainEnv,
        RELAYER_KEY: KEYS.relayer,
        DUKCAPIL_URL: url.dukcapil,
        DUKCAPIL_API_KEY: dukcapilKey,
        SERVICE_AUTH_SECRET: secrets.identity,
        DATA_DIR: dir('identity-relayer'),
        PORT: String(p.identity),
      },
    },
    {
      name: 'governance',
      log: 'governance',
      pkg: 'services/governance',
      ready: url.governance,
      env: {
        ...chainEnv,
        SUPERADMIN_KEY: superadminKey(),
        SERVICE_AUTH_SECRET: secrets.governance,
        // institutions behind the addresses the transparency page shows (published, nothing personal)
        ADDRESS_BOOK: JSON.stringify(addressBook()),
        DATA_DIR: dir('governance'),
        PORT: String(p.governance),
      },
    },
    {
      name: 'ai-assistant',
      log: 'ai-assistant',
      pkg: 'services/ai-assistant',
      ready: ai.url,
      env: {
        ...aiEnv,
        SERVICE_AUTH_SECRET: ai.secret,
        // the public verifier may ask for "Jelaskan hasil ini" (CORS and Origin check)
        VERIFIER_ORIGINS: `${at(p.verifier)},http://localhost:${p.verifier}`,
        DATA_DIR: dir('ai-assistant'),
        PORT: String(p.ai),
      },
    },
    {
      name: 'verify-api',
      log: 'verify-api',
      pkg: 'services/verify-api',
      ready: `${verifyApi.url}/health`,
      env: {
        ...chainEnv,
        PUBLIC_RPC_URL: pub.rpcUrl,
        PUBLIC_CHAIN_ID: String(chainIds.public),
        PUBLIC_DEPLOYMENT: paths.publicDeployment,
        PROGRAM_NAMES: JSON.stringify(programNames()),
        // Besu: seal checks against the validator set pinned in docs/deployments (anvil has no seals)
        ...(pinnedValidators().length ? { VALIDATORS_FILE: CONSORTIUM_VALIDATORS_FILE } : {}),
        SERVICE_AUTH_SECRET: verifyApi.secret,
        DATA_DIR: dir('verify-api'),
        PORT: String(p.verifyApi),
      },
    },
    ...(engineUrl
      ? [
          {
            name: 'scanner',
            log: 'scanner',
            pkg: 'services/scanner',
            ready: url.scanner,
            env: {
              SCAN_ENGINE_URL: engineUrl,
              SCAN_ENGINE_TOKEN: process.env.SCAN_ENGINE_TOKEN?.trim() ?? '',
              SERVICE_AUTH_SECRET: secrets.scanner,
              PORT: String(p.scanner),
            },
          },
        ]
      : []),
  ]
  for (const s of services) {
    const cwd = join(ROOT, s.pkg)
    const log = join(paths.logs, `${s.log}.log`)
    const child = group.spawn(s.name, process.execPath, [join(cwd, 'src', 'main.ts')], { cwd, env: { ...base, ...s.env }, log })
    await waitHttp(s.name, s.ready, child)
  }
  step(
    'running: mock SIAKAD, Neo Feeder, bank and Dukcapil; campus-adapter KSA + KSB, pddikti-attester, anchoring-job, bank-gateway, Puslapdik + Pemprov fund services, identity-relayer, governance, ai-assistant, verify-api',
  )
  // for `pnpm demo:process` and `pnpm demo:anchor`; this run's secrets of those two, owner-only, removed on stop
  const run: RunInfo = {
    attester: { url: url.attester, secret: secrets.attester },
    anchoring: { url: url.anchoring, secret: secrets.anchoring },
  }
  writeFileSync(paths.run, JSON.stringify(run, null, 2), { mode: 0o600 })
  const api = servicesFor(url, secrets)

  const config = verifierConfig(
    dep,
    pubDep,
    { consortium: consortium.rpcUrl, public: pub.rpcUrl },
    programNames(),
    opts.web ? at(p.web) : undefined,
    remote ? { name: remote.network.name, explorer: remote.network.explorer } : undefined,
    ai.url,
    pinnedValidators(),
  )
  web = await serveStatic(paths.verifierBuild, { port: p.verifier, files: { '/config.json': JSON.stringify(config, null, 2) } })
  step(`public verifier ${web.url}`)

  const publicEnv = {
    PUBLIC_RPC_URL: pub.rpcUrl,
    PUBLIC_CHAIN_ID: String(chainIds.public),
    PUBLIC_DEPLOYMENT: paths.publicDeployment,
    ...(remote?.network.name ? { PUBLIC_NETWORK_NAME: remote.network.name } : {}),
    ...(remote?.network.explorer ? { PUBLIC_EXPLORER_URL: remote.network.explorer } : {}),
  }
  const portal = opts.web
    ? await startPortal(p.web, url, secrets, web.url, consortium.rpcUrl, { ...base, ...publicEnv }, ai, {
        VERIFY_API_URL: verifyApi.url,
        VERIFY_API_SECRET: verifyApi.secret,
      })
    : undefined
  if (portal) step(`portal ${portal}`)

  let story: DemoStory
  if (saved) {
    story = saved.story
    // a reloaded anvil only holds state for blocks it mined since loading, so proofs need an anchor from now (Besu
    // keeps every state, but the last anchor may be old: anchor the head so new state is provable right away)
    // forced: a reloaded anvil may only have empty blocks since, but it still needs an anchor it holds state for
    const a = await call<{ action: string; blockNumber: number; latestAnchored?: number; tx?: string }>(
      'POST',
      [api.anchoring, '/anchor'],
      { force: !besu },
    )
    step(
      a.action !== 'anchored'
        ? `anchor skipped: consortium block #${a.blockNumber}, ${publicName} already holds #${a.latestAnchored}`
        : besu
          ? `new anchor of consortium block #${a.blockNumber}${a.tx ? ` (tx ${a.tx})` : ''}`
          : `new anchor of consortium block #${a.blockNumber}${a.tx ? ` (tx ${a.tx})` : ''} (storage proofs use a block anvil holds now)`,
    )
  } else {
    say('\nDemo story:')
    story = await seedStory(api, addr(studentKey(GRADUATE.nim, 'diploma')), step, () => headOf(consortium.rpcUrl), {
      chainId: dep.chainId,
      fund: dep.fund,
      did: dep.did,
    })
    writeFileSync(paths.story, JSON.stringify(story, null, 2))
    // employers check Siti's diploma and a KTM through the API, so "Who checked my data" has entries from the start
    const checks = await seedEmployerChecks(
      verifyApi.url,
      verifyApi.secret,
      {
        diploma: `${web.url}/ijazah/#${story.diplomaFragment}`,
        card: story.ktm
          ? { link: `${web.url}/ktm/#${story.ktm.active.fragment}`, name: story.ktm.active.name, cardId: story.ktm.active.cardId }
          : undefined,
      },
      { name: story.name, tokenId: story.tokenId },
    ).catch((e: Error) => [`employer checks not seeded: ${e.message.split('\n')[0]}`])
    for (const line of checks) step(line)
  }

  // each proposal's plain-language explanation (from the decoded call only), written once; also for chains from older runs
  if (story.governance) {
    const names = Object.fromEntries(PROGRAMS.map(x => [x.code, `${x.campus} · ${x.prodi}`]))
    const added = await explainProposals(api.governance, ai, dep, names).catch((e: Error) => {
      step(`proposal explanations not saved yet: ${e.message.split('\n')[0]}`)
      return 0
    })
    if (added) step(`saved automatic explanations for ${added} governance proposals (from the proposal data only, without reasons)`)
  }
  // one API key for the HR demo, fresh each run (the previous one is revoked); shown only in this summary
  const demoKey = await issueDemoKey(verifyApi.url, verifyApi.secret)

  const aiHealth = await fetch(`${ai.url}/health`)
    .then(r => r.json() as Promise<{ configured: boolean; provider: string; model: string; offReason: string | null }>)
    .catch(() => null)
  const aiLine = !aiHealth
    ? 'not answering'
    : aiHealth.configured
      ? `${aiHealth.provider} (${aiHealth.model}); document checker, student Assistant, Ask the data`
      : 'off (set ELISE_AI_PROVIDER=claude-cli | anthropic | featherless to turn it on); AI features show "AI not configured"'
  const [ksa, ksb] = await Promise.all([statusOf(api.campusA, story.revisedSemester), statusOf(api.campusB, story.revisedSemester)])
  const v = web.url
  const docs = story.documents
  if (docs) {
    // the notarized files, rebuilt byte for byte, to try in the verifier
    mkdirSync(paths.documents, { recursive: true })
    for (const d of Object.values(DEMO_DOCUMENTS)) writeFileSync(join(paths.documents, d.name), d.bytes())
  }
  const documentLines = docs
    ? `Check a document      ${v}/dokumen/
                      pick a file in ${shown(paths.documents)}: Siti's yudisium decree (KSA) and KSB's grade revision
                      evidence, both recorded on the ELISE network; a file changed by one byte: not recorded
`
    : ''
  const pay = story.payments
  const ktm = story.ktm
  const idLines = story.identity
    ? `Digital identity      ${story.identity.name} (${story.identity.nim}): NIK bound to digital identity ${story.identity.did}
                      (Dukcapil match; only a NIK fingerprint on the network; sign in as ${story.identity.nim} → Digital identity)
`
    : ''
  const ktmLines = ktm
    ? `Active KTM            ${v}/ktm/#${ktm.active.fragment}
                      KTM #${ktm.active.cardId} of ${ktm.active.name} (${ktm.active.nim}), NIM and email hidden; sign in as ${ktm.active.nim} → My student ID
Revoked KTM           ${v}/ktm/#${ktm.revoked.fragment}
                      KTM #${ktm.revoked.cardId} of ${ktm.revoked.name}: ${ktm.revoked.reason}
`
    : ''
  const obj = story.objections
  const objectionLines = obj
    ? `Objections            #${obj.open.id} ${obj.open.course} by ${obj.open.nim} filed, awaiting KSA; #${obj.resolved.id} ${obj.resolved.course} by ${obj.resolved.nim} ${obj.resolved.outcome === 'DITERIMA' ? 'accepted' : 'rejected'} by KSB
                      (sign in as ${obj.open.nim} → My objections; admin.ksa → Objections; pddikti → Program status)
`
    : ''
  const gov = story.governance
  // states now, not when the story was told: the queued proposal may be ready (or executed) by a later start
  const govState = gov
    ? await call<{ proposals: { id: number; state: string }[] }>('GET', [api.governance, '/state']).catch(() => null)
    : null
  const stateOf = (id: number, fallback: string) => GOVERNANCE_STATE[govState?.proposals.find(x => x.id === id)?.state ?? ''] ?? fallback
  const governanceLines = gov
    ? `Governance            Kemdikti superadmin (the only council member, also holds the emergency pause), waiting period ${councilDelay} s
                      #${gov.executed.id} ${stateOf(gov.executed.id, 'executed')}: ${gov.executed.summary}
                      #${gov.queued.id} ${stateOf(gov.queued.id, 'waiting period')}: ${gov.queued.summary}
${
  portal
    ? `Transparency          ${portal}/transparansi   (public, no sign-in; superadmin → Governance)
`
    : ''
}`
    : ''
  const paymentLines = pay
    ? `
Payments              ${pay.matched} receipts (UKT, graduation, fund payouts) recorded by bank and campus; 1 not booked by the campus (${pay.hidden.nim})
                      Siti's UKT paid twice → refund awaiting her confirmation
Hidden receipt        ${v}/kwitansi/#${pay.hidden.kwitansiFragment}
                      (UKT of ${pay.hidden.nim}: paid to the bank, not booked by the campus)
Scholarships & aid    ${pay.funds.map(f => `${f.name} → ${f.recipients.join(', ')}`).join('; ')}
                      Siti's KIP Kuliah awaits confirmation; Dimas's Beasiswa Pemprov received in full (sign in as 2305110002 →
                      Payments / Scholarships & aid; the demo digital wallet uses dev account key #${HOLDER_INDEX})
`
    : ''
  say(`
ELISE is ready. Ctrl-C to stop.

Semester ${story.revisedSemester} status: KSA ${reportStatusLabel(ksa.status, 'en')}, KSB ${reportStatusLabel(ksb.status, 'en')}
AI: ${aiLine}

${portal ? `Portal                ${portal}   (demo password: elise2026; English UI, EN/ID toggle in the top bar)\n                      admin.ksa, dosen.ksa, admin.ksb, superadmin, pddikti, lldikti, puslapdik, pemprov, 2305110002 (Siti, has a diploma), 2305110003 (Dimas, has a KTM)\n                      student wallet: ${privyAppId ? 'Privy (PRIVY_APP_ID from env; the demo wallet can still be chosen)' : 'demo wallet in the browser (set PRIVY_APP_ID for Privy)'}\n\n` : ''}Public verification   ${v}/
Diploma (2 courses)   ${v}/ijazah/#${story.diplomaFragment}
Grade proof           ${v}/nilai/#${story.gradeFragment}
                      diploma #${story.tokenId} of ${story.name} (${story.nim}); grade proof ${story.gradeCourse}
${ktmLines}${documentLines}${objectionLines}${idLines}${governanceLines}${paymentLines}
HR verification API   ${verifyApi.url}/v1/verify   (key "HR demo", shown only once; the next run makes a new key)
                      key: ${demoKey}
                      curl -s -X POST ${verifyApi.url}/v1/verify -H "Authorization: Bearer ${demoKey}" \\
                        -H 'content-type: application/json' -d '{"package": "${v}/ijazah/#${story.diplomaFragment.slice(0, 12)}…"}'
                      (put the diploma link above in package; superadmin → Verification API for other keys)
Services (every API only accepts service tokens from the portal; their secrets are new every run)
  mock SIAKAD           ${url.siakad}
  mock Neo Feeder       ${url.feeder}
  mock bank             ${url.bank}   (students' virtual accounts and statements open; payouts and feed need a client key)
  campus-adapter KSA    ${url.campusA}
  campus-adapter KSB    ${url.campusB}
  pddikti-attester      ${url.attester}   (manual checks: PDDikti queue → Process queue in the portal, or pnpm demo:process${dataDir === DEFAULT_DATA_DIR ? '' : ` -- --data-dir ${shown(dataDir)}`})
  anchoring-job         ${url.anchoring}   (anchors to ${publicName} ${anchorEverySec > 0 ? `every ${anchorEverySec} s when the consortium changes` : 'only on request'}, after a diploma/KTM is issued, or pnpm demo:anchor${dataDir === DEFAULT_DATA_DIR ? '' : ` -- --data-dir ${shown(dataDir)}`})
  bank-gateway          ${url.gateway}
  mock Dukcapil         ${url.dukcapil}   (match / no match only; the relayer's client key is new every run)
  identity-relayer      ${url.identity}   (relayer key #5, pays gas only; signatures come from the student's wallet)
  governance            ${url.governance}   (superadmin key #10; public reasons at /public/registry)
  ai-assistant          ${ai.url}   (no key; AI: ${aiLine}; "Explain this result" in the verifier)
  verify-api            ${verifyApi.url}   (employer verification API; spec at /openapi.yaml)
${FUNDERS.map(f => `${`  fund ${f.code}`.padEnd(24)}${url.funds[f.code]}   (${f.name}, its own FUNDER key)`).join('\n')}
  consortium RPC        ${consortium.rpcUrl}${besu ? '   (Besu QBFT, 4 validators; keeps running after Ctrl-C, pnpm besu:down stops it)' : ''}
  public RPC            ${pub.rpcUrl}${remote ? `   (${publicName}; AnchorRegistry ${remote.network.explorer ? `${remote.network.explorer}/address/${remote.network.deployment.anchorRegistry}` : remote.network.deployment.anchorRegistry})` : ''}

Log: ${shown(paths.logs)}`)
}

main().catch(async e => {
  if (stopping) return
  console.error(`\nFailed: ${(e as Error).message}`)
  await shutdown(1)
})
