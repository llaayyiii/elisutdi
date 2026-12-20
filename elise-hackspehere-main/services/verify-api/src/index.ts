// verify-api: employer verification for HR systems and CPNS portals. The same decisions the public verifier makes in
// a browser, server-side, against the consortium RPC and the block anchored on the public chain. Holds no chain key.
//
//   POST /v1/verify                 API key: one package (a verifier link or its fragment), optional holderProof
//   POST /v1/verify/batch           API key: up to 100 packages
//   POST /v1/holder/challenge       API key: a challenge the holder of a diploma or KTM signs to prove they hold it
//   GET  /admin/keys                portal, government: keys with usage counts (never the key itself)
//   POST /admin/keys                portal, superadmin: issue a key (returned once; stored as SHA-256)
//   POST /admin/keys/:id/revoke     portal, superadmin
//   GET  /admin/requests            portal, government: the request log (no package contents)
//   POST /access/entries            portal, student: checks of the student's own diplomas and KTMs (ids from the portal)
//   POST /access/entries/:id/flag   portal, student: flag a check they did not expect
//   GET  /health, GET /openapi.yaml open
import { readFileSync } from 'node:fs'
import type { ConsortiumDeployment, PinnedValidator, PublicDeployment } from '@elise/chain'
import { readConsortium, readPublic, readValidators } from '@elise/chain/node'
import {
  assertSecret,
  authenticate,
  forbidden,
  hasPermission,
  ServiceAuthError,
  type ServiceClaims,
  secretFromEnv,
  VERIFY_API_AUDIENCE,
} from '@elise/service-auth'
import { serve } from '@hono/node-server'
import { type Context, Hono } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import type { ContentfulStatusCode } from 'hono/utils/http-status'
import {
  accessSecret,
  type CredentialId,
  cardDisclosed,
  cleanFlag,
  cleanPurpose,
  DEFAULT_RETENTION_DAYS,
  diplomaDisclosed,
  InputError,
  openAccessLog,
  parseCredentials,
} from './access.ts'
import { HolderInputError, holderProofs, parseHolderProof } from './holder.ts'
import { KeyLimiter, keyView, openKeys } from './keys.ts'
import { chainVerifier, type Detected, detect, NetworkError, PackageError, type Verifier, type VerifyResult } from './verify.ts'

export {
  type AccessEntry,
  cardDisclosed,
  cleanFlag,
  cleanPurpose,
  cleanText,
  diplomaDisclosed,
  FLAG_REASONS,
  type KeyFlags,
  openAccessLog,
  PURPOSE_MAX,
  parseCredentials,
} from './access.ts'
export { type HolderOutcome, holderProofs, parseHolderProof } from './holder.ts'
export { KEY_PREFIX, KeyLimiter, type KeyView, openKeys } from './keys.ts'
export { chainVerifier, detect, fragmentOf, type Network, type VerifyResult } from './verify.ts'

export const BATCH_MAX = 100

export type Config = {
  /** SERVICE_AUTH_SECRET, shared with the portal only (key management) */
  auth: { secret: string }
  dataDir: string
  /** packages per key per minute (a batch of n costs n); default 120 */
  perMinute?: number
  consortiumRpc: string
  consortiumChainId: number
  publicRpc: string
  publicChainId: number
  deployment: string | ConsortiumDeployment
  publicDeployment: string | PublicDeployment
  programs?: { code: string; campus: string; prodi: string }[]
  /**
   * The consortium's QBFT validators pinned for seal checks (VALIDATORS_FILE, e.g.
   * docs/deployments/consortium/validators.json); a path is read at start. Omitted for an anvil consortium.
   */
  validators?: string | PinnedValidator[]
  /** ACCESS_LOG_SECRET (≥ 32 characters) behind credentialRef; default: generated once and kept in dataDir */
  accessSecret?: string
  /** access-log entries older than this are deleted; default 365 */
  accessRetentionDays?: number
}

export type Deps = {
  verify?: Verifier
  /** unix seconds, for holder challenges (tests) */
  now?: () => number
}

class HttpError extends Error {
  readonly status: ContentfulStatusCode
  constructor(status: ContentfulStatusCode, message: string) {
    super(message)
    this.status = status
  }
}
const fail = (status: ContentfulStatusCode, message: string) => new HttpError(status, message)

