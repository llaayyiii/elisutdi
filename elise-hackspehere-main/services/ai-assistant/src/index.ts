// ai-assistant: the only place in ELISE that talks to a language model. It holds no chain key and no other service's
// secret; the portal calls it with a short-lived service token (audience "ai-assistant") and hands it only what the
// signed-in user may already see, fetched with that user's own token elsewhere. Every answer is advice: nothing here
// writes to the chain, changes a status, or sends anything on anyone's behalf.
//
//   POST /documents/check              campus admin: what an SK yudisium / revision evidence says vs what is submitted
//   POST /documents/checks/:id/proceed campus admin: recorded anyway (a mismatch stays on record)
//   GET  /documents/checks             campus staff: this program's checks
//   GET  /documents/checks/summary     government: counts per program
//   POST /assistant                    student: a question about their own records (locale en|id, English when absent)
//   POST /tanya                        government: plain-language question → whitelisted query → table → summary (locale en|id, English when absent)
//   POST /governance/explain           superadmin: a new proposal's call in plain words (never its reason)
//   POST /remediation/draft            government (scanner service or portal): one security finding → fix steps (locale
//                                      en|id, English when absent)
//   POST /public/verification/explain  anyone, from the verifier's origin only (CORS), rate-limited per IP: a
//                                      verification result's structured outcome in plain words (locale en|id,
//                                      English when absent)

import { createHash } from 'node:crypto'
import { join } from 'node:path'
import { AuditLog, type Provider, providerFromEnv, RateLimiter } from '@elise/ai-guard'
import { type ExplainLang, parseExplainFacts } from '@elise/credentials'
import {
  AI_ASSISTANT_AUDIENCE,
  assertSecret,
  authenticate,
  forbidden,
  hasPermission,
  isStaffOf,
  ServiceAuthError,
  type ServiceClaims,
  secretFromEnv,
} from '@elise/service-auth'
import { serve } from '@hono/node-server'
import { getConnInfo } from '@hono/node-server/conninfo'
import { type Context, Hono } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import { cors } from 'hono/cors'
import type { ContentfulStatusCode } from 'hono/utils/http-status'
import { ask, type StudentFacts } from './assistant.ts'
import { checkDocument, type Expected, type FileType, RESULT_LABEL } from './documents.ts'
import { explainProposal, parseProposalInput } from './proposals.ts'
import { draftRemediation, parseRemediationRequest } from './remediation.ts'
import { checkView, openChecks, openRemediationCache } from './store.ts'
import { type Dataset, LOCALES, type Locale, tanya } from './tanya.ts'
import { EXPLANATION_LABEL, explainVerification } from './verification.ts'

export {
  ASSISTANT_LANGS,
  type AssistantAnswer,
  type AssistantLang,
  ask,
  factLines,
  isAssistantLang,
  preCheck,
  type StudentFacts,
} from './assistant.ts'
export { RULES, RULES_BY_LANG, RULES_EN } from './corpus.ts'
export { type CheckOutput, type CheckResult, checkDocument, compare, type Expected, type Extracted, RESULT_LABEL } from './documents.ts'
export {
  EFFECT_WORDS,
  explainProposal,
  factsText,
  type ProposalExplanation,
  type ProposalInput,
  parseProposalInput,
  proposalProblems,
} from './proposals.ts'
export {
  attackCommands,
  cut,
  draftRemediation,
  EVIDENCE_LIMIT,
  exampleLanguages,
  fixedClaims,
  hostsIn,
  normalisePath,
  type Prepared,
  parseRemediationRequest,
  pathsIn,
  prepare,
  REMEDIATION_SCHEMA,
  REPORT_LIMIT,
  remediationProblems,
  templateDraft,
  vulnFamily,
} from './remediation.ts'
export {
  TEMPLATE_TEXT_EN as REMEDIATION_TEMPLATE_TEXT_EN,
  TEMPLATES as REMEDIATION_TEMPLATES,
  templatesFor,
} from './remediation-templates.ts'
export { type CheckView, openChecks, openRemediationCache, type RemediationCache } from './store.ts'
export { checkPlan, type Dataset, localeOf, QUERIES, QUERY_IDS, runPlan, type TanyaAnswer, tanya, templateSummary } from './tanya.ts'
export { EXPLANATION_LABEL, explainVerification, type VerificationExplanation, verificationProblems } from './verification.ts'

