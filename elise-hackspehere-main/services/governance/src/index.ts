// Governance service (run by Kemdikti): holds only the superadmin key, the single government member of the
// GovernanceCouncil and the guardian of AcademicAnchor. It puts proposals to the council from fixed templates only
// (register a new program, rotate or suspend a campus key, grant or revoke BANK / FUNDER, KTM validity, unpause / extend
// a pause), each with a
// written reason whose keccak256 is the proposal's on-chain descriptionHash; approves, holds, executes once the timelock
// is over, cancels; and pauses the anchor at once in an emergency, the reason hash appended to that transaction.
// Every decision is public before it takes effect: the reasons are published at GET /public/registry and anyone can
// hash them again against the chain.
import {
  academicAnchorAbi,
  attachReasons,
  type ConsortiumDeployment,
  callHash,
  chainFor,
  encodeTemplate,
  type GovernanceReport,
  type GovernanceSnapshot,
  type GovernedDeployment,
  governanceCouncilAbi,
  isOpenProposal,
  isTemplate,
  MAX_EXPLANATION_LENGTH,
  MIN_EXPLANATION_LENGTH,
  normalizeReason,
  type PublicRegistry,
  paymentLedgerAbi,
  ROLES,
  readGovernance,
  reasonHash,
  revertName,
  rpcTransport,
  send,
  TEMPLATES,
  TemplateError,
  type TemplateId,
  templateArgs,
} from '@elise/chain'
import { readConsortium } from '@elise/chain/node'
import {
  assertSecret,
  authenticate,
  forbidden,
  GOVERNANCE_AUDIENCE,
  hasPermission,
  ServiceAuthError,
  type ServiceClaims,
  secretFromEnv,
} from '@elise/service-auth'
import { serve } from '@hono/node-server'
import { type Context, Hono } from 'hono'
import type { ContentfulStatusCode } from 'hono/utils/http-status'
import { createPublicClient, decodeEventLog, getAddress, type Hex, isAddress, type PublicClient, zeroAddress } from 'viem'
import { privateKeyToAccount } from 'viem/accounts'
import { openStore } from './store.ts'

export { openStore } from './store.ts'

export type Config = {
  /** the superadmin key: the council's government member and the anchor's guardian */
  superadminKey: Hex
  rpcUrl: string
  chainId: number
  deployment: string | ConsortiumDeployment
  dataDir: string
  rpcPollMs?: number
  /** names for institutional addresses, published with the reasons (e.g. {"0x…": "Bank mitra (simulasi)"}) */
  labels?: Record<string, string>
  /** secret shared with the portal for service tokens (SERVICE_AUTH_SECRET, at least 32 characters; required) */
  auth: { secret: string }
}

/** The council, the anchor and the role reads the service needs. `chainGovernance` is the real one; tests pass a fake. */
export type GovernanceChain = {
  address: Hex
  deployment: GovernedDeployment
  chainTime(): Promise<number>
  delay(): Promise<number>
  issuerOf(programId: Hex): Promise<Hex>
  hasRole(contract: Hex, role: Hex, account: Hex): Promise<boolean>
  propose(target: Hex, data: Hex, descriptionHash: Hex): Promise<{ id: number; tx: Hex }>
  approve(id: number): Promise<Hex>
  revokeApproval(id: number): Promise<Hex>
  execute(id: number): Promise<Hex>
  cancel(id: number): Promise<Hex>
  /** guardian pause, with the reason hash appended to the call */
  pause(reasonHash: Hex): Promise<{ tx: Hex; until: number }>
  snapshot(): Promise<GovernanceSnapshot>
}

export type Deps = { chain?: GovernanceChain }

export class GovernanceError extends Error {
  readonly status: ContentfulStatusCode
  constructor(status: ContentfulStatusCode, message: string) {
    super(message)
    this.status = status
  }
}
const fail = (status: ContentfulStatusCode, message: string) => new GovernanceError(status, message)

