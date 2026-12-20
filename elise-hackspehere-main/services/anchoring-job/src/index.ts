// Anchoring job: copies the consortium's latest block hash into AnchorRegistry on a public chain, so anyone can
// later prove consortium state against a hash the consortium operators can no longer rewrite. Holds only the
// ANCHORER key of the public chain and never writes to the consortium. Every route but GET /health needs a short-lived
// service token (audience `anchoring-job`, role pemerintah), except POST /anchor/request, which a campus may also call
// with a token signed by its own request secret.
//
// On a real L2 (Base Sepolia) every anchor costs gas, so the job anchors every few minutes rather than every few
// seconds, skips rounds in which the consortium only produced empty blocks, and lets campuses ask for an anchor right
// after issuing a diploma or KTM (requests are coalesced and spaced apart).

import { anchorRegistryAbi, chainFor, findAnchorTx, type PublicDeployment, revertName, rpcTransport, send } from '@elise/chain'
import { readPublic } from '@elise/chain/node'
import {
  ANCHORING_AUDIENCE,
  assertSecret,
  authenticate,
  bearerToken,
  forbidden,
  ServiceAuthError,
  secretFromEnv,
  verifyServiceToken,
} from '@elise/service-auth'
import { serve } from '@hono/node-server'
import { Hono } from 'hono'
import type { ContentfulStatusCode } from 'hono/utils/http-status'
import { createPublicClient, type Hex, http, type PublicClient, WaitForTransactionReceiptTimeoutError } from 'viem'
import { privateKeyToAccount } from 'viem/accounts'

export type Config = {
  anchorKey: Hex
  consortiumRpcUrl: string
  publicRpcUrl: string
  publicChainId: number
  /** path to a public deployment JSON (DeployPublic's public-<chainId>.json or docs/deployments/<network>.json), or its parsed content */
  deployment: string | PublicDeployment
  /** receipt polling of the RPC clients (viem default 4000 ms; a local anvil can use ~100) */
  rpcPollMs?: number
  /** /status reports `late: true` when the newest anchor is older than this (default 3600 s) */
  maxAgeSec?: number
  /**
   * Skip a round when no consortium block after the last anchor carries a transaction (only empty heartbeat blocks).
   * Default false here; the service started from env turns it on (SKIP_IDLE, default 1).
   */
  skipIdle?: boolean
  /** how long to wait for an anchor's receipt before reporting it pending (default 120 s) */
  receiptTimeoutMs?: number
  /** name and explorer of the public network, for /status (e.g. Base Sepolia, https://sepolia.basescan.org) */
  network?: { name: string | null; explorer: string | null }
  /** secret for service tokens (SERVICE_AUTH_SECRET, at least 32 characters; required) */
  auth: {
    secret: string
    /** per campus program: the secret its campus-adapter signs anchor requests with (POST /anchor/request only) */
    requestSecrets?: Record<string, string>
  }
  /** pacing of POST /anchor/request (defaults from `timingFor`) */
  requests?: { delayMs: number; minGapMs: number }
}

export type AnchorResult =
  | { action: 'anchored'; blockNumber: number; blockHash: Hex; tx: Hex; publicBlock: number }
  | {
      action: 'skipped'
      /** not-newer: the consortium head is already anchored; idle: only empty blocks since; pending: an earlier anchor awaits its receipt */
      reason: 'not-newer' | 'idle' | 'pending'
      blockNumber: number
      latestAnchored: number
      pendingTx?: Hex
    }

export type LastAnchor = { tx: Hex; blockNumber: number; publicBlock: number; at: number }

/** Blocks checked for transactions per idle check; beyond this lag the job simply anchors. */
export const MAX_IDLE_SCAN = 5000

const LOOPBACK = new Set(['127.0.0.1', 'localhost', '[::1]', '::1'])
export const isLocalRpc = (url: string) => {
  try {
    return LOOPBACK.has(new URL(url).hostname)
  } catch {
    return false
  }
}