/** At most `n` at a time, results in input order. */
async function pool<T, R>(items: T[], n: number, run: (x: T, i: number) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length)
  let next = 0
  await Promise.all(
    Array.from({ length: Math.min(n, items.length) }, async () => {
      while (next < items.length) {
        const i = next++
        out[i] = await run(items[i] as T, i)
      }
    }),
  )
  return out
}

const OPENAPI = new URL('../../../docs/api/verify-api.yaml', import.meta.url)

export function createApp(config: Config, deps: Deps = {}) {
  assertSecret(config.auth?.secret)
  const keys = openKeys(config.dataDir)
  const limiter = new KeyLimiter(config.perMinute ?? 120)
  let verify = deps.verify
  const known = typeof config.deployment === 'object' ? config.deployment : deps.verify ? null : readConsortium(config.deployment)
  const secret = accessSecret(config.dataDir, config.accessSecret)
  const access = openAccessLog(keys.db, {
    secret,
    // a credential is its contract and number on this chain, so a new deployment never matches an old entry
    scope: {
      ijazah: `${config.consortiumChainId}:${known?.sbt ?? 'sbt'}`,
      ktm: `${config.consortiumChainId}:${known?.cards ?? 'cards'}`,
    },
    retentionDays: config.accessRetentionDays,
  })
  if (!verify) {
    const dep = known as ConsortiumDeployment
    const pub = typeof config.publicDeployment === 'string' ? readPublic(config.publicDeployment) : config.publicDeployment
    if (dep.chainId !== config.consortiumChainId)
      throw new Error(`deployment untuk chain ${dep.chainId}, bukan ${config.consortiumChainId}`)
    if (pub.chainId !== config.publicChainId) throw new Error(`deployment publik untuk chain ${pub.chainId}, bukan ${config.publicChainId}`)
    verify = chainVerifier({
      consortiumRpc: config.consortiumRpc,
      consortiumChainId: config.consortiumChainId,
      publicRpc: config.publicRpc,
      publicChainId: config.publicChainId,
      deployment: dep,
      anchorRegistry: pub.anchorRegistry,
      programs: config.programs ?? [],
      validators:
        typeof config.validators === 'string' ? readValidators(config.validators, config.consortiumChainId) : (config.validators ?? []),
    })
  }
  const check = verify
  const holders = holderProofs({
    secret,
    chainId: config.consortiumChainId,
    contracts: { ijazah: known?.sbt ?? null, ktm: known?.cards ?? null },
    now: deps.now,
  })

  const app = new Hono()
  app.onError((e, c) => {
    if (e instanceof ServiceAuthError) return c.json({ error: e.message }, e.status)
    if (e instanceof HttpError) return c.json({ error: e.message }, e.status)
    console.error('verify-api:', e)
    return c.json({ error: 'Galat internal layanan verifikasi' }, 500)
  })
  app.get('/health', c => c.json({ ok: true, batchMax: BATCH_MAX, perMinute: limiter.perMinute }))
  app.get('/openapi.yaml', c => {
    try {
      return c.body(readFileSync(OPENAPI, 'utf8'), 200, { 'content-type': 'application/yaml; charset=utf-8' })
    } catch {
      throw fail(404, 'Spesifikasi OpenAPI tidak tersedia')
    }
  })

  // ---- employers: API key ----

  type Caller = { keyId: string; org: string; started: number }
  const caller = (c: Context): Caller => {
    const auth = c.req.header('authorization')
    const presented = auth?.startsWith('Bearer ') ? auth.slice(7).trim() : (c.req.header('x-api-key')?.trim() ?? '')
    const row = presented ? keys.check(presented) : null
    if (!row) {
      c.header('www-authenticate', 'Bearer realm="elise-verify-api"')
      throw fail(401, 'Kunci API tidak ada, tidak dikenal, atau sudah dicabut')
    }
    return { keyId: row.id, org: row.label, started: performance.now() }
  }
  const spend = (c: Context, who: Caller, endpoint: string, n: number) => {
    const wait = limiter.take(who.keyId, n)
    if (wait > 0) {
      keys.record({ keyId: who.keyId, endpoint, packages: n, status: 429, outcomes: [], ms: 0 })
      c.header('retry-after', String(wait))
      throw fail(429, `Batas ${limiter.perMinute} bukti per menit untuk kunci ini terlampaui; coba lagi dalam ${wait} detik`)
    }
  }
  const run = async (d: Detected): Promise<VerifyResult> => {
    try {
      return await check(d)
    } catch (e) {
      if (e instanceof NetworkError) throw fail(502, e.message)
      throw e
    }
  }
  const tag = (r: VerifyResult) => `${r.kind}:${r.outcome}`
  /** The checked credential and the names of what its link revealed; null when the check can't be tied to one. */
  const accessed = (d: Detected, r: VerifyResult): { credential: CredentialId; disclosed: string[] } | null => {
    if (d.kind === 'ijazah' && r.outcome !== 'notFound')
      return { credential: { kind: 'ijazah', id: d.pkg.tokenId }, disclosed: diplomaDisclosed(d.pkg) }
    if (d.kind === 'ktm' && r.outcome !== 'tidak-ditemukan')
      return { credential: { kind: 'ktm', id: d.pkg.cardId }, disclosed: cardDisclosed(d.pkg) }
    return null
  }
  /** One access entry per credential per request. `holderConfirmed`: null when no holder proof was asked for. */
  const logAccess =
    (who: Caller, endpoint: string, purpose: string | null, seen: Set<string>) =>
    (d: Detected, r: VerifyResult, holderConfirmed: boolean | null = null) => {
      const a = accessed(d, r)
      if (!a) return
      const k = `${a.credential.kind}:${a.credential.id}`
      if (seen.has(k)) return
      seen.add(k)
      access.record({
        ...a,
        keyId: who.keyId,
        org: who.org,
        endpoint,
        purpose,
        result: { valid: r.valid, outcome: r.outcome, status: r.status },
        holderConfirmed,
      })
    }
  const purposeOf = (b: Record<string, unknown> | null) => {
    try {
      return cleanPurpose(b?.purpose)
    } catch (e) {
      if (e instanceof InputError) throw fail(400, e.message)
      throw e
    }
  }
  const body = async (c: Context) => (await c.req.json().catch(() => null)) as Record<string, unknown> | null
  const detected = (raw: unknown) => {
    try {
      return detect(raw)
    } catch (e) {
      if (e instanceof PackageError) throw fail(422, e.message)
      throw e
    }
  }

  app.post('/v1/verify', bodyLimit({ maxSize: 64 * 1024 }), async c => {
    const who = caller(c)
    const b = await body(c)
    const purpose = purposeOf(b)
    let proof: ReturnType<typeof parseHolderProof>
    try {
      proof = parseHolderProof(b?.holderProof)
    } catch (e) {
      if (e instanceof HolderInputError) throw fail(400, e.message)
      throw e
    }
    spend(c, who, 'verify', 1)
    const log = logAccess(who, 'verify', purpose, new Set())
    let status: ContentfulStatusCode = 200
    let outcomes: string[] = []
    try {
      const d = detected(b?.package)
      const result = await run(d)
      outcomes = [tag(result)]
      const holder = await holders.check(who, d, result, proof)
      log(d, result, proof && holder ? holder.confirmed : null)
      return c.json({ checkedAt: new Date().toISOString(), result, holder })
    } catch (e) {
      status = e instanceof HttpError ? e.status : 500
      throw e
    } finally {
      keys.record({ keyId: who.keyId, endpoint: 'verify', packages: 1, status, outcomes, ms: Math.round(performance.now() - who.started) })
    }
  })

  // the challenge is not a check of the credential for the holder's log: only its use in /v1/verify is
  app.post('/v1/holder/challenge', bodyLimit({ maxSize: 64 * 1024 }), async c => {
    const who = caller(c)
    const b = await body(c)
    spend(c, who, 'holder-challenge', 1)
    let status: ContentfulStatusCode = 200
    let outcomes: string[] = []
    try {
      const d = detected(b?.package)
      if (d.kind !== 'ijazah' && d.kind !== 'ktm')
        throw fail(422, 'Hanya ijazah dan KTM yang punya pemegang; bukti nilai dan kwitansi tidak terikat ke pemegang')
      const result = await run(d)
      outcomes = [tag(result)]
      const issued = holders.issue(who, d, result)
      if (!issued) throw fail(409, 'Kredensial ini tidak lolos pemeriksaan, jadi tidak ada pemegang yang terbukti untuk dikonfirmasi')
      return c.json(issued)
    } catch (e) {
      status = e instanceof HttpError ? e.status : 500
      throw e
    } finally {
      keys.record({
        keyId: who.keyId,
        endpoint: 'holder-challenge',
        packages: 1,
        status,
        outcomes,
        ms: Math.round(performance.now() - who.started),
      })
    }
  })

  app.post('/v1/verify/batch', bodyLimit({ maxSize: 2 * 1024 * 1024 }), async c => {
    const who = caller(c)
    const b = await body(c)
    const list = b?.packages
    if (!Array.isArray(list) || list.length === 0) throw fail(400, 'Kirim {"packages": [tautan, …]}')
    if (list.length > BATCH_MAX) throw fail(400, `Paling banyak ${BATCH_MAX} bukti per batch`)
    const purpose = purposeOf(b)
    spend(c, who, 'batch', list.length)
    const log = logAccess(who, 'batch', purpose, new Set())
    let status: ContentfulStatusCode = 200
    // in input order, whatever finishes first
    const outcomes: string[] = new Array(list.length).fill('')
    try {
      const results = await pool(list, 4, async (raw, index) => {
        try {
          const d = detect(raw)
          const result = await run(d)
          outcomes[index] = tag(result)
          log(d, result)
          return { index, result }
        } catch (e) {
          if (e instanceof PackageError) {
            outcomes[index] = 'tidak-terbaca'
            return { index, error: e.message, status: 422 }
          }
          if (e instanceof HttpError) {
            outcomes[index] = 'galat-jaringan'
            return { index, error: e.message, status: e.status }
          }
          throw e
        }
      })
      return c.json({ checkedAt: new Date().toISOString(), count: results.length, results })
    } catch (e) {
      status = e instanceof HttpError ? e.status : 500
      throw e
    } finally {
      keys.record({
        keyId: who.keyId,
        endpoint: 'batch',
        packages: list.length,
        status,
        outcomes: outcomes.filter(Boolean),
        ms: Math.round(performance.now() - who.started),
      })
    }
  })

  // ---- the portal: service token, government reads, superadmin writes ----

  const claimsOf = (c: Context) =>
    authenticate(c.req.header('authorization'), { secret: config.auth.secret, audience: VERIFY_API_AUDIENCE })
  const government = (c: Context): ServiceClaims => {
    const k = claimsOf(c)
    if (k.role !== 'pemerintah') throw forbidden('Hanya Pemerintah')
    return k
  }
  const superadmin = (c: Context) => {
    const k = claimsOf(c)
    if (!hasPermission(k, 'superadmin')) throw forbidden('Hanya superadmin Kemdikti yang boleh membuat atau mencabut kunci API')
    return k.sub
  }
  app.get('/admin/keys', c => {
    government(c)
    const flags = access.flagsByKey()
    const checks = access.checksByKey()
    return c.json(
      keys.list().map(k => ({ ...keyView(k), checks: checks.get(k.id) ?? 0, flags: flags.get(k.id) ?? { count: 0, latest: null } })),
    )
  })
  app.post('/admin/keys', async c => {
    const by = superadmin(c)
    const b = await body(c)
    const label = typeof b?.label === 'string' ? b.label.trim() : ''
    if (label.length < 3 || label.length > 80) throw fail(400, 'Nama pemakai kunci 3–80 karakter (mis. "HR PT Contoh")')
    const { row, key } = keys.issue(label, by)
    return c.json({ ...keyView(row), key }, 201)
  })
  app.post('/admin/keys/:id/revoke', c => {
    const by = superadmin(c)
    const row = keys.revoke(c.req.param('id'), by)
    if (!row) throw fail(404, 'Kunci tidak ditemukan')
    return c.json(keyView(row))
  })
  app.get('/admin/requests', c => {
    government(c)
    const limit = Math.min(500, Math.max(1, Number(c.req.query('limit') ?? 100) || 100))
    return c.json(
      keys.requests(limit, c.req.query('key') || undefined).map(r => ({
        id: r.id,
        keyId: r.key_id,
        at: r.at,
        endpoint: r.endpoint,
        packages: r.packages,
        status: r.status,
        outcomes: r.outcomes ? r.outcomes.split(',') : [],
        ms: r.ms,
      })),
    )
  })

  // ---- the portal for a student: checks of their own credentials ----

  // The portal sends the ids of the signed-in student's own diplomas and KTMs (it read them from the campus as that
  // student); entries come back only for those. Nothing here says which student a credential belongs to.
  const student = (c: Context) => {
    const k = claimsOf(c)
    if (k.role !== 'mahasiswa' || !k.nim) throw forbidden('Hanya mahasiswa, untuk kredensialnya sendiri')
    return k
  }
  const input = <T>(f: () => T): T => {
    try {
      return f()
    } catch (e) {
      if (e instanceof InputError) throw fail(400, e.message)
      throw e
    }
  }
  app.post('/access/entries', async c => {
    student(c)
    const b = await body(c)
    const credentials = input(() => parseCredentials(b?.credentials))
    return c.json({ retentionDays: access.retentionDays, entries: access.entries(credentials) })
  })
  app.post('/access/entries/:id/flag', async c => {
    student(c)
    const b = await body(c)
    const credentials = input(() => parseCredentials(b?.credentials))
    const f = input(() => cleanFlag(b?.reason, b?.note))
    const id = Number(c.req.param('id'))
    const out = Number.isSafeInteger(id) ? access.flag(id, credentials, f) : null
    if (!out) throw fail(404, 'Catatan pemeriksaan tidak ditemukan')
    if (out === 'flagged') throw fail(409, 'Pemeriksaan ini sudah ditandai')
    return c.json(out)
  })

  return { app, keys, access, close: () => keys.close() }
}