/** Contract reverts in words, with the HTTP status they answer with. */
const REVERTS: Record<string, [ContentfulStatusCode, string]> = {
  AlreadyApproved: [409, 'Usulan ini sudah disetujui superadmin'],
  NotApproved: [409, 'Usulan ini belum disetujui, jadi tidak ada persetujuan yang bisa ditarik'],
  NotReady: [409, 'Belum bisa dijalankan: masa tunggu belum selesai atau persetujuan belum cukup'],
  NotActive: [409, 'Usulan sudah dijalankan atau dibatalkan'],
  UnknownProposal: [404, 'Usulan tidak ada di chain'],
  NotMember: [403, 'Kunci layanan ini bukan anggota dewan'],
  NotProposer: [403, 'Hanya pengusul yang boleh membatalkan'],
  GuardianCoolingDown: [409, 'Jeda darurat dari kunci ini sudah dipakai; jeda berikutnya baru bisa setelah masa tunggunya'],
  AccessControlUnauthorizedAccount: [403, 'Kunci layanan ini tidak punya peran itu di kontrak'],
  ProgramExists: [409, 'Prodi itu sudah terdaftar'],
  UnknownProgram: [409, 'Prodi itu belum terdaftar di chain (usulan pendaftarannya belum dijalankan)'],
  CallFailed: [502, 'Panggilan ke kontrak tujuan gagal saat dijalankan; usulan tetap siap dijalankan'],
}
function chainFailure(e: unknown): GovernanceError {
  if (e instanceof GovernanceError) return e
  const name = revertName(e)
  const known = name ? REVERTS[name] : undefined
  if (known) return fail(known[0], known[1])
  const detail = name ?? (e as { shortMessage?: string }).shortMessage?.split('\n')[0]
  return fail(502, `Transaksi tidak tercatat di chain${detail ? ` (${detail})` : ''}`)
}

/** The real chain: viem reads, `send` (simulate first, one queue per key) for writes. */
export function chainGovernance(opts: {
  rpcUrl: string
  chainId: number
  deployment: ConsortiumDeployment
  key: Hex
  rpcPollMs?: number
}): GovernanceChain {
  const account = privateKeyToAccount(opts.key)
  const chain = chainFor(opts.chainId, opts.rpcUrl)
  const client = createPublicClient({
    chain,
    transport: rpcTransport(opts.rpcUrl),
    pollingInterval: opts.rpcPollMs ?? 1000,
  }) as PublicClient
  const conn = { chain, client }
  const dep = opts.deployment
  const council = { address: dep.council, abi: governanceCouncilAbi } as const
  const anchor = { address: dep.anchor, abi: academicAnchorAbi } as const
  const write = async (functionName: 'approve' | 'revokeApproval' | 'execute' | 'cancel', id: number) =>
    (await send(conn, account, { ...council, functionName, args: [BigInt(id)] })).hash
  return {
    address: account.address,
    deployment: dep,
    chainTime: async () => Number((await client.getBlock({ blockTag: 'latest' })).timestamp),
    delay: async () => Number(await client.readContract({ ...council, functionName: 'delay' })),
    issuerOf: programId => client.readContract({ ...anchor, functionName: 'programIssuer', args: [programId] }),
    // every governed contract uses OpenZeppelin AccessControl, so one ABI reads them all
    hasRole: (contract, role, who) =>
      client.readContract({ address: contract, abi: paymentLedgerAbi, functionName: 'hasRole', args: [role, who] }),
    async propose(target, data, descriptionHash) {
      const { hash, receipt } = await send(conn, account, { ...council, functionName: 'propose', args: [target, data, descriptionHash] })
      for (const log of receipt.logs) {
        if (log.address.toLowerCase() !== dep.council.toLowerCase()) continue
        try {
          const ev = decodeEventLog({ abi: governanceCouncilAbi, data: log.data, topics: log.topics })
          if (ev.eventName === 'Proposed') return { id: Number(ev.args.id), tx: hash }
        } catch {}
      }
      throw new Error(`propose ${hash}: tanpa event Proposed`)
    },
    approve: id => write('approve', id),
    revokeApproval: id => write('revokeApproval', id),
    execute: id => write('execute', id),
    cancel: id => write('cancel', id),
    async pause(reason) {
      const { hash } = await send(conn, account, { ...anchor, functionName: 'pause', args: [], dataSuffix: reason })
      return { tx: hash, until: Number(await client.readContract({ ...anchor, functionName: 'pausedUntil' })) }
    },
    snapshot: () => readGovernance(client, dep),
  }
}

/** One write at a time from this service, so a check (e.g. "no open proposal like this") and its write don't interleave. */
function serial() {
  let tail: Promise<unknown> = Promise.resolve()
  return <T>(job: () => Promise<T>): Promise<T> => {
    const run = tail.then(job, job)
    tail = run.catch(() => undefined)
    return run
  }
}

const sameAddress = (a: string, b: string) => a.toLowerCase() === b.toLowerCase()

