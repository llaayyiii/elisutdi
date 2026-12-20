// Mock SIAKAD: the campus academic database that services/campus-adapter reads. Simulation only.
// Read: grades per program+semester, yudisium decisions, one student's full record, student profiles and pas foto.
// Write: change a grade (a SIAKAD edit → revision), record a yudisium decision, change a student's status, and a bulk
// grade import (a CSV upload at the campus), the only write that needs a token: one per program (IMPORT_TOKENS).
import { createHash, timingSafeEqual } from 'node:crypto'
import { mkdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { serve } from '@hono/node-server'
import { Hono } from 'hono'
import { campusEmail, intakeOf, PROGRAM_INFO, type Profile, placeholderPhoto, STORED_STATUSES, type StudentStatus } from './profile.ts'

export { campusEmail, PROGRAM_INFO, type Profile, placeholderPhoto, type StudentStatus } from './profile.ts'

export type Config = {
  dbPath: string
  /** program → bearer token for POST /grades/import; a program without one cannot import */
  importTokens?: Record<string, string>
}
export type Grade = {
  nim: string
  name: string
  courseCode: string
  courseName: string
  credits: number
  letter: string
  score: string
  version: number
}
export type Graduation = { nim: string; semester: number; gpa: string }
export type StudentGrade = Omit<Grade, 'nim' | 'name'> & { semester: number }
export type Student = {
  nim: string
  name: string
  program: string
  grades: StudentGrade[]
  graduation: { semester: number; gpa: string } | null
  /** e-mail, program data, intake year and status (lulus once a yudisium is recorded) */
  profile: Profile
}
/** One student in the program's list, for issuing student cards. */
export type StudentSummary = { nim: string; name: string; program: string } & Profile

const POINTS: Record<string, number> = { A: 4, 'A-': 3.7, 'B+': 3.3, B: 3, 'B-': 2.7, 'C+': 2.3, C: 2, D: 1, E: 0 }
/** Credit-weighted GPA on the 4.00 scale, two decimals. */
export function gpaOf(grades: { letter: string; credits: number }[]) {
  const credits = grades.reduce((n, g) => n + g.credits, 0)
  const points = grades.reduce((n, g) => n + (POINTS[g.letter] ?? 0) * g.credits, 0)
  return credits ? (points / credits).toFixed(2) : '0.00'
}

export function letterFor(score: number) {
  const scale: [number, string][] = [
    [85, 'A'],
    [80, 'A-'],
    [75, 'B+'],
    [70, 'B'],
    [65, 'B-'],
    [60, 'C+'],
    [55, 'C'],
    [40, 'D'],
  ]
  return scale.find(([min]) => score >= min)?.[1] ?? 'E'
}

/** Letter grades SIAKAD knows, best first. */
export const LETTERS = ['A', 'A-', 'B+', 'B', 'B-', 'C+', 'C', 'D', 'E'] as const

/** One row of a bulk import, as the campus-adapter sends it after its own checks. */
export type ImportRow = {
  semester: number
  nim: string
  courseCode: string
  courseName: string
  credits: number
  letter: string
  score: number
}

const sameToken = (a: string, b: string) => {
  const ha = createHash('sha256').update(a).digest()
  const hb = createHash('sha256').update(b).digest()
  return timingSafeEqual(ha, hb)
}

export const SEMESTER = 20251
export const PREVIOUS_SEMESTER = 20242

// Two programs, five students, semester 20251, one graduate; KSA also has semester 20242 behind it.
// Scores are fixed so roots are reproducible per salt set.
const SEED = [
  {
    program: 'KSA/S1-INFORMATIKA',
    students: [
      ['2305110001', 'Ahmad Fauzi'],
      ['2305110002', 'Siti Rahmawati'],
      ['2305110003', 'Dimas Pratama'],
    ],
    courses: [
      ['IF2201', 'Struktur Data', 3],
      ['IF2202', 'Basis Data', 3],
      ['IF2203', 'Jaringan Komputer', 3],
    ],
    scores: [
      [88, 91.5, 84],
      [76, 69.5, 81],
      [62, 58.5, 73],
    ],
    graduates: [['2305110001', '3.90']],
    previous: {
      courses: [
        ['IF1101', 'Algoritma dan Pemrograman', 3],
        ['IF1102', 'Matematika Diskrit', 3],
      ],
      scores: [
        [90, 86],
        [78, 72.5],
        [64, 59],
      ],
    },
  },
  {
    program: 'KSB/S1-SISTEM-INFORMASI',
    students: [
      ['2307120001', 'Putri Lestari'],
      ['2307120002', 'Bagus Saputra'],
    ],
    courses: [
      ['SI2201', 'Analisis Proses Bisnis', 3],
      ['SI2202', 'Basis Data', 3],
    ],
    scores: [
      [83, 77.5],
      [66, 90],
    ],
    graduates: [],
    previous: null,
  },
] as const

function open(path: string) {
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true })
  const db = new DatabaseSync(path)
  db.exec(`
    create table if not exists grades(
      program text not null, semester integer not null, nim text not null, name text not null,
      course_code text not null, course_name text not null, credits integer not null,
      letter text not null, score text not null, version integer not null default 1,
      primary key(program, semester, nim, course_code));
    create table if not exists graduations(
      program text not null, semester integer not null, nim text not null, gpa text not null,
      primary key(program, nim));
    create table if not exists profiles(
      program text not null, nim text not null, email text not null, angkatan text not null,
      status text not null default 'aktif', primary key(program, nim));`)
  const empty = (db.prepare('select count(*) n from grades').get() as { n: number }).n === 0
  if (empty) seed(db)
  if ((db.prepare('select count(*) n from profiles').get() as { n: number }).n === 0) seedProfiles(db)
  return db
}

