// Mock Neo Feeder web service. Simulation only.
// Same shape as Feeder's JSON WS: POST /ws/live2.php {act, token, ...} → {error_code, error_desc, data}.
// Acts: GetToken, InsertNilaiPerkuliahanKelas (campus, own program only), GetDetailNilaiPerkuliahanKelas and
// GetListKirimanNilai (government accounts only: PDDIKTI, PUSLAPDIK, PEMPROV).
import { randomBytes } from 'node:crypto'
import { mkdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { serve } from '@hono/node-server'
import { Hono } from 'hono'
import { canRead, canSubmit, checkLogin, checkToken, issueToken, parseFeederPasswords } from './auth.ts'

export * from './auth.ts'

export type Config = {
  dbPath: string
  /** FEEDER_PASSWORDS (raw string) or an already parsed map */
  passwords: string | Map<string, string>
  /** HMAC key for tokens; random per process when absent (tokens die with the process) */
  tokenSecret?: string
  tokenTtlMs?: number
  /** Test only: enables POST /__test/tamper. Never set outside tests. */
  allowTamper?: boolean
}

export type Submission = { id: number; program: string; semester: number; count: number; submitted_at: string }
type Rec = Record<string, unknown>

const HEX32 = /^0x[0-9a-fA-F]{64}$/
const validRecord = (r: unknown) => {
  const x = r as Rec | null
  return (
    !!x &&
    typeof x.nim === 'string' &&
    typeof x.salt === 'string' &&
    HEX32.test(x.salt) &&
    typeof x.courseCode === 'string' &&
    Number.isInteger(x.credits) &&
    typeof x.letterGrade === 'string' &&
    (typeof x.score === 'number' || typeof x.score === 'string') &&
    Number.isInteger(x.version)
  )
}

/** ELISE's reserved per-context records (@elise/hashing CONTEXT_COURSE): leaves of the report, not grades to count. */
const RESERVED = new Set(['@KTM', '@DANA'])

/** What the tamper hook does: changes one grade (never the YUDISIUM record) so the root PDDikti rebuilds differs. */
export function tamper(records: Rec[]): Rec[] {
  const i = records.findIndex(r => String(r.courseCode).toUpperCase() !== 'YUDISIUM' && !RESERVED.has(String(r.courseCode).toUpperCase()))
  if (i < 0) return records
  const out = records.map(r => ({ ...r }))
  const target = out[i] as Rec
  target.score = Number(target.score) === 95 ? '90.00' : '95.00'
  target.letterGrade = 'A'
  return out
}

function open(path: string) {
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true })
  const db = new DatabaseSync(path)
  db.exec(`create table if not exists submissions(
    id integer primary key autoincrement, program text not null, semester integer not null,
    payload text not null, submitted_by text not null, submitted_at text not null)`)
  return db
}

