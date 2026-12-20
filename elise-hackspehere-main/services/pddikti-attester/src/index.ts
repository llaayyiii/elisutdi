// PDDikti attester: holds only the AUTHORITY key. Reads campus data ONLY through Neo Feeder (PDDIKTI account),
// rebuilds the root with @elise/hashing, seals it (attestRoot), then reveals. Never accepts a root from a campus.
// Every route but /health needs a short-lived service token of role pemerintah from the portal.

import { academicAnchorAbi, type ConsortiumDeployment, chainFor, programIdOf, revertName, rpcTransport, STATUS, send } from '@elise/chain'
import { readConsortium } from '@elise/chain/node'
import { buildTree, type GradeRecord, sealOf } from '@elise/hashing'
import { ATTESTER_AUDIENCE, assertSecret, authenticate, forbidden, ServiceAuthError, secretFromEnv } from '@elise/service-auth'
import { serve } from '@hono/node-server'
import { Hono } from 'hono'
import type { ContentfulStatusCode } from 'hono/utils/http-status'
import { createPublicClient, type Hex, keccak256, type PublicClient, toHex } from 'viem'
import { privateKeyToAccount } from 'viem/accounts'
import { type FeederSubmission, latestPerSemester, nextStep, reasonFor } from './plan.ts'
import { openStore, randomHex32 } from './store.ts'

export { latestPerSemester, nextStep, reasonFor } from './plan.ts'

export type Config = {
  authorityKey: Hex
  feederUrl: string
  /** defaults to "PDDIKTI" */
  feederUsername?: string
  feederPassword: string
  rpcUrl: string
  chainId: number
  deployment: string | ConsortiumDeployment
  dataDir: string
  /** receipt/block polling of the RPC client (viem default 4000 ms; a local anvil can use ~100) */
  rpcPollMs?: number
  /** secret shared with the portal for service tokens (SERVICE_AUTH_SECRET, at least 32 characters; required) */
  auth: { secret: string }
}

type FeederResponse<T> = { error_code: number; error_desc: string; data: T }

function feederClient(url: string, username: string, password: string) {
  async function call<T>(body: Record<string, unknown>): Promise<T> {
    const res = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
    const json = (await res.json()) as FeederResponse<T>
    if (json.error_code !== 0) throw new Error(`Neo Feeder: ${json.error_desc}`)
    return json.data
  }
  const token = async () => (await call<{ token: string }>({ act: 'GetToken', username, password })).token
  return {
    list: async () => call<FeederSubmission[]>({ act: 'GetListKirimanNilai', token: await token() }),
    detail: async (id: number) =>
      call<{ id: number; program: string; semester: number; records: GradeRecord[] }>({
        act: 'GetDetailNilaiPerkuliahanKelas',
        token: await token(),
        filter: { id },
      }),
  }
}

export type QueueItem = {
  feederId: number
  program: string
  semester: number
  action: 'waiting' | 'done' | 'attested' | 'revealed' | 'skipped' | 'error'
  root?: Hex
  status?: string
  note?: string
}

/** A program/semester in the Feeder queue (its latest submission) and what the next pass would do with it. */
export type QueueEntry = {
  feederId: number
  program: string
  semester: number
  count: number
  submittedAt: string
  registered: boolean
  step: ReturnType<typeof nextStep> | null
  status: string | null
}

