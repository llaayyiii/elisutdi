// Pemindai (scanner): pintu depan ber-otorisasi di depan mesin pemindai ELISE
// untuk pemindaian keamanan web2. Tidak memegang kunci. Hanya peran pemerintah
// yang boleh memakai route selain /health; verifikasi token layanan memakai
// @elise/service-auth seperti service elise lain. Semua pekerjaan berat
// (verifikasi kepemilikan, scan, laporan + remediasi) ada di mesin (src/engine.ts).
// Remediasi per temuan (status, penanggung jawab, tenggat, catatan, riwayat, draf
// langkah perbaikan) disimpan di sini (src/remediation.ts); draf diminta dari
// services/ai-assistant dengan token pengguna pemerintah yang sama.
import { REMEDIATION_LOCALES, type RemediationDraft, type RemediationLocale, type RemediationRequest } from '@elise/ai-guard/remediation'
import {
  AI_ASSISTANT_AUDIENCE,
  assertSecret,
  authenticate,
  forbidden,
  SCANNER_AUDIENCE,
  ServiceAuthError,
  type ServiceClaims,
  secretFromEnv,
  signServiceToken,
} from '@elise/service-auth'
import { serve } from '@hono/node-server'
import { type Context, Hono } from 'hono'
import type { ContentfulStatusCode } from 'hono/utils/http-status'
import { type EngineConfig, EngineError, engineClient, type Finding } from './engine.ts'
import { findingKey, openRemediationStore, RemediationError, type RemediationStore, severityOf } from './remediation.ts'

export type Config = {
  engine: EngineConfig
  auth: { secret: string }
  /** where remediation.db lives; ':memory:' in tests (default) */
  dataDir?: string
  /** services/ai-assistant, for remediation drafts; none = drafts unavailable (503) */
  ai?: { url: string; secret: string } | null
  /** clock, for tests */
  now?: () => Date
}

type Env = { Variables: { claims: ServiceClaims } }

const fail = (status: ContentfulStatusCode, message: string) => {
  const e = new Error(message) as Error & { status: ContentfulStatusCode }
  e.status = status
  return e
}

const body = async (c: Context) => (await c.req.json().catch(() => ({}))) as Record<string, unknown>
const str = (v: unknown) => (typeof v === 'string' ? v.trim() : '')

/** The reader's language for drafts: `locale` en|id, English when absent; anything else is refused. */
const localeOf = (v: unknown): RemediationLocale => {
  if (v === undefined || v === null || v === '') return 'en'
  if ((REMEDIATION_LOCALES as readonly unknown[]).includes(v)) return v as RemediationLocale
  throw fail(400, 'locale harus en atau id')
}

/** One engine finding as POST /remediation/draft wants it (the engine's extra fields are dropped here). */
export function draftRequest(f: Finding & { report?: string }, locale: RemediationLocale, fresh: boolean): RemediationRequest {
  const evidence = typeof f.evidence === 'string' ? f.evidence : JSON.stringify(f.evidence ?? '')
  const vulnclass =
    (f.vulnclass ?? '')
      .trim()
      .replace(/[^\w .:/()+-]/g, ' ')
      .slice(0, 80)
      .trim() || 'unknown'
  return {
    finding: {
      vulnclass,
      ...(f.name ? { name: f.name.slice(0, 300) } : {}),
      severity: severityOf(f.severity),
      summary: (f.summary?.trim() || f.name || vulnclass).slice(0, 4000),
      evidence: evidence.slice(0, 512_000),
    },
    targetKind: 'web',
    ...(typeof f.report === 'string' && f.report.trim() ? { report: f.report.slice(0, 200_000) } : {}),
    locale,
    ...(fresh ? { fresh: true } : {}),
  }
}