export function createApp(config: Config) {
  const db = open(config.dbPath)
  const passwords = typeof config.passwords === 'string' ? parseFeederPasswords(config.passwords) : config.passwords
  const secret = config.tokenSecret || randomBytes(32).toString('hex')
  const ttl = config.tokenTtlMs ?? 10 * 60 * 1000
  const tampered = new Set<string>() // `${program}#${semester}`

  const app = new Hono()
  const reply = (error_code: number, error_desc: string, data: unknown = null) => Response.json({ error_code, error_desc, data })

  app.get('/health', c => c.json({ ok: true }))

  app.post('/ws/live2.php', async c => {
    const body = (await c.req.json().catch(() => null)) as Rec | null
    if (!body || typeof body.act !== 'string') return reply(1, 'Permintaan tidak valid')

    if (body.act === 'GetToken') {
      if (!checkLogin(passwords, body.username, body.password)) return reply(103, 'Username atau password salah')
      return reply(0, '', { token: issueToken(secret, body.username as string, ttl) })
    }

    const user = checkToken(secret, body.token)
    if (!user) return reply(100, 'Token tidak valid atau kedaluwarsa')

    if (body.act === 'InsertNilaiPerkuliahanKelas') {
      const r = body.record as Rec | undefined
      if (!canSubmit(user, r?.program)) return reply(104, 'Akun ini tidak boleh mengirim data prodi tersebut')
      if (!Number.isInteger(r?.semester) || !Array.isArray(r?.records) || !r.records.every(validRecord))
        return reply(1, 'Record tidak lengkap')
      const res = db
        .prepare('insert into submissions(program, semester, payload, submitted_by, submitted_at) values (?,?,?,?,?)')
        .run(r.program as string, r.semester as number, JSON.stringify(r.records), user, new Date().toISOString())
      return reply(0, '', { id: Number(res.lastInsertRowid) })
    }

    if (body.act === 'GetListKirimanNilai') {
      if (!canRead(user)) return reply(104, 'Hanya akun pemerintah yang boleh membaca data ini')
      const f = (body.filter ?? {}) as Rec
      const rows = db
        .prepare('select id, program, semester, payload, submitted_at from submissions where id > ? order by id')
        .all(Number(f.after_id ?? 0))
      const list: Submission[] = rows
        .filter(r => (f.program === undefined || r.program === f.program) && (f.semester === undefined || r.semester === f.semester))
        .map(r => ({
          id: Number(r.id),
          program: String(r.program),
          semester: Number(r.semester),
          count: (JSON.parse(String(r.payload)) as Rec[]).filter(x => !RESERVED.has(String(x.courseCode).trim().toUpperCase())).length,
          submitted_at: String(r.submitted_at),
        }))
      return reply(0, '', list)
    }

    if (body.act === 'GetDetailNilaiPerkuliahanKelas') {
      if (!canRead(user)) return reply(104, 'Hanya akun pemerintah yang boleh membaca data ini')
      const row = db.prepare('select * from submissions where id = ?').get(Number((body.filter as Rec | undefined)?.id))
      if (!row) return reply(2, 'Data tidak ditemukan')
      const [program, semester] = [String(row.program), Number(row.semester)]
      let records = JSON.parse(String(row.payload)) as Rec[]
      if (tampered.has(`${program}#${semester}`)) records = tamper(records)
      return reply(0, '', { id: Number(row.id), program, semester, records })
    }

    return reply(1, `Aksi ${body.act} tidak dikenal`)
  })

  // Test-only hook: while armed for a program/semester, GetDetail serves altered records (data changed between
  // campus and PDDikti). Absent unless allowTamper.
  if (config.allowTamper) {
    app.post('/__test/tamper', async c => {
      const b = (await c.req.json().catch(() => null)) as { program?: string; semester?: number; enabled?: boolean } | null
      if (!b?.program || !Number.isInteger(b.semester)) return c.json({ error: 'program dan semester wajib' }, 400)
      const k = `${b.program}#${b.semester}`
      if (b.enabled === false) tampered.delete(k)
      else tampered.add(k)
      return c.json({ program: b.program, semester: b.semester, enabled: tampered.has(k) })
    })
  }

  return { app, close: () => db.close() }
}

export function configFromEnv(env = process.env): Config & { port: number; host: string } {
  return {
    dbPath: join(env.DATA_DIR ?? '.data', 'feeder.db'),
    passwords: env.FEEDER_PASSWORDS ?? '',
    tokenSecret: env.FEEDER_TOKEN_SECRET,
    allowTamper: env.FEEDER_ALLOW_TAMPER === '1',
    port: Number(env.PORT ?? 4102),
    host: env.HOST ?? '127.0.0.1',
  }
}

export function start(env = process.env) {
  const config = configFromEnv(env)
  if (config.allowTamper) console.warn('PERINGATAN: FEEDER_ALLOW_TAMPER=1, hook pengubah data aktif (khusus uji)')
  const { app } = createApp(config)
  return serve({ fetch: app.fetch, port: config.port, hostname: config.host }, i =>
    console.log(`mock Neo Feeder di http://${i.address}:${i.port}/ws/live2.php`),
  )
}