/** One profile per student who has grades: campus e-mail from the name, intake year from the NIM, status aktif. */
function seedProfiles(db: DatabaseSync) {
  const rows = db.prepare('select distinct program, nim, name from grades').all()
  const insert = db.prepare("insert or ignore into profiles(program, nim, email, angkatan, status) values (?,?,?,?,'aktif')")
  for (const r of rows) {
    const domain = PROGRAM_INFO[String(r.program)]?.emailDomain ?? 'mhs.kampus.example'
    insert.run(String(r.program), String(r.nim), campusEmail(String(r.name), domain), intakeOf(String(r.nim)))
  }
}

function seed(db: DatabaseSync) {
  const g = db.prepare(
    'insert into grades(program, semester, nim, name, course_code, course_name, credits, letter, score) values (?,?,?,?,?,?,?,?,?)',
  )
  const y = db.prepare('insert into graduations values (?,?,?,?)')
  for (const p of SEED) {
    for (const [i, [nim, name]] of p.students.entries())
      for (const [j, [code, cname, credits]] of p.courses.entries()) {
        const score = p.scores[i]?.[j] ?? 0
        g.run(p.program, SEMESTER, nim, name, code, cname, credits, letterFor(score), score.toFixed(2))
      }
    const prev = p.previous
    if (prev)
      for (const [i, [nim, name]] of p.students.entries())
        for (const [j, [code, cname, credits]] of prev.courses.entries()) {
          const score = prev.scores[i]?.[j] ?? 0
          g.run(p.program, PREVIOUS_SEMESTER, nim, name, code, cname, credits, letterFor(score), score.toFixed(2))
        }
    for (const [nim, gpa] of p.graduates) y.run(p.program, SEMESTER, nim, gpa)
  }
}

const toGrade = (r: Record<string, unknown>): Grade => ({
  nim: String(r.nim),
  name: String(r.name),
  courseCode: String(r.course_code),
  courseName: String(r.course_name),
  credits: Number(r.credits),
  letter: String(r.letter),
  score: String(r.score),
  version: Number(r.version),
})