export function createApp(config: Config) {
  assertSecret(config.auth.secret)
  const engine = engineClient(config.engine)
  const store: RemediationStore = openRemediationStore(config.dataDir ?? ':memory:', config.now)
  const app = new Hono<Env>()

  app.onError((err, c) => {
    if (err instanceof ServiceAuthError) return c.json({ error: err.message }, err.status)
    if (err instanceof RemediationError) return c.json({ error: err.message, code: err.code }, err.status)
    if (err instanceof EngineError) return c.json({ error: err.message }, (err.status || 502) as ContentfulStatusCode)
    const status = ((err as { status?: number }).status ?? 500) as ContentfulStatusCode
    return c.json({ error: err.message }, status)
  })

  app.get('/health', c => c.json({ ok: true, service: 'scanner' }))

  // Verifikasi token layanan + hanya pemerintah, untuk semua route di bawah ini.
  app.use('*', async (c, next) => {
    if (c.req.method === 'GET' && c.req.path === '/health') return next()
    const claims = authenticate(c.req.header('authorization'), { secret: config.auth.secret, audience: SCANNER_AUDIENCE })
    if (claims.role !== 'pemerintah') throw forbidden('Hanya Pemerintah yang boleh memakai pemindai keamanan')
    c.set('claims', claims)
    return next()
  })

  app.post('/verifikasi/init', async c => {
    const b = await body(c)
    const url = str(b.url)
    if (!url) throw fail(400, 'url wajib')
    return c.json(await engine.verifyInit(url))
  })

  app.post('/verifikasi/cek', async c => {
    const b = await body(c)
    const target = str(b.url) || str(b.domain)
    if (!target) throw fail(400, 'url atau domain wajib')
    return c.json(await engine.verifyCheck(target))
  })

  app.post('/scan', async c => {
    const b = await body(c)
    const url = str(b.url)
    if (!url) throw fail(400, 'url wajib')
    const mode = str(b.mode) === 'active' ? 'active' : 'recon'
    return c.json(await engine.startScan({ url, name: str(b.name) || undefined, mode }), 201)
  })

  app.get('/scan', async c => c.json(await engine.listScans()))

  app.get('/scan/:id', async c => {
    const task = await engine.scan(c.req.param('id'))
    if (!task) throw fail(404, 'pemindaian tidak ditemukan')
    return c.json(task)
  })

  app.get('/scan/:id/temuan', async c => c.json(await engine.findings(c.req.param('id'))))

  app.get('/scan/:id/aset', async c => c.json(await engine.assets(c.req.param('id'))))

  app.get('/scan/:id/aktivitas', async c => c.json(await engine.activity(c.req.param('id'))))

  app.get('/scan/:id/lingkup', async c => c.json(await engine.scope(c.req.param('id'))))

  app.get('/scan/:id/token', async c => c.json(await engine.tokens(c.req.param('id'))))

  app.get('/scan/:id/graf', async c => c.json(await engine.graph(c.req.param('id'))))

  app.get('/scan/:id/intercept', async c => c.json(await engine.intercept(c.req.param('id'))))

  app.get('/scan/:id/temuan/:fid', async c => c.json(await engine.findingDetail(c.req.param('fid'))))

  // Broadcast: send an instruction to the scan's main agent (steer / ask to retest a fix).
  app.get('/scan/:id/chat-status', async c => c.json({ running: await engine.chatStatus(c.req.param('id')) }))
  app.post('/scan/:id/broadcast', async c => {
    const b = await body(c)
    const message = str(b.message)
    if (!message) throw fail(400, 'pesan wajib')
    return c.json(await engine.broadcast(c.req.param('id'), message))
  })

  // Retest: re-verify a finding after remediation. Finished verdicts update the remediation status.
  app.get('/scan/:id/temuan/:fid/retest', async c => {
    const retests = await engine.retests(c.req.param('fid'))
    store.applyRetests(c.req.param('id'), c.req.param('fid'), retests)
    return c.json(retests)
  })
  app.post('/scan/:id/temuan/:fid/retest', async c => {
    const b = await body(c)
    const r = await engine.startRetest(c.req.param('fid'), str(b.notes))
    store.retestStarted(c.req.param('id'), c.req.param('fid'), c.get('claims').sub, r?.retest?.id)
    return c.json(r, 201)
  })

  // ---- remediation ----

  /** The scan's findings from the engine, each with a remediation row (created on first sight). */
  const findingsOf = async (scanId: string) => {
    const findings = await engine.findings(scanId)
    for (const f of findings) store.ensure(scanId, f)
    return findings
  }
  /** Pulls the retests of each finding and applies new verdicts; a retest list that fails to load is skipped. */
  const syncRetests = (scanId: string, fids: string[]) =>
    Promise.all(
      fids.map(async fid => {
        try {
          store.applyRetests(scanId, fid, await engine.retests(fid))
        } catch {
          /* the engine may not know retests for this finding yet */
        }
      }),
    )
  const known = async (scanId: string, fid: string) => {
    const findings = await findingsOf(scanId)
    const f = findings.find(x => findingKey(x) === fid || String(x.id) === fid)
    if (!f) throw fail(404, 'temuan tidak ditemukan di pemindaian ini')
    return findingKey(f)
  }

  app.get('/scan/:id/remediation', async c => {
    const scanId = c.req.param('id')
    const locale = localeOf(c.req.query('locale'))
    const findings = await findingsOf(scanId)
    await syncRetests(scanId, findings.map(findingKey))
    return c.json(store.list(scanId, findings, locale))
  })

  app.get('/scan/:id/temuan/:fid/remediation', async c => {
    const scanId = c.req.param('id')
    const fid = await known(scanId, c.req.param('fid'))
    await syncRetests(scanId, [fid])
    return c.json(store.get(scanId, fid, localeOf(c.req.query('locale'))))
  })

  app.patch('/scan/:id/temuan/:fid/remediation', async c => {
    const scanId = c.req.param('id')
    const fid = await known(scanId, c.req.param('fid'))
    const b = await body(c)
    const locale = localeOf(c.req.query('locale'))
    return c.json(
      store.patch(scanId, fid, { status: b.status, owner: b.owner, deadline: b.deadline, notes: b.notes }, c.get('claims').sub, locale),
    )
  })

  app.post('/scan/:id/temuan/:fid/remediation/draft', async c => {
    const scanId = c.req.param('id')
    const fid = await known(scanId, c.req.param('fid'))
    const b = await body(c)
    const locale = localeOf(b.locale)
    const regenerate = b.regenerate === true
    const cached = store.draft(scanId, fid, locale)
    if (cached && !regenerate) return c.json({ draft: { ...cached, cached: true }, state: store.get(scanId, fid, locale) })
    if (!config.ai) throw fail(503, 'layanan AI (ai-assistant) belum dikonfigurasi untuk pemindai')
    const detail = await engine.findingDetail(fid)
    const claims = c.get('claims')
    const token = signServiceToken(config.ai.secret, { sub: claims.sub, role: 'pemerintah', aud: AI_ASSISTANT_AUDIENCE }, { ttlSec: 60 })
    let res: Response
    try {
      res = await fetch(`${config.ai.url}/remediation/draft`, {
        method: 'POST',
        headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
        body: JSON.stringify(draftRequest(detail, locale, regenerate)),
        signal: AbortSignal.timeout(120_000),
      })
    } catch (e) {
      throw fail(503, `layanan AI tidak bisa dihubungi (${(e as Error).name === 'TimeoutError' ? 'waktu habis' : 'koneksi gagal'})`)
    }
    const text = await res.text()
    let json: unknown = null
    try {
      json = text ? JSON.parse(text) : null
    } catch {}
    if (!res.ok) throw fail(502, `layanan AI menolak: ${(json as { error?: string } | null)?.error ?? `HTTP ${res.status}`}`)
    const draft = json as RemediationDraft
    store.putDraft(scanId, fid, draft, claims.sub, regenerate)
    return c.json({ draft, state: store.get(scanId, fid, locale) })
  })

  app.get('/scan/:id/laporan', async c => {
    const markdown = await engine.report(c.req.param('id'))
    return c.json({ taskId: c.req.param('id'), markdown })
  })

  return { app, engine, store }
}

