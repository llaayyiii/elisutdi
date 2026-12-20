// Mock population registry (Dukcapil) data check. Simulation only.
// A client sends NIK + name + birth date and learns one thing: whether all three match a resident. Nothing else comes
// back (no name, no address, no "NIK exists but the name differs"), and nothing of a request is logged or stored.
import { timingSafeEqual } from 'node:crypto'
import { serve } from '@hono/node-server'
import { type Context, Hono } from 'hono'

export type Resident = { nik: string; name: string; birthDate: string }

/**
 * Simulated residents: the demo students. Region code 99 does not exist in Indonesia, so none of these NIKs can be a
 * real person's. NIK digits 7–12 carry the birth date (DDMMYY, women +40 on the day), as real NIKs do.
 */
export const DEMO_RESIDENTS: readonly Resident[] = [
  { nik: '9901010207050001', name: 'Ahmad Fauzi', birthDate: '2005-07-02' },
  { nik: '9901015403050002', name: 'Siti Rahmawati', birthDate: '2005-03-14' },
  { nik: '9901022111050003', name: 'Dimas Pratama', birthDate: '2005-11-21' },
  { nik: '9902014901050004', name: 'Putri Lestari', birthDate: '2005-01-09' },
  { nik: '9902013012040005', name: 'Bagus Saputra', birthDate: '2004-12-30' },
]

export type Config = {
  /** API key per client (header x-api-key); at least one is required, the registry is never open */
  clients: Record<string, string>
  /** residents to check against (default DEMO_RESIDENTS) */
  residents?: readonly Resident[]
}

class DukcapilError extends Error {
  readonly status: 400 | 401
  constructor(status: 400 | 401, message: string) {
    super(message)
    this.status = status
  }
}

const NIK = /^\d{16}$/
const DATE = /^\d{4}-\d{2}-\d{2}$/
/** Names compare without case, punctuation or extra spaces ("siti  rahmawati" = "SITI RAHMAWATI"). */
export const sameName = (a: string, b: string) => {
  const n = (s: string) =>
    s
      .toUpperCase()
      .replace(/[^A-Z\s]/g, '')
      .replace(/\s+/g, ' ')
      .trim()
  return n(a) !== '' && n(a) === n(b)
}

const sameKey = (given: string, key: string) => {
  const a = Buffer.from(given)
  const b = Buffer.from(key)
  return a.length === b.length && timingSafeEqual(a, b)
}

/** True only when NIK, name and birth date all belong to one resident. */
export function check(residents: readonly Resident[], input: unknown): boolean {
  const x = (input ?? {}) as Record<string, unknown>
  if (typeof x.nik !== 'string' || !NIK.test(x.nik)) throw new DukcapilError(400, 'nik harus 16 digit')
  if (typeof x.name !== 'string' || !x.name.trim() || x.name.length > 100) throw new DukcapilError(400, 'name wajib')
  if (typeof x.birthDate !== 'string' || !DATE.test(x.birthDate)) throw new DukcapilError(400, 'birthDate harus YYYY-MM-DD')
  const r = residents.find(p => p.nik === x.nik)
  return !!r && r.birthDate === x.birthDate && sameName(r.name, x.name)
}

export function createApp(config: Config) {
  const clients = Object.entries(config.clients ?? {}).filter(([, k]) => typeof k === 'string' && k.length >= 16)
  if (!clients.length) throw new Error('DUKCAPIL_CLIENTS wajib: minimal satu klien dengan kunci ≥ 16 karakter')
  const residents = config.residents ?? DEMO_RESIDENTS
  const app = new Hono()
  const allow = (c: Context) => {
    const key = c.req.header('x-api-key') ?? ''
    if (!clients.some(([, k]) => sameKey(key, k))) throw new DukcapilError(401, 'Kunci API tidak valid')
  }
  app.onError((e, c) =>
    c.json({ error: e instanceof DukcapilError ? e.message : 'galat internal' }, e instanceof DukcapilError ? e.status : 500),
  )
  app.get('/health', c => c.json({ ok: true }))
  app.post('/verifikasi', async c => {
    allow(c)
    const body = await c.req.json().catch(() => null)
    return c.json({ match: check(residents, body) })
  })
  return { app }
}

/** DUKCAPIL_CLIENTS: `identity-relayer=<key>` (separated by , ; or newline). */
export function parseClients(raw: string | undefined): Record<string, string> {
  const out: Record<string, string> = {}
  for (const pair of (raw ?? '').split(/[,;\n]/)) {
    const i = pair.indexOf('=')
    const name = pair.slice(0, i).trim()
    const key = pair.slice(i + 1).trim()
    if (i > 0 && key) out[name] = key
  }
  return out
}

export function configFromEnv(env = process.env): Config & { port: number; host: string } {
  return { clients: parseClients(env.DUKCAPIL_CLIENTS), port: Number(env.PORT ?? 4721), host: env.HOST ?? '127.0.0.1' }
}

export function start(env = process.env) {
  const config = configFromEnv(env)
  const { app } = createApp(config)
  return serve({ fetch: app.fetch, port: config.port, hostname: config.host }, i =>
    console.log(`mock Dukcapil di http://${i.address}:${i.port}`),
  )
}