export function createApp(config: Config) {
  const db = open(config.dbPath)
  const app = new Hono()

  /** The profile of a student of `program`, or null; status is lulus once a yudisium is recorded. */
  const profileOf = (program: string, nim: string): Profile | null => {
    const p = db.prepare('select email, angkatan, status from profiles where program = ? and nim = ?').get(program, nim)
    if (!p) return null
    const info = PROGRAM_INFO[program] ?? { prodi: program, fakultas: '-', jenjang: '-' }
    const graduated = !!db.prepare('select 1 from graduations where program = ? and nim = ?').get(program, nim)
    const stored = String(p.status) as StudentStatus
    return {
      email: String(p.email),
      prodi: info.prodi,
      fakultas: info.fakultas,
      jenjang: info.jenjang,
      angkatan: String(p.angkatan),
      status: stored === 'keluar' ? 'keluar' : graduated ? 'lulus' : stored,
    }
  }

  const query = (c: { req: { query: (k: string) => string | undefined } }) => {
    const program = c.req.query('program')
    const semester = Number(c.req.query('semester'))
    return program && Number.isInteger(semester) ? { program, semester } : null
  }

  app.get('/health', c => c.json({ ok: true }))

  app.get('/grades', c => {
    const q = query(c)
    if (!q) return c.json({ error: 'program dan semester wajib' }, 400)
    const rows = db.prepare('select * from grades where program = ? and semester = ? order by course_code, nim').all(q.program, q.semester)
    return c.json({ ...q, grades: rows.map(toGrade) })
  })

  app.get('/graduations', c => {
    const q = query(c)
    if (!q) return c.json({ error: 'program dan semester wajib' }, 400)
    const rows = db
      .prepare('select nim, semester, gpa from graduations where program = ? and semester = ? order by nim')
      .all(q.program, q.semester)
    return c.json({ ...q, graduations: rows.map(r => ({ nim: String(r.nim), semester: Number(r.semester), gpa: String(r.gpa) })) })
  })

  // SIAKAD edit: new score → new letter, version + 1. The next campus report becomes a revision.
  app.post('/grades', async c => {
    const b = (await c.req.json().catch(() => null)) as {
      program?: string
      semester?: number
      nim?: string
      courseCode?: string
      score?: number
    } | null
    const score = Number(b?.score)
    if (!b?.program || !Number.isInteger(b.semester) || !b.nim || !b.courseCode || !(score >= 0 && score <= 100))
      return c.json({ error: 'program, semester, nim, courseCode, score (0–100) wajib' }, 400)
    const key = [b.program, b.semester as number, b.nim, b.courseCode] as const
    const res = db
      .prepare(
        'update grades set score = ?, letter = ?, version = version + 1 where program = ? and semester = ? and nim = ? and course_code = ?',
      )
      .run(score.toFixed(2), letterFor(score), ...key)
    if (res.changes === 0) return c.json({ error: 'nilai tidak ditemukan' }, 404)
    const row = db.prepare('select * from grades where program = ? and semester = ? and nim = ? and course_code = ?').get(...key)
    return c.json(toGrade(row as Record<string, unknown>))
  })

  // The program's course catalogue: every course code SIAKAD holds a grade for, with its name and credits.
  app.get('/courses', c => {
    const program = c.req.query('program')
    if (!program) return c.json({ error: 'program wajib' }, 400)
    const rows = db
      .prepare(
        'select course_code, max(course_name) name, max(credits) credits from grades where program = ? group by course_code order by course_code',
      )
      .all(program)
    return c.json({
      program,
      courses: rows.map(r => ({ courseCode: String(r.course_code), courseName: String(r.name), credits: Number(r.credits) })),
    })
  })

  // Bulk import (the campus's CSV upload): every row is checked again here and the batch is written in one transaction,
  // all or nothing. A new grade starts at version 1; a changed score bumps the version like a SIAKAD edit (so a
  // reported semester becomes a revision); an identical row changes nothing. Course name and credits must match what
  // SIAKAD already holds for that course code.
  app.post('/grades/import', async c => {
    const b = (await c.req.json().catch(() => null)) as { program?: string; rows?: unknown } | null
    const program = b?.program
    const expected = program ? config.importTokens?.[program] : undefined
    const given = c.req.header('authorization')?.replace(/^Bearer\s+/i, '') ?? ''
    if (!program || !expected || !given || !sameToken(given, expected))
      return c.json({ error: 'token impor tidak sah untuk prodi ini' }, 401)
    if (!Array.isArray(b.rows) || b.rows.length === 0 || b.rows.length > 5000) return c.json({ error: 'rows wajib (1–5000 baris)' }, 400)
    const rows = b.rows as ImportRow[]
    const known = new Map(
      db
        .prepare('select nim, max(name) name from grades where program = ? group by nim')
        .all(program)
        .map(r => [String(r.nim), String(r.name)]),
    )
    const courses = new Map(
      db
        .prepare('select course_code, max(course_name) name, max(credits) credits from grades where program = ? group by course_code')
        .all(program)
        .map(r => [String(r.course_code), { name: String(r.name), credits: Number(r.credits) }]),
    )
    const errors: { index: number; error: string }[] = []
    const seen = new Set<string>()
    for (const [i, r] of rows.entries()) {
      const err = (error: string) => errors.push({ index: i, error })
      if (!r || typeof r !== 'object') {
        err('baris tidak valid')
        continue
      }
      if (!Number.isInteger(r.semester) || r.semester < 20001 || r.semester > 21003 || ![1, 2, 3].includes(r.semester % 10))
        err('semester tidak valid')
      if (!known.has(r.nim)) err('NIM bukan mahasiswa prodi ini')
      if (typeof r.courseCode !== 'string' || !/^[A-Z0-9]{2,12}$/.test(r.courseCode) || r.courseCode === 'YUDISIUM')
        err('kode MK tidak valid')
      if (typeof r.courseName !== 'string' || !r.courseName.trim() || r.courseName.length > 120) err('nama MK tidak valid')
      if (!Number.isInteger(r.credits) || r.credits < 1 || r.credits > 6) err('SKS harus 1–6')
      if (typeof r.score !== 'number' || !(r.score >= 0 && r.score <= 100)) err('skor harus 0–100')
      else if (r.letter !== letterFor(r.score)) err(`huruf ${r.letter} tidak sesuai skor ${r.score} (seharusnya ${letterFor(r.score)})`)
      const course = courses.get(r.courseCode)
      if (course && (course.name !== r.courseName || course.credits !== r.credits))
        err(`MK ${r.courseCode} di SIAKAD: ${course.name}, ${course.credits} SKS`)
      const key = `${r.semester}|${r.nim}|${r.courseCode}`
      if (seen.has(key)) err('baris ganda')
      seen.add(key)
    }
    if (errors.length) return c.json({ error: 'impor ditolak: ada baris yang tidak valid', errors }, 400)

    const get = db.prepare('select score, letter from grades where program = ? and semester = ? and nim = ? and course_code = ?')
    const ins = db.prepare(
      'insert into grades(program, semester, nim, name, course_code, course_name, credits, letter, score) values (?,?,?,?,?,?,?,?,?)',
    )
    const upd = db.prepare(
      'update grades set score = ?, letter = ?, version = version + 1 where program = ? and semester = ? and nim = ? and course_code = ?',
    )
    const out = { inserted: 0, updated: 0, unchanged: 0 }
    db.exec('begin immediate')
    try {
      for (const r of rows) {
        const score = r.score.toFixed(2)
        const now = get.get(program, r.semester, r.nim, r.courseCode)
        if (!now) {
          ins.run(program, r.semester, r.nim, known.get(r.nim) as string, r.courseCode, r.courseName, r.credits, r.letter, score)
          out.inserted++
        } else if (String(now.score) !== score || String(now.letter) !== r.letter) {
          upd.run(score, r.letter, program, r.semester, r.nim, r.courseCode)
          out.updated++
        } else out.unchanged++
      }
      db.exec('commit')
    } catch (e) {
      db.exec('rollback')
      throw e
    }
    return c.json({ program, ...out })
  })

  // Everything SIAKAD holds on one student of a program: every grade (all semesters) and the yudisium decision.
  app.get('/students/:nim', c => {
    const program = c.req.query('program')
    if (!program) return c.json({ error: 'program wajib' }, 400)
    const rows = db
      .prepare('select * from grades where program = ? and nim = ? order by semester, course_code')
      .all(program, c.req.param('nim'))
    if (!rows.length) return c.json({ error: 'mahasiswa tidak ditemukan' }, 404)
    const grad = db.prepare('select semester, gpa from graduations where program = ? and nim = ?').get(program, c.req.param('nim'))
    const student: Student = {
      nim: String(rows[0]?.nim),
      name: String(rows[0]?.name),
      program,
      grades: rows.map(r => {
        const { nim: _n, name: _m, ...g } = toGrade(r)
        return { semester: Number(r.semester), ...g }
      }),
      graduation: grad ? { semester: Number(grad.semester), gpa: String(grad.gpa) } : null,
      profile: profileOf(program, c.req.param('nim')) as Profile,
    }
    return c.json(student)
  })

  // Every student of a program with their profile (for the campus's student-card desk).
  app.get('/students', c => {
    const program = c.req.query('program')
    if (!program) return c.json({ error: 'program wajib' }, 400)
    const rows = db.prepare('select distinct nim, name from grades where program = ? order by nim').all(program)
    const students: StudentSummary[] = rows.flatMap(r => {
      const p = profileOf(program, String(r.nim))
      return p ? [{ nim: String(r.nim), name: String(r.name), program, ...p }] : []
    })
    return c.json({ program, students })
  })

  // Pas foto as SIAKAD stores it (here: a generated placeholder). The bytes are what the student card's photo hash covers.
  app.get('/students/:nim/photo', c => {
    const program = c.req.query('program')
    if (!program) return c.json({ error: 'program wajib' }, 400)
    const row = db.prepare('select name from grades where program = ? and nim = ? limit 1').get(program, c.req.param('nim'))
    if (!row) return c.json({ error: 'mahasiswa tidak ditemukan' }, 404)
    return c.body(placeholderPhoto(c.req.param('nim'), String(row.name)), 200, { 'content-type': 'image/svg+xml' })
  })

  // Academic status change (cuti, keluar, back to aktif). Lulus comes from the yudisium decision, not from here.
  app.post('/students/:nim/status', async c => {
    const b = (await c.req.json().catch(() => null)) as { program?: string; status?: string } | null
    if (!b?.program || !STORED_STATUSES.includes(b.status as (typeof STORED_STATUSES)[number]))
      return c.json({ error: `program dan status (${STORED_STATUSES.join(', ')}) wajib` }, 400)
    const res = db
      .prepare('update profiles set status = ? where program = ? and nim = ?')
      .run(b.status as string, b.program, c.req.param('nim'))
    if (res.changes === 0) return c.json({ error: 'mahasiswa tidak ditemukan' }, 404)
    return c.json({ nim: c.req.param('nim'), program: b.program, ...profileOf(b.program, c.req.param('nim')) })
  })

  // Yudisium: the student graduates in `semester`. GPA defaults to the credit-weighted GPA of every grade up to
  // that semester. It enters the next campus report of that semester as a YUDISIUM record.
  app.post('/graduations', async c => {
    const b = (await c.req.json().catch(() => null)) as { program?: string; semester?: number; nim?: string; gpa?: string | number } | null
    if (!b?.program || !Number.isInteger(b.semester) || !b.nim) return c.json({ error: 'program, semester, nim wajib' }, 400)
    const rows = db
      .prepare('select * from grades where program = ? and nim = ? and semester <= ?')
      .all(b.program, b.nim, b.semester as number)
      .map(toGrade)
    const inSemester = db
      .prepare('select 1 from grades where program = ? and nim = ? and semester = ?')
      .get(b.program, b.nim, b.semester as number)
    if (!inSemester) return c.json({ error: 'mahasiswa tidak punya nilai di semester ini' }, 404)
    if (db.prepare('select 1 from graduations where program = ? and nim = ?').get(b.program, b.nim))
      return c.json({ error: 'mahasiswa ini sudah diyudisium' }, 409)
    const gpa = b.gpa === undefined ? gpaOf(rows) : Number(b.gpa).toFixed(2)
    if (!(Number(gpa) >= 0 && Number(gpa) <= 4)) return c.json({ error: 'IPK harus 0.00–4.00' }, 400)
    db.prepare('insert into graduations values (?,?,?,?)').run(b.program, b.semester as number, b.nim, gpa)
    return c.json({ nim: b.nim, semester: b.semester as number, gpa } satisfies Graduation, 201)
  })

  return { app, close: () => db.close() }
}

export function configFromEnv(env = process.env): Config & { port: number; host: string } {
  let importTokens: Record<string, string> | undefined
  if (env.IMPORT_TOKENS?.trim()) {
    try {
      importTokens = JSON.parse(env.IMPORT_TOKENS) as Record<string, string>
    } catch {
      throw new Error('IMPORT_TOKENS harus JSON {"<kode prodi>": "<token>"}')
    }
  }
  return {
    dbPath: join(env.DATA_DIR ?? '.data', 'siakad.db'),
    importTokens,
    port: Number(env.PORT ?? 4101),
    host: env.HOST ?? '127.0.0.1',
  }
}

export function start(env = process.env) {
  const config = configFromEnv(env)
  const { app } = createApp(config)
  return serve({ fetch: app.fetch, port: config.port, hostname: config.host }, i =>
    console.log(`mock SIAKAD di http://${i.address}:${i.port}`),
  )
}