const need = (env: NodeJS.ProcessEnv, k: string) => {
  const v = env[k]?.trim()
  if (!v) throw new Error(`${k} belum di-set`)
  return v
}

export function configFromEnv(env = process.env): Config & { port: number; host: string } {
  return {
    engine: {
      url: need(env, 'SCAN_ENGINE_URL'),
      token: env.SCAN_ENGINE_TOKEN?.trim() || undefined,
      timeoutMs: env.SCAN_ENGINE_TIMEOUT_MS ? Number(env.SCAN_ENGINE_TIMEOUT_MS) : undefined,
    },
    auth: { secret: secretFromEnv(env, 'scanner') },
    dataDir: env.DATA_DIR?.trim() || '.data',
    ai: env.AI_ASSISTANT_URL?.trim()
      ? { url: env.AI_ASSISTANT_URL.trim().replace(/\/+$/, ''), secret: need(env, 'AI_ASSISTANT_SECRET') }
      : null,
    port: Number(env.PORT ?? 4180),
    host: env.HOST ?? '127.0.0.1',
  }
}

export function start(env = process.env) {
  const config = configFromEnv(env)
  const { app } = createApp(config)
  return serve({ fetch: app.fetch, port: config.port, hostname: config.host }, i => console.log(`scanner di http://${i.address}:${i.port}`))
}