const need = (env: NodeJS.ProcessEnv, k: string) => {
  const v = env[k]?.trim()
  if (!v) throw new Error(`${k} belum di-set`)
  return v
}

export function configFromEnv(env = process.env): Config & { port: number; host: string } {
  let programs: Config['programs']
  if (env.PROGRAM_NAMES?.trim()) {
    try {
      const raw = JSON.parse(env.PROGRAM_NAMES) as Record<string, { campus?: string; prodi?: string }>
      programs = Object.entries(raw).map(([code, n]) => ({ code, campus: String(n.campus ?? code), prodi: String(n.prodi ?? '') }))
    } catch {
      throw new Error('PROGRAM_NAMES harus JSON {"KODE/PRODI": {"campus": "…", "prodi": "…"}}')
    }
  }
  return {
    auth: { secret: secretFromEnv(env, 'verify-api') },
    dataDir: env.DATA_DIR ?? '.data',
    perMinute: env.VERIFY_RATE_LIMIT ? Number(env.VERIFY_RATE_LIMIT) : undefined,
    consortiumRpc: need(env, 'RPC_URL'),
    consortiumChainId: Number(need(env, 'CHAIN_ID')),
    deployment: need(env, 'DEPLOYMENT'),
    publicRpc: need(env, 'PUBLIC_RPC_URL'),
    publicChainId: Number(need(env, 'PUBLIC_CHAIN_ID')),
    publicDeployment: need(env, 'PUBLIC_DEPLOYMENT'),
    programs,
    validators: env.VALIDATORS_FILE?.trim() || undefined,
    accessSecret: env.ACCESS_LOG_SECRET?.trim() || undefined,
    accessRetentionDays: env.ACCESS_RETENTION_DAYS ? Number(env.ACCESS_RETENTION_DAYS) : DEFAULT_RETENTION_DAYS,
    port: Number(env.PORT ?? 4728),
    host: env.HOST ?? '127.0.0.1',
  }
}

export function start(env = process.env) {
  const config = configFromEnv(env)
  const { app } = createApp(config)
  return serve({ fetch: app.fetch, port: config.port, hostname: config.host }, i =>
    console.log(`verify-api di http://${i.address}:${i.port} (${config.perMinute ?? 120} bukti per menit per kunci)`),
  )
}