export function createGovernance(config: Config, deps: Deps = {}) {
  let chain = deps.chain
  if (!chain) {
    const dep = typeof config.deployment === 'string' ? readConsortium(config.deployment) : config.deployment
    if (dep.chainId !== config.chainId) throw new Error(`deployment untuk chain ${dep.chainId}, bukan ${config.chainId}`)
    chain = chainGovernance({
      rpcUrl: config.rpcUrl,
      chainId: config.chainId,
      deployment: dep,
      key: config.superadminKey,
      rpcPollMs: config.rpcPollMs,
    })
  }
  const c = chain
  const dep = c.deployment
  const store = openStore(config.dataDir)
  const exclusive = serial()
  const labels: Record<string, string> = {}
  for (const [k, v] of Object.entries(config.labels ?? {}))
    if (isAddress(k, { strict: false }) && typeof v === 'string' && v.trim()) labels[getAddress(k)] = v.trim().slice(0, 80)

  /** Template + inputs + reason → a council proposal. Anything else is refused before the chain. */
  async function propose(login: string, input: Record<string, unknown>) {
    const template = input.template
    if (!isTemplate(template)) throw fail(400, `Usulan hanya dari templat: ${Object.keys(TEMPLATES).join(', ')}`)
    let reason: string
    let args: ReturnType<typeof templateArgs>
    try {
      reason = normalizeReason(input.reason)
      // programs registered through the council after deploy are known by the codes this service published
      const programCodes = template === 'registerProgram' ? dep.programCodes : [...dep.programCodes, ...store.programs().map(p => p.code)]
      args = templateArgs({ programCodes }, template, {
        program: input.program,
        newProgram: input.newProgram,
        account: input.account,
        days: input.days,
      })
    } catch (e) {
      if (e instanceof TemplateError) throw fail(400, e.message)
      throw e
    }
    return exclusive(async () => {
      await checkEffect(template, args)
      const [now, delay] = await Promise.all([c.chainTime(), c.delay()])
      const call = encodeTemplate(dep, template, args, { now, delay })
      const open = (await c.snapshot()).proposals.find(
        p =>
          isOpenProposal(p.state) &&
          sameAddress(p.target, call.target) &&
          (p.data.toLowerCase() === call.data.toLowerCase() ||
            // one open registration per program code, whatever key it names
            (template === 'registerProgram' &&
              p.decoded.template === 'registerProgram' &&
              sameAddress(p.decoded.programId ?? '', args.programId ?? ''))),
      )
      if (open) throw fail(409, `Usulan yang sama masih terbuka (#${open.id})`)
      const hash = reasonHash(reason)
      store.addReason({ hash, reason, template })
      // the chain only gets keccak256(code); the code itself is published so anyone can name the program (and check it)
      if (template === 'registerProgram') store.addProgram({ code: args.program as string, programId: args.programId as Hex })
      try {
        const { id, tx } = await c.propose(call.target, call.data, hash)
        store.log({ kind: 'propose', proposal: id, login, tx })
        return { id, tx, template, descriptionHash: hash, target: call.target, data: call.data }
      } catch (e) {
        const err = chainFailure(e)
        store.log({ kind: 'propose', login, error: err.message })
        throw err
      }
    })
  }

  /** Refuses proposals that would change nothing (the key is already there, the role already held or not held). */
  async function checkEffect(template: TemplateId, a: ReturnType<typeof templateArgs>) {
    if (template === 'registerProgram' && !sameAddress(await c.issuerOf(a.programId as Hex), zeroAddress))
      throw fail(409, `Prodi ${a.program} sudah terdaftar`)
    if (template === 'rotateIssuer' || template === 'suspendIssuer') {
      const current = await c.issuerOf(a.programId as Hex)
      if (template === 'suspendIssuer' && sameAddress(current, zeroAddress)) throw fail(409, `Kunci ${a.program} sudah dibekukan`)
      if (template === 'rotateIssuer' && sameAddress(current, a.account as Hex)) throw fail(409, `Alamat itu sudah kunci ${a.program}`)
    }
    const roleCheck: Partial<Record<TemplateId, [Hex, Hex, boolean]>> = {
      grantBank: [dep.payments, ROLES.BANK, false],
      revokeBank: [dep.payments, ROLES.BANK, true],
      grantFunder: [dep.fund, ROLES.FUNDER, false],
      revokeFunder: [dep.fund, ROLES.FUNDER, true],
    }
    const rc = roleCheck[template]
    if (rc) {
      const has = await c.hasRole(rc[0], rc[1], a.account as Hex)
      if (has !== rc[2]) throw fail(409, rc[2] ? 'Alamat itu tidak memegang peran ini' : 'Alamat itu sudah memegang peran ini')
    }
  }

  const step = (kind: 'approve' | 'revokeApproval' | 'execute' | 'cancel') => async (login: string, rawId: string) => {
    const id = Number(rawId)
    if (!Number.isSafeInteger(id) || id < 0) throw fail(400, 'Nomor usulan tidak sah')
    return exclusive(async () => {
      try {
        const tx = await c[kind](id)
        store.log({ kind, proposal: id, login, tx })
        const p = (await c.snapshot()).proposals.find(x => x.id === id)
        return { id, action: kind, tx, state: p?.state ?? null, eta: p?.eta ?? null }
      } catch (e) {
        const err = chainFailure(e)
        store.log({ kind, proposal: id, login, error: err.message })
        throw err
      }
    })
  }

  /** Guardian emergency stop: immediate, ends by itself after the pause window or earlier through the council. */
  async function pause(login: string, input: Record<string, unknown>) {
    let reason: string
    try {
      reason = normalizeReason(input.reason)
    } catch (e) {
      throw fail(400, (e as Error).message)
    }
    const hash = reasonHash(reason)
    return exclusive(async () => {
      try {
        const r = await c.pause(hash)
        store.addPauseReason({ tx: r.tx, hash, reason })
        store.log({ kind: 'pause', login, tx: r.tx })
        return { tx: r.tx, until: r.until, reasonHash: hash }
      } catch (e) {
        const err = chainFailure(e)
        store.log({ kind: 'pause', login, error: err.message })
        throw err
      }
    })
  }

  /**
   * The plain-language explanation of a proposal (written by services/ai-assistant from the decoded call, or its
   * template), stored once. It must name the proposal's on-chain call: `callHash` = keccak256(target ‖ data).
   */
  async function explain(login: string, rawId: string, input: Record<string, unknown>) {
    const id = Number(rawId)
    if (!Number.isSafeInteger(id) || id < 0) throw fail(400, 'Nomor usulan tidak sah')
    const text = typeof input.text === 'string' ? input.text.replace(/\r\n?/g, '\n').trim() : ''
    if (text.length < MIN_EXPLANATION_LENGTH || text.length > MAX_EXPLANATION_LENGTH)
      throw fail(400, `Penjelasan harus ${MIN_EXPLANATION_LENGTH}–${MAX_EXPLANATION_LENGTH} karakter`)
    const origin = input.origin
    if (origin !== 'ai' && origin !== 'templat') throw fail(400, 'Asal penjelasan harus ai atau templat')
    const given = typeof input.callHash === 'string' ? input.callHash.toLowerCase() : ''
    if (!/^0x[0-9a-f]{64}$/.test(given)) throw fail(400, 'callHash harus 32 byte hex')
    return exclusive(async () => {
      const p = (await c.snapshot()).proposals.find(x => x.id === id)
      if (!p) throw fail(404, 'Usulan tidak ada di chain')
      const expected = callHash(p.target, p.data)
      if (expected.toLowerCase() !== given) throw fail(409, 'Penjelasan ini tidak dibuat untuk panggilan usulan tersebut')
      if (!store.addExplanation({ proposal: id, callHash: expected, text, origin }))
        throw fail(409, 'Usulan ini sudah punya penjelasan; penjelasan hanya disimpan sekali')
      store.log({ kind: 'explain', proposal: id, login })
      return { proposal: id, callHash: expected, origin }
    })
  }

  /** What anyone may read: reason texts (hashed on-chain), explanations and institution names. No logins, nothing personal. */
  const publicRegistry = (): PublicRegistry => ({
    reasons: store.reasons().map(r => ({ hash: r.hash, reason: r.reason, template: r.template, createdAt: r.created_at })),
    pauses: store.pauseReasons().map(p => ({ tx: p.tx, hash: p.hash, reason: p.reason, createdAt: p.created_at })),
    labels: { ...labels, [c.address]: labels[c.address] ?? 'Superadmin Kemdikti' },
    programs: store.programs().map(p => ({ code: p.code, programId: p.program_id })),
    explanations: store
      .explanations()
      .map(e => ({ proposal: e.proposal, callHash: e.call_hash, text: e.text, origin: e.origin, createdAt: e.created_at })),
  })

  return {
    address: c.address,
    propose,
    approve: step('approve'),
    revokeApproval: step('revokeApproval'),
    execute: step('execute'),
    cancel: step('cancel'),
    pause,
    explain,
    publicRegistry,
    report: async (): Promise<GovernanceReport> => attachReasons(await c.snapshot(), publicRegistry()),
    actions: () => store.actions(),
    storePath: store.path,
    close: () => store.close(),
  }
}