/**
 * Defaults for a public chain at `publicRpcUrl`: a local anvil is free and fast (anchor every 30 s, requests right
 * away), a real L2 costs gas per anchor (every 300 s, requests coalesced for 15 s and at least 60 s apart). Env
 * overrides: INTERVAL_MS, REQUEST_DELAY_MS, REQUEST_MIN_GAP_MS.
 */
export function timingFor(publicRpcUrl: string, env: Record<string, string | undefined> = {}) {
  const local = isLocalRpc(publicRpcUrl)
  const num = (k: string, fallback: number) => {
    const v = env[k]?.trim()
    if (!v) return fallback
    const n = Number(v)
    if (!Number.isFinite(n) || n < 0) throw new Error(`${k} harus angka milidetik >= 0, bukan "${v}"`)
    return n
  }
  return {
    intervalMs: num('INTERVAL_MS', local ? 30_000 : 300_000),
    requestDelayMs: num('REQUEST_DELAY_MS', local ? 1_000 : 15_000),
    requestMinGapMs: num('REQUEST_MIN_GAP_MS', local ? 0 : 60_000),
  }
}

function serial() {
  let tail: Promise<unknown> = Promise.resolve()
  return <T>(job: () => Promise<T>): Promise<T> => {
    const run = tail.then(job, job)
    tail = run.catch(() => undefined)
    return run
  }
}