export const MAX_FILE_BYTES = 5 * 1024 * 1024

export type Config = {
  auth: { secret: string }
  provider: Provider
  /** ':memory:' for tests */
  dataDir: string
  /** send scans and images (whose NIK cannot be removed first) to the model; default off */
  allowImages?: boolean
  /** model calls per user per feature per 10 minutes */
  rateLimit?: number
  timeoutMs?: number
  /** origins of the public verifier allowed to ask for explanations (CORS and Origin check); none = endpoint closed */
  verifierOrigins?: string[]
  /** remediation drafts per user per 10 minutes that reach the model (default 60; cached drafts do not count) */
  remediationRateLimit?: number
  /** public explanation calls per IP per 10 minutes (default 10) and for everyone together (default 200) */
  publicRateLimit?: number
  publicGlobalLimit?: number
}

class HttpError extends Error {
  readonly status: number
  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}
const fail = (status: number, message: string) => new HttpError(status, message)

/** Every endpoint that writes text takes the reader's language as `locale` (en or id); none given means English. */
const localeIn = (v: unknown): Locale => {
  if (v === undefined) return 'en'
  if ((LOCALES as readonly unknown[]).includes(v)) return v as Locale
  throw fail(400, 'locale harus en atau id')
}

function sniff(b: Uint8Array): FileType | null {
  const starts = (sig: number[]) => sig.every((x, i) => b[i] === x)
  if (starts([0x25, 0x50, 0x44, 0x46, 0x2d])) return 'application/pdf'
  if (starts([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return 'image/png'
  if (starts([0xff, 0xd8, 0xff])) return 'image/jpeg'
  return null
}

const arr = <T>(v: unknown): T[] => (Array.isArray(v) ? (v as T[]).slice(0, 500) : [])

/** The submitted data a document is compared with, from the portal's form and the campus's SIAKAD answer. */
function expectedFrom(kind: number, raw: unknown): Expected {
  const e = (raw ?? {}) as Record<string, unknown>
  const semester = Number(e.semester)
  if (!Number.isInteger(semester) || semester <= 0) throw fail(400, 'semester data yang dicatat tidak valid')
  if (kind === 2) {
    if (typeof e.nim !== 'string' || !e.nim || typeof e.name !== 'string') throw fail(400, 'NIM dan nama mahasiswa wajib')
    const gpa = e.gpa === null || e.gpa === undefined || e.gpa === '' ? null : String(e.gpa)
    if (gpa !== null && !(Number(gpa) >= 0 && Number(gpa) <= 4)) throw fail(400, 'IPK tidak valid')
    return { kind: 2, semester, nim: e.nim.slice(0, 20), name: e.name.slice(0, 120), gpa }
  }
  const grade = (g: unknown) => {
    const x = g as { letter?: unknown; score?: unknown } | null
    return x && typeof x.letter === 'string' ? { letter: x.letter, score: String(x.score ?? '') } : null
  }
  return {
    kind: 1,
    semester,
    changes: arr<Record<string, unknown>>(e.changes).map(c => ({
      nim: String(c.nim ?? ''),
      name: typeof c.name === 'string' ? c.name : undefined,
      courseCode: String(c.courseCode ?? ''),
      courseName: typeof c.courseName === 'string' ? c.courseName : undefined,
      before: grade(c.before),
      after: grade(c.after),
    })),
  }
}

export function createApp(config: Config) {
  assertSecret(config.auth?.secret)
  const provider = config.provider
  const checks = openChecks(config.dataDir)
  const remediations = openRemediationCache(config.dataDir)
  const remediationLimiter = new RateLimiter(config.remediationRateLimit ?? 60, 10 * 60_000)
  const audit = new AuditLog(config.dataDir === ':memory:' ? ':memory:' : join(config.dataDir, 'ai-audit.db'))
  const limiter = new RateLimiter(config.rateLimit ?? 30, 10 * 60_000)
  const ctx = (c: Context, feature: string) => ({
    provider,
    audit,
    limiter,
    user: claims(c).sub,
    feature,
    timeoutMs: config.timeoutMs ?? 90_000,
  })
  const claims = (c: Context) => c.get('claims' as never) as ServiceClaims

  const app = new Hono()
  app.onError((e, c) => {
    if (e instanceof ServiceAuthError) return c.json({ error: e.message }, e.status)
    const status = ((e as { status?: number }).status ?? 500) as ContentfulStatusCode
    if (status === 500) console.error('ai-assistant:', e)
    return c.json({ error: status === 500 ? 'Galat internal layanan AI' : e.message }, status)
  })
  // the public explanation endpoint: before token authentication, its own limits, only from the verifier's origin
  const origins = new Set((config.verifierOrigins ?? []).map(o => o.replace(/\/+$/, '')))
  const perIp = new RateLimiter(config.publicRateLimit ?? 10, 10 * 60_000)
  const everyone = new RateLimiter(config.publicGlobalLimit ?? 200, 10 * 60_000)
  app.use(
    '/public/*',
    cors({
      origin: o => (origins.has(o) ? o : null),
      allowMethods: ['POST', 'OPTIONS'],
      allowHeaders: ['content-type'],
      maxAge: 600,
    }),
  )
  app.post('/public/verification/explain', bodyLimit({ maxSize: 8 * 1024 }), async c => {
    const origin = c.req.header('origin')
    if (!origin || !origins.has(origin)) throw fail(403, 'Hanya halaman verifikasi ELISE yang boleh meminta penjelasan')
    let ip = 'tidak-diketahui'
    try {
      ip = getConnInfo(c).remote.address ?? ip
    } catch {}
    const who = createHash('sha256').update(`elise-verifikasi-publik:${ip}`).digest('hex').slice(0, 24)
    if (!perIp.take(who) || !everyone.take('semua')) {
      c.header('retry-after', '600')
      throw fail(429, 'Terlalu banyak permintaan penjelasan; coba lagi beberapa menit lagi')
    }
    const b = (await c.req.json().catch(() => null)) as { locale?: unknown; facts?: unknown } | null
    if (!b || typeof b !== 'object' || Object.keys(b).some(k => k !== 'locale' && k !== 'facts'))
      throw fail(400, 'Kirim hanya {locale, facts}')
    const lang: ExplainLang = localeIn(b.locale)
    const facts = parseExplainFacts(b.facts)
    if (typeof facts === 'string') throw fail(400, `Fakta tidak valid: ${facts}`)
    const out = await explainVerification(
      { provider, audit, user: `publik:${who}`, feature: 'jelaskan-verifikasi', timeoutMs: config.timeoutMs ?? 90_000 },
      facts,
      lang,
    )
    return c.json({ ...out, label: EXPLANATION_LABEL[lang][out.origin] })
  })

  const health = {
    ok: true,
    provider: provider.name,
    model: provider.model,
    configured: provider.offReason === null,
    offReason: provider.offReason,
  }
  app.get('/health', c => c.json(health))
  app.use('*', async (c, next) => {
    c.set(
      'claims' as never,
      authenticate(c.req.header('authorization'), { secret: config.auth.secret, audience: AI_ASSISTANT_AUDIENCE }) as never,
    )
    return next()
  })
  app.get('/status', c => c.json(health))

  const admin = (c: Context) => {
    const k = claims(c)
    if (k.role !== 'admin' || !k.program) throw forbidden()
    return k.program
  }
  const staff = (c: Context) => {
    const k = claims(c)
    if (!k.program || !isStaffOf(k, k.program)) throw forbidden()
    return k.program
  }
  const government = (c: Context) => {
    if (claims(c).role !== 'pemerintah') throw forbidden()
  }

  app.post(
    '/documents/check',
    bodyLimit({ maxSize: MAX_FILE_BYTES + 256 * 1024, onError: c => c.json({ error: 'Berkas lebih dari 5 MB' }, 413) }),
    async c => {
      const program = admin(c)
      const body = await c.req.parseBody().catch(() => {
        throw fail(400, 'Kirim sebagai multipart/form-data')
      })
      const f = body.file
      if (!(f instanceof File)) throw fail(400, 'Field file wajib berisi berkas')
      const bytes = new Uint8Array(await f.arrayBuffer())
      if (bytes.byteLength === 0) throw fail(400, 'Berkas kosong')
      const mime = sniff(bytes)
      if (!mime) throw fail(415, 'Hanya PDF, PNG, atau JPEG')
      const kind = Number(body.kind)
      if (kind !== 1 && kind !== 2) throw fail(400, 'Pemeriksa dokumen hanya untuk bukti revisi (1) dan SK yudisium (2)')
      let expectedRaw: unknown
      try {
        expectedRaw = JSON.parse(String(body.expected ?? '{}'))
      } catch {
        throw fail(400, 'expected harus JSON')
      }
      const expected = expectedFrom(kind, expectedRaw)
      const out = await checkDocument({ ...ctx(c, `dokumen-${kind}`), allowImages: !!config.allowImages }, { bytes, mime }, expected)
      const sha256 = `0x${createHash('sha256').update(bytes).digest('hex')}`
      // a check that could not run (AI off, timeout) is not a finding about the document: nothing is stored
      const view =
        out.result === 'tidak_tersedia'
          ? {
              id: null,
              sha256,
              kind,
              semester: expected.semester,
              result: out.result,
              fields: [],
              provider: provider.name,
              createdAt: null,
              proceededAt: null,
            }
          : checkView(
              checks.add({
                program,
                sha256,
                kind,
                semester: expected.semester,
                result: out.result,
                fields: [...new Set(out.findings.map(x => x.field))].join('|'),
                sent: out.sent,
                provider: provider.name,
                by: claims(c).sub,
              }),
            )
      return c.json({
        ...view,
        label: RESULT_LABEL[out.result],
        findings: out.findings,
        extracted: out.extracted,
        sent: out.sent,
        note: out.note,
      })
    },
  )
  app.post('/documents/checks/:id/proceed', async c => {
    const program = admin(c)
    const row = checks.get(Number(c.req.param('id')))
    const b = (await c.req.json().catch(() => ({}))) as { sha256?: unknown }
    if (!row || row.program !== program) throw fail(404, 'Pemeriksaan tidak ditemukan')
    if (typeof b.sha256 !== 'string' || b.sha256.toLowerCase() !== row.sha256) throw fail(409, 'Berkas berbeda dari yang diperiksa')
    return c.json(checkView(checks.proceed(row.id)))
  })
  app.get('/documents/checks', c => c.json(checks.list(staff(c)).map(checkView)))
  app.get('/documents/checks/summary', c => {
    government(c)
    return c.json(checks.counts())
  })

  app.post('/assistant', bodyLimit({ maxSize: 1024 * 1024 }), async c => {
    const k = claims(c)
    if (k.role !== 'mahasiswa' || !k.nim || !k.program) throw forbidden()
    const b = (await c.req.json().catch(() => ({}))) as { question?: unknown; facts?: StudentFacts; locale?: unknown }
    // the language the student reads the portal in
    const lang = localeIn(b.locale)
    if (typeof b.question !== 'string' || !b.question.trim()) throw fail(400, 'Tulis pertanyaan')
    if (b.question.length > 600) throw fail(400, 'Pertanyaan paling panjang 600 karakter')
    const f = b.facts
    // the records must be the caller's own: the token's NIM and program, never a NIM from the request
    if (!f?.student || f.student.nim !== k.nim || f.student.program !== k.program) throw forbidden('Data ini bukan milik akun yang masuk')
    const facts: StudentFacts = {
      student: f.student,
      grades: arr(f.grades),
      payments: arr(f.payments),
      funds: arr(f.funds),
      cards: arr(f.cards),
      objections: arr(f.objections),
      objectionPage: f.objectionPage ?? null,
    }
    return c.json(await ask(ctx(c, 'asisten'), facts, b.question, lang))
  })

  app.post('/governance/explain', bodyLimit({ maxSize: 64 * 1024 }), async c => {
    if (!hasPermission(claims(c), 'superadmin')) throw forbidden('Hanya superadmin Kemdikti')
    const input = parseProposalInput(await c.req.json().catch(() => null))
    if (typeof input === 'string') throw fail(400, input)
    const out = await explainProposal(ctx(c, 'penjelasan-usulan'), input)
    return c.json({ text: out.text, origin: out.origin, note: out.note, institutions: out.facts.institutions })
  })

  app.post('/tanya', bodyLimit({ maxSize: 2 * 1024 * 1024 }), async c => {
    government(c)
    const b = (await c.req.json().catch(() => ({}))) as {
      question?: unknown
      plan?: Record<string, unknown>
      dataset?: Partial<Dataset>
      locale?: unknown
    }
    const d = b.dataset ?? {}
    const dataset: Dataset = {
      programs: arr(d.programs),
      semesters: arr(d.semesters),
      reports: arr(d.reports),
      payments: arr(d.payments),
      disbursements: arr(d.disbursements),
      revisions: arr(d.revisions),
      objections: arr(d.objections),
    }
    const question = typeof b.question === 'string' ? b.question : undefined
    if (question && question.length > 500) throw fail(400, 'Pertanyaan paling panjang 500 karakter')
    const plan = b.plan && typeof b.plan === 'object' ? (b.plan as { query: unknown }) : undefined
    return c.json(await tanya(ctx(c, 'tanya'), dataset, checks.counts(), { question, plan, locale: localeIn(b.locale) }))
  })

  app.post(
    '/remediation/draft',
    bodyLimit({ maxSize: 1024 * 1024, onError: c => c.json({ error: 'Temuan lebih dari 1 MB' }, 413) }),
    async c => {
      government(c)
      const input = parseRemediationRequest(await c.req.json().catch(() => null))
      if (typeof input === 'string') throw fail(400, input)
      return c.json(await draftRemediation({ ...ctx(c, 'remediasi'), limiter: remediationLimiter }, input, remediations))
    },
  )

  return {
    app,
    provider,
    audit,
    remediations,
    close: () => {
      remediations.close()
      checks.close()
      audit.close()
    },
  }
}

export function configFromEnv(env = process.env): Config & { port: number; host: string } {
  return {
    auth: { secret: secretFromEnv(env, 'ai-assistant') },
    provider: providerFromEnv(env),
    dataDir: env.DATA_DIR ?? '.data',
    allowImages: env.AI_DOCUMENT_IMAGES === '1',
    rateLimit: env.AI_RATE_LIMIT ? Number(env.AI_RATE_LIMIT) : undefined,
    timeoutMs: env.AI_TIMEOUT_MS ? Number(env.AI_TIMEOUT_MS) : undefined,
    verifierOrigins: (env.VERIFIER_ORIGINS ?? '')
      .split(',')
      .map(s => s.trim())
      .filter(Boolean),
    remediationRateLimit: env.AI_REMEDIATION_RATE_LIMIT ? Number(env.AI_REMEDIATION_RATE_LIMIT) : undefined,
    publicRateLimit: env.AI_PUBLIC_RATE_LIMIT ? Number(env.AI_PUBLIC_RATE_LIMIT) : undefined,
    publicGlobalLimit: env.AI_PUBLIC_GLOBAL_LIMIT ? Number(env.AI_PUBLIC_GLOBAL_LIMIT) : undefined,
    port: Number(env.PORT ?? 4150),
    host: env.HOST ?? '127.0.0.1',
  }
}

export function start(env = process.env) {
  const config = configFromEnv(env)
  const { app, provider } = createApp(config)
  return serve({ fetch: app.fetch, port: config.port, hostname: config.host }, i =>
    console.log(
      `ai-assistant di http://${i.address}:${i.port} (AI: ${provider.offReason ? `mati, ${provider.offReason}` : `${provider.name}, ${provider.model}`})`,
    ),
  )
}