export type Governance = ReturnType<typeof createGovernance>

export function createApp(config: Config, deps: Deps = {}) {
  assertSecret(config.auth?.secret) // before any store opens
  const { secret } = config.auth
  const gov = createGovernance(config, deps)
  const app = new Hono()
  const body = async (c: Context) => ((await c.req.json().catch(() => null)) ?? {}) as Record<string, unknown>
  const claimsOf = (c: Context) => authenticate(c.req.header('authorization'), { secret, audience: GOVERNANCE_AUDIENCE })
  const government = (c: Context): ServiceClaims => {
    const k = claimsOf(c)
    if (k.role !== 'pemerintah') throw forbidden('Hanya Pemerintah')
    return k
  }
  const superadmin = (c: Context) => {
    const k = claimsOf(c)
    if (!hasPermission(k, 'superadmin')) throw forbidden('Hanya superadmin Kemdikti yang boleh mengusulkan, menyetujui, atau menjalankan')
    return k.sub
  }
  app.onError((e, c) => {
    if (e instanceof ServiceAuthError) return c.json({ error: e.message }, e.status)
    if (e instanceof GovernanceError) return c.json({ error: e.message }, e.status)
    console.error(`${c.req.method} ${c.req.path} failed:`, e)
    return c.json({ error: 'galat internal', revert: revertName(e) ?? null }, 500)
  })
  app.get('/health', c => c.json({ ok: true, address: gov.address }))
  // public by design: the texts behind the hashes on-chain, so anyone can check them; no token
  app.get('/public/registry', c => c.json(gov.publicRegistry()))
  app.get('/state', async c => {
    government(c)
    return c.json(await gov.report())
  })
  app.post('/proposals', async c => {
    const login = superadmin(c)
    return c.json(await gov.propose(login, await body(c)), 201)
  })
  app.post('/proposals/:id/approve', async c => c.json(await gov.approve(superadmin(c), c.req.param('id'))))
  app.post('/proposals/:id/revoke-approval', async c => c.json(await gov.revokeApproval(superadmin(c), c.req.param('id'))))
  app.post('/proposals/:id/execute', async c => c.json(await gov.execute(superadmin(c), c.req.param('id'))))
  app.post('/proposals/:id/cancel', async c => c.json(await gov.cancel(superadmin(c), c.req.param('id'))))
  app.post('/proposals/:id/explanation', async c => {
    const login = superadmin(c)
    return c.json(await gov.explain(login, c.req.param('id'), await body(c)), 201)
  })
  app.post('/pause', async c => {
    const login = superadmin(c)
    return c.json(await gov.pause(login, await body(c)), 201)
  })
  return { app, governance: gov, close: () => gov.close() }
}