export function createAnchoringJob(config: Omit<Config, 'auth'>) {
  const dep = typeof config.deployment === 'string' ? readPublic(config.deployment) : config.deployment
  if (dep.chainId !== config.publicChainId) throw new Error(`deployment untuk chain ${dep.chainId}, bukan ${config.publicChainId}`)
  const account = privateKeyToAccount(config.anchorKey)
  const pollingInterval = config.rpcPollMs ?? 4000
  const chain = chainFor(config.publicChainId, config.publicRpcUrl)
  // a public RPC drops or rate-limits requests now and then: retry with backoff before giving up a round
  const pub = {
    chain,
    client: createPublicClient({
      chain,
      transport: http(config.publicRpcUrl, { retryCount: 5, retryDelay: 500, timeout: 20_000 }),
      pollingInterval,
    }) as PublicClient,
  }
  // the consortium may briefly report an empty latest block (Besu): rpcTransport retries that read
  const consortium = createPublicClient({ transport: rpcTransport(config.consortiumRpcUrl), pollingInterval })
  const registry = { address: dep.anchorRegistry, abi: anchorRegistryAbi } as const
  const receiptTimeoutMs = config.receiptTimeoutMs ?? 120_000
  const exclusive = serial()
  let last: LastAnchor | null = null
  let pending: { tx: Hex; blockNumber: number } | null = null
  /** consortium blocks (base, through] are known to carry no transaction; reset when `base` (the last anchor) moves */
  let idle = { base: -1n, through: -1n }

  /** Whether anything worth anchoring happened after the anchored block `latest` (up to `head`). */
  async function changedSince(latest: bigint, latestHash: Hex, head: bigint): Promise<boolean> {
    if (latest === 0n) return true
    // the anchored block must be this consortium's own (a registry shared with an earlier chain points elsewhere)
    const anchored = await consortium.getBlock({ blockNumber: latest }).catch(() => null)
    if (!anchored || anchored.hash !== latestHash) return true
    if (idle.base !== latest) idle = { base: latest, through: latest }
    if (head - idle.through > BigInt(MAX_IDLE_SCAN)) return true
    for (let from = idle.through + 1n; from <= head; from += 20n) {
      const numbers = Array.from({ length: Number(head - from + 1n < 20n ? head - from + 1n : 20n) }, (_, i) => from + BigInt(i))
      const blocks = await Promise.all(numbers.map(n => consortium.getBlock({ blockNumber: n })))
      if (blocks.some(b => b.transactions.length > 0)) return true
      idle.through = numbers.at(-1) as bigint
    }
    return false
  }

  /**
   * Anchor the consortium's latest block unless it is not newer than the last anchor, or (with `skipIdle`, unless
   * `force`) nothing but empty blocks came after it.
   */
  const anchorOnce = (opts: { force?: boolean } = {}) =>
    exclusive(async (): Promise<AnchorResult> => {
      if (pending) {
        const receipt = await pub.client.getTransactionReceipt({ hash: pending.tx }).catch(() => null)
        if (!receipt) {
          const [latest] = await pub.client.readContract({ ...registry, functionName: 'latest' })
          return {
            action: 'skipped',
            reason: 'pending',
            blockNumber: pending.blockNumber,
            latestAnchored: Number(latest),
            pendingTx: pending.tx,
          }
        }
        if (receipt.status === 'success')
          last = { tx: pending.tx, blockNumber: pending.blockNumber, publicBlock: Number(receipt.blockNumber), at: Date.now() }
        pending = null
      }
      const [block, [latest, latestHash]] = await Promise.all([
        consortium.getBlock({ blockTag: 'latest' }),
        pub.client.readContract({ ...registry, functionName: 'latest' }),
      ])
      const skipped = (reason: 'not-newer' | 'idle') =>
        ({ action: 'skipped', reason, blockNumber: Number(block.number), latestAnchored: Number(latest) }) as const
      if (block.number <= latest) return skipped('not-newer')
      if (config.skipIdle && !opts.force && !(await changedSince(latest, latestHash, block.number))) return skipped('idle')
      let sent: Hex | undefined
      try {
        const { hash, receipt } = await send(
          pub,
          account,
          { ...registry, functionName: 'anchor', args: [block.number, block.hash] },
          { receiptTimeoutMs, onSent: h => (sent = h) },
        )
        last = { tx: hash, blockNumber: Number(block.number), publicBlock: Number(receipt.blockNumber), at: Date.now() }
        return {
          action: 'anchored',
          blockNumber: Number(block.number),
          blockHash: block.hash,
          tx: hash,
          publicBlock: Number(receipt.blockNumber),
        }
      } catch (e) {
        if (sent && e instanceof WaitForTransactionReceiptTimeoutError) {
          pending = { tx: sent, blockNumber: Number(block.number) }
          throw Object.assign(
            new Error(
              `anchor ${sent} belum masuk blok setelah ${Math.round(receiptTimeoutMs / 1000)} dtk; diperiksa lagi di putaran berikutnya`,
            ),
            { status: 504 },
          )
        }
        throw e
      }
    })

  /** The newest anchor's public transaction: from this process, else looked up from the registry's event log. */
  async function lastAnchor(latestBlock: bigint, anchoredAt: number): Promise<LastAnchor | null> {
    if (last && BigInt(last.blockNumber) === latestBlock) return last
    if (latestBlock === 0n) return null
    const found = await findAnchorTx(pub.client, dep.anchorRegistry, latestBlock, anchoredAt)
    if (!found) return null
    last = { tx: found.txHash, blockNumber: Number(latestBlock), publicBlock: found.publicBlock, at: anchoredAt * 1000 }
    return last
  }

  /** How far the public anchor trails the consortium. */
  async function status() {
    const [head, [latestBlock, latestHash]] = await Promise.all([
      consortium.getBlockNumber(),
      pub.client.readContract({ ...registry, functionName: 'latest' }),
    ])
    const anchoredAt =
      latestBlock > 0n ? Number(await pub.client.readContract({ ...registry, functionName: 'anchoredAt', args: [latestBlock] })) : 0
    const ageSec = anchoredAt ? Math.max(0, Math.floor(Date.now() / 1000) - anchoredAt) : null
    const tx = await lastAnchor(latestBlock, anchoredAt)
    const explorer = config.network?.explorer ?? null
    return {
      anchorer: account.address,
      anchorRegistry: dep.anchorRegistry,
      network: { chainId: config.publicChainId, name: config.network?.name ?? null, explorer },
      consortiumHead: Number(head),
      latestAnchored: Number(latestBlock),
      latestHash,
      anchoredAt: anchoredAt || null,
      lastTx: tx?.tx ?? null,
      lastTxBlock: tx?.publicBlock ?? null,
      lastTxUrl: tx && explorer ? `${explorer}/tx/${tx.tx}` : null,
      pendingTx: pending?.tx ?? null,
      lagBlocks: Number(head > latestBlock ? head - latestBlock : 0n),
      ageSec,
      late: ageSec === null || ageSec > (config.maxAgeSec ?? 3600),
    }
  }

  return {
    address: account.address,
    anchorRegistry: dep.anchorRegistry,
    anchorOnce,
    status,
    /** the newest anchor this process sent or confirmed (null before the first) */
    last: () => last,
  }
}