export function createAttester(config: Config) {
  const dep = typeof config.deployment === 'string' ? readConsortium(config.deployment) : config.deployment
  if (dep.chainId !== config.chainId) throw new Error(`deployment untuk chain ${dep.chainId}, bukan ${config.chainId}`)
  const account = privateKeyToAccount(config.authorityKey)
  // same as @elise/chain connect(), plus a configurable polling interval
  const chain = chainFor(config.chainId, config.rpcUrl)
  const conn = {
    chain,
    client: createPublicClient({
      chain,
      transport: rpcTransport(config.rpcUrl),
      pollingInterval: config.rpcPollMs ?? 4000,
    }) as PublicClient,
  }
  const store = openStore(config.dataDir)
  const feeder = feederClient(config.feederUrl, config.feederUsername ?? 'PDDIKTI', config.feederPassword)
  const anchor = { address: dep.anchor, abi: academicAnchorAbi } as const
  let running: Promise<QueueItem[]> | undefined

  async function statusOf(programId: Hex, semester: number) {
    const [s] = await conn.client.readContract({ ...anchor, functionName: 'status', args: [programId, semester] })
    return STATUS[s] ?? 'MENUNGGU'
  }

  async function reveal(id: number, programId: Hex, semester: number, root: Hex, count: number, salt: Hex) {
    const { hash } = await send(conn, account, { ...anchor, functionName: 'reveal', args: [programId, semester, root, count, salt] })
    store.setState(id, 'revealed', { reveal_tx: hash })
  }

  async function handle(s: FeederSubmission): Promise<QueueItem> {
    const item = { feederId: s.id, program: s.program, semester: s.semester }
    if (!dep.programCodes.includes(s.program)) return { ...item, action: 'skipped', note: 'prodi tidak terdaftar di deployment' }
    const programId = programIdOf(s.program)
    const r = await conn.client.readContract({ ...anchor, functionName: 'round', args: [programId, s.semester] })
    const pending = store.pending(s.program, s.semester)
    const step = nextStep(r, pending)
    if (step === 'wait-campus') return { ...item, action: 'waiting', note: 'kampus belum commitRoot' }
    if (step === 'done') return { ...item, action: 'done', status: await statusOf(programId, s.semester) }
    if (step === 'locked')
      return { ...item, action: 'waiting', note: 'kampus sudah membuka root; segel PDDikti tidak bisa diganti, tunggu ronde baru' }
    if (step === 'reveal' && pending) {
      await reveal(pending.id, programId, s.semester, pending.root, pending.count, pending.salt)
      return { ...item, feederId: pending.feeder_id, action: 'revealed', root: pending.root, status: await statusOf(programId, s.semester) }
    }

    // attest: rebuild the root from what Feeder holds, nothing else
    if (pending) store.setState(pending.id, 'superseded')
    const { records } = await feeder.detail(s.id)
    const { root, count } = buildTree(records)
    const salt = randomHex32()
    const seal = sealOf(root, count, salt, account.address, programId, s.semester)
    const reason = reasonFor(s.id)
    const id = store.add({
      feeder_id: s.id,
      program: s.program,
      semester: s.semester,
      issuer_seal: r.issuerSeal,
      root,
      count,
      salt,
      seal,
      reason,
    })
    try {
      const { hash } = await send(conn, account, {
        ...anchor,
        functionName: 'attestRoot',
        args: [programId, s.semester, seal, keccak256(toHex(reason))],
      })
      store.setState(id, 'sealed', { attest_tx: hash })
    } catch (e) {
      store.setState(id, 'failed', { error: revertName(e) ?? (e as Error).message })
      throw e
    }
    await reveal(id, programId, s.semester, root, count, salt) // both seals are in: the campus round was open
    return { ...item, action: 'attested', root, status: await statusOf(programId, s.semester) }
  }

  /** Read-only view of the queue: latest submission per program/semester with its on-chain round. Newest first. */
  async function queue(): Promise<QueueEntry[]> {
    const { latest } = latestPerSemester(await feeder.list())
    const out = await Promise.all(
      latest.map(async (s): Promise<QueueEntry> => {
        const base = { feederId: s.id, program: s.program, semester: s.semester, count: s.count, submittedAt: s.submitted_at }
        if (!dep.programCodes.includes(s.program)) return { ...base, registered: false, step: null, status: null }
        const programId = programIdOf(s.program)
        const [r, status] = await Promise.all([
          conn.client.readContract({ ...anchor, functionName: 'round', args: [programId, s.semester] }),
          statusOf(programId, s.semester),
        ])
        return { ...base, registered: true, step: nextStep(r, store.pending(s.program, s.semester)), status }
      }),
    )
    return out.sort((a, b) => b.feederId - a.feederId)
  }

  /** One pass over Feeder: attest+reveal the latest submission of every program/semester with an open round. */
  function processQueue(): Promise<QueueItem[]> {
    // one pass at a time; a concurrent caller gets the running pass
    running ??= (async () => {
      try {
        const { latest } = latestPerSemester(await feeder.list())
        const out: QueueItem[] = []
        for (const s of latest) {
          try {
            out.push(await handle(s))
          } catch (e) {
            out.push({
              feederId: s.id,
              program: s.program,
              semester: s.semester,
              action: 'error',
              note: revertName(e) ?? (e as Error).message,
            })
          }
        }
        return out
      } finally {
        running = undefined
      }
    })()
    return running
  }

  return {
    address: account.address,
    processQueue,
    queue,
    attestations: () => store.list().map(({ salt: _s, ...rest }) => rest),
    close: () => store.close(),
  }
}