const need = (env: NodeJS.ProcessEnv, k: string) => {
  const v = env[k]?.trim()
  if (!v) throw new Error(`${k} belum di-set`)
  return v
}

export function configFromEnv(env = process.env): Config & { port: number; host: string } {
  let labels: Record<string, string> | undefined
  if (env.ADDRESS_BOOK?.trim()) {
    try {
      labels = JSON.parse(env.ADDRESS_BOOK)
    } catch {
      throw new Error('ADDRESS_BOOK harus JSON {"0x…": "nama lembaga"}')
    }
  }
  return {
    superadminKey: need(env, 'SUPERADMIN_KEY') as Hex,
    rpcUrl: need(env, 'RPC_URL'),
    chainId: Number(need(env, 'CHAIN_ID')),
    deployment: need(env, 'DEPLOYMENT'),
    dataDir: env.DATA_DIR ?? '.data',
    rpcPollMs: env.RPC_POLL_MS ? Number(env.RPC_POLL_MS) : undefined,
    labels,
    auth: { secret: secretFromEnv(env, 'governance') },
    port: Number(env.PORT ?? 4723),
    host: env.HOST ?? '127.0.0.1',
  }
}

export function start(env = process.env) {
  const config = configFromEnv(env)
  const { app } = createApp(config)
  return serve({ fetch: app.fetch, port: config.port, hostname: config.host }, i =>
    console.log(`governance di http://${i.address}:${i.port}`),
  )
}