export type AnchoringJob = ReturnType<typeof createAnchoringJob>

/** Who may ask for an anchor: pemerintah with the service secret, or a campus with its own request secret. */
function requester(header: string | undefined, auth: Config['auth']): string {
  const token = bearerToken(header)
  if (!token) throw new ServiceAuthError(401, 'Token layanan wajib')
  const main = verifyServiceToken(token, { secret: auth.secret, audience: ANCHORING_AUDIENCE })
  if (main.ok) {
    if (main.claims.role !== 'pemerintah') throw forbidden('Hanya Pemerintah atau kampus terdaftar')
    return main.claims.sub
  }
  for (const [program, secret] of Object.entries(auth.requestSecrets ?? {})) {
    const v = verifyServiceToken(token, { secret, audience: ANCHORING_AUDIENCE })
    if (v.ok && v.claims.role === 'admin' && v.claims.program === program) return program
  }
  throw new ServiceAuthError(401, main.reason)
}

export function createApp(config: Config) {
  assertSecret(config.auth?.secret)
  for (const [program, s] of Object.entries(config.auth.requestSecrets ?? {})) assertSecret(s, `secret permintaan anchor ${program}`)
  const { secret } = config.auth
  const job = createAnchoringJob(config)
  const pacing =
    config.requests ??
    (({ requestDelayMs, requestMinGapMs }) => ({ delayMs: requestDelayMs, minGapMs: requestMinGapMs }))(timingFor(config.publicRpcUrl))
  const app = new Hono()
  app.onError((e, c) => {
    if (e instanceof ServiceAuthError) return c.json({ error: e.message }, e.status)
    const status = ((e as { status?: number }).status ?? 500) as ContentfulStatusCode
    return c.json({ error: e.message, revert: revertName(e) ?? null }, status)
  })
  // only the consortium operators (pemerintah) may trigger an anchor or read the lag; /anchor/request checks its own
  app.use('*', async (c, next) => {
    if (c.req.method === 'GET' && c.req.path === '/health') return next()
    if (c.req.method === 'POST' && c.req.path === '/anchor/request') return next()
    const k = authenticate(c.req.header('authorization'), { secret, audience: ANCHORING_AUDIENCE })
    if (k.role !== 'pemerintah') throw forbidden('Hanya Pemerintah (operator konsorsium)')
    return next()
  })
  const log = (r: AnchorResult) =>
    console.log(
      r.action === 'anchored'
        ? `anchor blok konsorsium #${r.blockNumber} → tx ${r.tx} (blok publik #${r.publicBlock})`
        : `anchor dilewati (${r.reason}): konsorsium #${r.blockNumber}, terakhir #${r.latestAnchored}`,
    )
  const failed = (e: Error) => console.error('anchorOnce:', revertName(e) ?? e.message)
  const run = (opts?: { force?: boolean }) =>
    job.anchorOnce(opts).then(r => {
      log(r)
      return r
    })

  app.get('/health', c => {
    const l = job.last()
    return c.json({
      ok: true,
      anchorer: job.address,
      anchorRegistry: job.anchorRegistry,
      lastTx: l?.tx ?? null,
      lastBlock: l?.blockNumber ?? null,
    })
  })
  app.get('/status', async c => c.json(await job.status()))
  // {force: true} anchors even after only empty blocks (e.g. a reloaded anvil that holds no state for older blocks)
  app.post('/anchor', async c => {
    const b = (await c.req.json().catch(() => ({}))) as { force?: unknown }
    return c.json(await run({ force: b.force === true }))
  })

  let scheduled: { at: number; timer: ReturnType<typeof setTimeout> } | null = null
  /** Coalesces requests: one anchor `delayMs` after the first, and never sooner than `minGapMs` after the previous anchor. */
  function request(now = Date.now()) {
    if (scheduled) return scheduled.at
    const prev = job.last()?.at ?? 0
    const at = Math.max(now + pacing.delayMs, prev + pacing.minGapMs)
    scheduled = {
      at,
      timer: setTimeout(() => {
        scheduled = null
        run().catch(failed)
      }, at - now),
    }
    return at
  }
  app.post('/anchor/request', c => {
    const who = requester(c.req.header('authorization'), config.auth)
    const at = request()
    console.log(`permintaan anchor dari ${who}; dijalankan ${new Date(at).toISOString()}`)
    return c.json({ scheduled: true, at: new Date(at).toISOString() }, 202)
  })

  let timer: ReturnType<typeof setInterval> | undefined
  /** Calls anchorOnce every `ms` (0 = off). Errors are logged, the loop keeps going. */
  const poll = (ms: number) => {
    if (timer) clearInterval(timer)
    timer = ms > 0 ? setInterval(() => run().catch(failed), ms) : undefined
  }
  return {
    app,
    job,
    poll,
    close: () => {
      poll(0)
      if (scheduled) clearTimeout(scheduled.timer)
      scheduled = null
    },
  }
}