export type Attester = ReturnType<typeof createAttester>

export function createApp(config: Config) {
  const auth = config.auth
  assertSecret(auth?.secret) // before any store opens
  const attester = createAttester(config)
  const app = new Hono()
  app.onError((e, c) => {
    if (e instanceof ServiceAuthError) return c.json({ error: e.message }, e.status)
    return c.json({ error: e.message, revert: revertName(e) ?? null }, ((e as { status?: number }).status ?? 500) as ContentfulStatusCode)
  })
  // pemerintah only, on every route but /health
  app.use('*', async (c, next) => {
    if (c.req.method === 'GET' && c.req.path === '/health') return next()
    const claims = authenticate(c.req.header('authorization'), { secret: auth.secret, audience: ATTESTER_AUDIENCE })
    if (claims.role !== 'pemerintah') throw forbidden('Hanya Pemerintah (PDDikti) yang boleh mengakses antrean pemeriksaan')
    return next()
  })
  app.get('/health', c => c.json({ ok: true, address: attester.address }))
  app.post('/process', async c => c.json(await attester.processQueue()))
  app.get('/queue', async c => c.json(await attester.queue()))
  app.get('/attestations', c => c.json(attester.attestations()))

  let timer: ReturnType<typeof setInterval> | undefined
  /** Runs processQueue every `ms` (0 = off). */
  const poll = (ms: number) => {
    if (timer) clearInterval(timer)
    timer = ms > 0 ? setInterval(() => attester.processQueue().catch(e => console.error('processQueue:', e.message)), ms) : undefined
  }
  return {
    app,
    attester,
    poll,
    close: () => {
      poll(0)
      return attester.close()
    },
  }
}

const need = (env: NodeJS.ProcessEnv, k: string) => {
  const v = env[k]?.trim()
  if (!v) throw new Error(`${k} belum di-set`)
  return v
}

export function configFromEnv(env = process.env): Config & { port: number; host: string; pollMs: number } {
  return {
    auth: { secret: secretFromEnv(env, 'pddikti-attester') },
    authorityKey: need(env, 'AUTHORITY_KEY') as Hex,
    feederUrl: need(env, 'FEEDER_URL'),
    feederUsername: env.FEEDER_USERNAME?.trim() || undefined,
    feederPassword: need(env, 'FEEDER_PASSWORD'),
    rpcUrl: need(env, 'RPC_URL'),
    chainId: Number(need(env, 'CHAIN_ID')),
    deployment: need(env, 'DEPLOYMENT'),
    dataDir: env.DATA_DIR ?? '.data',
    rpcPollMs: env.RPC_POLL_MS ? Number(env.RPC_POLL_MS) : undefined,
    port: Number(env.PORT ?? 4120),
    host: env.HOST ?? '127.0.0.1',
    pollMs: Number(env.POLL_MS ?? 5000),
  }
}

export function start(env = process.env) {
  const config = configFromEnv(env)
  const { app, poll } = createApp(config)
  poll(config.pollMs)
  return serve({ fetch: app.fetch, port: config.port, hostname: config.host }, i =>
    console.log(`pddikti-attester di http://${i.address}:${i.port}`),
  )
}
