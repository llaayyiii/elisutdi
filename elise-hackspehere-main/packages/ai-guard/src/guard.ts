// One guarded model call: per-user rate limit → provider with a timeout → JSON schema → the feature's own checks →
// audit row (hashes only). Anything that fails returns a reason instead of a value; the caller then shows its
// template or "tidak tersedia". The model's answer is never trusted beyond what the checks prove.
import { createHash } from 'node:crypto'
import { mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { type ModelCall, type Provider, ProviderError } from './providers.ts'
import { schemaErrors } from './schema.ts'

export type Failure = 'off' | 'rate_limited' | 'timeout' | 'refused' | 'provider_error' | 'invalid'
export type Guarded<T> = { ok: true; value: T; ms: number } | { ok: false; reason: Failure; detail: string; ms: number }

/** Plain-language reason for a failure, for the UI. */
export const FAILURE_TEXT: Record<Failure, string> = {
  off: 'AI belum dikonfigurasi',
  rate_limited: 'terlalu banyak permintaan; coba lagi beberapa menit lagi',
  timeout: 'AI tidak menjawab tepat waktu',
  refused: 'AI menolak permintaan ini',
  provider_error: 'AI sedang tidak bisa dihubungi',
  invalid: 'jawaban AI tidak lolos pemeriksaan',
}

const sha256 = (s: string | Uint8Array) => createHash('sha256').update(s).digest('hex')

/** Sliding-window limit per key (user + feature). In memory, per instance. */
export class RateLimiter {
  private hits = new Map<string, number[]>()
  readonly limit: number
  readonly windowMs: number
  constructor(limit: number, windowMs: number) {
    this.limit = limit
    this.windowMs = windowMs
  }
  take(key: string, now = Date.now()): boolean {
    const recent = (this.hits.get(key) ?? []).filter(t => now - t < this.windowMs)
    if (recent.length >= this.limit) {
      this.hits.set(key, recent)
      return false
    }
    recent.push(now)
    this.hits.set(key, recent)
    return true
  }
}

export type AuditRow = {
  at: string
  feature: string
  user_hash: string
  provider: string
  model: string
  prompt_sha256: string
  output_sha256: string | null
  outcome: 'ok' | Failure
  detail: string | null
  ms: number
}

/** Who asked what, when, and how it ended, without the content: sha256 of the prompt and of the answer. */
export class AuditLog {
  private db: DatabaseSync
  constructor(path: string) {
    if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true })
    this.db = new DatabaseSync(path)
    this.db.exec(`create table if not exists ai_audit(
      id integer primary key autoincrement, at text not null, feature text not null, user_hash text not null, provider text not null,
      model text not null, prompt_sha256 text not null, output_sha256 text, outcome text not null, detail text, ms integer not null)`)
  }
  add(r: AuditRow) {
    this.db
      .prepare(`insert into ai_audit(at, feature, user_hash, provider, model, prompt_sha256, output_sha256, outcome, detail, ms)
                values (?,?,?,?,?,?,?,?,?,?)`)
      .run(r.at, r.feature, r.user_hash, r.provider, r.model, r.prompt_sha256, r.output_sha256, r.outcome, r.detail, r.ms)
  }
  rows(limit = 100): AuditRow[] {
    return this.db.prepare('select * from ai_audit order by id desc limit ?').all(limit) as unknown as AuditRow[]
  }
  close() {
    this.db.close()
  }
}

export type GuardContext = {
  provider: Provider
  audit?: AuditLog
  limiter?: RateLimiter
  /** the signed-in user (service token `sub`); hashed in the audit log */
  user: string
  feature: string
  timeoutMs?: number
}

/**
 * Calls the model and returns its answer only when it passes the schema and `check` (which returns problems; empty =
 * fine). Never throws for a model problem.
 */
export async function guardedCall<T>(ctx: GuardContext, call: ModelCall, check: (value: T) => string[] = () => []): Promise<Guarded<T>> {
  const started = performance.now()
  const ms = () => Math.round(performance.now() - started)
  const promptHash = sha256(
    [call.system, call.prompt, ...(call.attachments ?? []).map(a => `${a.mime}:${sha256(a.data)}`)].join('\n\u0000\n'),
  )
  const audit = (outcome: AuditRow['outcome'], output: unknown, detail: string | null) =>
    ctx.audit?.add({
      at: new Date().toISOString(),
      feature: ctx.feature,
      user_hash: sha256(`elise-ai-audit:${ctx.user}`).slice(0, 32),
      provider: ctx.provider.name,
      model: ctx.provider.model,
      prompt_sha256: promptHash,
      output_sha256: output === undefined ? null : sha256(JSON.stringify(output)),
      outcome,
      detail,
      ms: ms(),
    })
  const fail = (reason: Failure, detail: string, output?: unknown): Guarded<T> => {
    audit(reason, output, detail.slice(0, 300))
    return { ok: false, reason, detail, ms: ms() }
  }

  if (ctx.provider.offReason) return { ok: false, reason: 'off', detail: ctx.provider.offReason, ms: 0 }
  if (ctx.limiter && !ctx.limiter.take(`${ctx.feature}:${ctx.user}`)) return fail('rate_limited', FAILURE_TEXT.rate_limited)

  const timeout = AbortSignal.timeout(ctx.timeoutMs ?? 90_000)
  let value: unknown
  try {
    // a provider that ignores the signal still loses the race
    value = await Promise.race([
      ctx.provider.complete(call, timeout),
      new Promise<never>((_, reject) => {
        if (timeout.aborted) reject(new Error('timeout'))
        timeout.addEventListener('abort', () => reject(new Error('timeout')), { once: true })
      }),
    ])
  } catch (e) {
    if (timeout.aborted) return fail('timeout', FAILURE_TEXT.timeout)
    if (e instanceof ProviderError && e.kind === 'refused') return fail('refused', e.message)
    return fail('provider_error', (e as Error).message ?? String(e))
  }
  const problems = schemaErrors(call.schema, value)
  if (problems.length) return fail('invalid', `bentuk jawaban: ${problems.slice(0, 3).join('; ')}`, value)
  const issues = check(value as T)
  if (issues.length) return fail('invalid', issues.slice(0, 3).join('; '), value)
  audit('ok', value, null)
  return { ok: true, value: value as T, ms: ms() }
}