const need = (env: NodeJS.ProcessEnv, k: string) => {
  const v = env[k]?.trim()
  if (!v) throw new Error(`${k} belum di-set`)
  return v
}

/** "KSA/S1-INFORMATIKA=secret,KSB/S1-SISTEM-INFORMASI=secret" → per program. */
export function parseRequestSecrets(v: string | undefined): Record<string, string> {
  const out: Record<string, string> = {}
  for (const part of (v ?? '').split(',')) {
    const i = part.indexOf('=')
    if (!part.trim()) continue
    if (i <= 0) throw new Error('ANCHOR_REQUEST_SECRETS: format <kode prodi>=<secret>,…')
    out[part.slice(0, i).trim()] = part.slice(i + 1).trim()
  }
  return out
}

export function configFromEnv(env = process.env): Config & { port: number; host: string; intervalMs: number } {
  const anchorKey = need(env, 'ANCHOR_KEY') as Hex
  const publicRpcUrl = need(env, 'PUBLIC_RPC_URL')
  const t = timingFor(publicRpcUrl, env)
  return {
    anchorKey,
    consortiumRpcUrl: need(env, 'CONSORTIUM_RPC_URL'),
    publicRpcUrl,
    publicChainId: Number(need(env, 'PUBLIC_CHAIN_ID')),
    deployment: need(env, 'PUBLIC_DEPLOYMENT'),
    rpcPollMs: env.RPC_POLL_MS ? Number(env.RPC_POLL_MS) : undefined,
    maxAgeSec: env.MAX_AGE_SEC ? Number(env.MAX_AGE_SEC) : undefined,
    skipIdle: (env.SKIP_IDLE ?? '1').trim() !== '0',
    receiptTimeoutMs: env.RECEIPT_TIMEOUT_MS ? Number(env.RECEIPT_TIMEOUT_MS) : undefined,
    network: { name: env.PUBLIC_NETWORK_NAME?.trim() || null, explorer: env.PUBLIC_EXPLORER_URL?.trim().replace(/\/+$/, '') || null },
    auth: { secret: secretFromEnv(env, 'anchoring-job'), requestSecrets: parseRequestSecrets(env.ANCHOR_REQUEST_SECRETS) },
    requests: { delayMs: t.requestDelayMs, minGapMs: t.requestMinGapMs },
    port: Number(env.PORT ?? 4160),
    host: env.HOST ?? '127.0.0.1',
    intervalMs: t.intervalMs,
  }
}

export function start(env = process.env) {
  const config = configFromEnv(env)
  const { app, poll } = createApp(config)
  poll(config.intervalMs)
  return serve({ fetch: app.fetch, port: config.port, hostname: config.host }, i =>
    console.log(
      `anchoring-job di http://${i.address}:${i.port} (chain publik ${config.network?.name ?? config.publicChainId}, anchor tiap ${Math.round(config.intervalMs / 1000)} dtk${config.skipIdle ? ', lewati bila konsorsium hanya berisi blok kosong' : ''})`,
    ),
  )
}
