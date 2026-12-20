import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createApp, gpaOf, letterFor, PREVIOUS_SEMESTER, SEMESTER } from '../src/index.ts'

const q = `program=${encodeURIComponent('KSA/S1-INFORMATIKA')}&semester=${SEMESTER}`

test('seeded: two programs, five students, one graduate', async () => {
  const { app, close } = createApp({ dbPath: ':memory:' })
  const a = await (await app.request(`/grades?${q}`)).json()
  const b = await (await app.request(`/grades?program=${encodeURIComponent('KSB/S1-SISTEM-INFORMASI')}&semester=${SEMESTER}`)).json()
  assert.equal(new Set([...a.grades, ...b.grades].map((g: { nim: string }) => g.nim)).size, 5)
  assert.equal(a.grades.length, 9)
  const y = await (await app.request(`/graduations?${q}`)).json()
  assert.deepEqual(y.graduations, [{ nim: '2305110001', semester: SEMESTER, gpa: '3.90' }])
  close()
})

test('a grade edit bumps the version and recomputes the letter', async () => {
  const { app, close } = createApp({ dbPath: ':memory:' })
  const body = { program: 'KSA/S1-INFORMATIKA', semester: SEMESTER, nim: '2305110003', courseCode: 'IF2202', score: 71 }
  const res = await app.request('/grades', { method: 'POST', body: JSON.stringify(body) })
  assert.equal(res.status, 200)
  assert.deepEqual(await res.json(), {
    nim: '2305110003',
    name: 'Dimas Pratama',
    courseCode: 'IF2202',
    courseName: 'Basis Data',
    credits: 3,
    letter: 'B',
    score: '71.00',
    version: 2,
  })
  const missing = await app.request('/grades', { method: 'POST', body: JSON.stringify({ ...body, nim: 'X' }) })
  assert.equal(missing.status, 404)
  assert.equal((await app.request('/grades', { method: 'POST', body: JSON.stringify({ ...body, score: 101 }) })).status, 400)
  close()
})

test('letterFor maps scores to letter grades', () => {
  assert.deepEqual([85, 84.99, 60, 39.99].map(letterFor), ['A', 'A-', 'C+', 'E'])
})

test('student record: every semester plus the yudisium decision', async () => {
  const { app, close } = createApp({ dbPath: ':memory:' })
  const res = await app.request(`/students/2305110001?program=${encodeURIComponent('KSA/S1-INFORMATIKA')}`)
  const s = await res.json()
  assert.equal(s.name, 'Ahmad Fauzi')
  assert.deepEqual([...new Set(s.grades.map((g: { semester: number }) => g.semester))], [PREVIOUS_SEMESTER, SEMESTER])
  assert.equal(s.grades.length, 5)
  assert.deepEqual(s.grades[0], {
    semester: PREVIOUS_SEMESTER,
    courseCode: 'IF1101',
    courseName: 'Algoritma dan Pemrograman',
    credits: 3,
    letter: 'A',
    score: '90.00',
    version: 1,
  })
  assert.deepEqual(s.graduation, { semester: SEMESTER, gpa: '3.90' })
  assert.equal((await app.request(`/students/2305110001?program=${encodeURIComponent('KSB/S1-SISTEM-INFORMASI')}`)).status, 404)
  assert.equal((await app.request('/students/2305110001')).status, 400)
  close()
})

test('yudisium: GPA from every grade up to the semester; once per student', async () => {
  const { app, close } = createApp({ dbPath: ':memory:' })
  const post = (body: object) => app.request('/graduations', { method: 'POST', body: JSON.stringify(body) })
  const body = { program: 'KSA/S1-INFORMATIKA', semester: SEMESTER, nim: '2305110002' }
  const res = await post(body)
  assert.equal(res.status, 201)
  const student = await (await app.request(`/students/2305110002?program=${encodeURIComponent(body.program)}`)).json()
  assert.deepEqual(await res.json(), { nim: body.nim, semester: SEMESTER, gpa: gpaOf(student.grades) })
  assert.deepEqual(student.graduation, { semester: SEMESTER, gpa: gpaOf(student.grades) })
  assert.equal((await post(body)).status, 409)
  assert.equal((await post({ ...body, nim: '2305110003', semester: 20231 })).status, 404)
  assert.equal((await post({ ...body, nim: '2305110003', gpa: 4.5 })).status, 400)
  const q = `program=${encodeURIComponent(body.program)}&semester=${SEMESTER}`
  assert.deepEqual(
    (await (await app.request(`/graduations?${q}`)).json()).graduations.map((g: { nim: string }) => g.nim),
    ['2305110001', '2305110002'],
  )
  close()
})

test('gpaOf weights letter points by credits', () => {
  assert.equal(
    gpaOf([
      { letter: 'A', credits: 3 },
      { letter: 'B', credits: 1 },
    ]),
    '3.75',
  )
  assert.equal(gpaOf([]), '0.00')
})

test('profiles: campus e-mail, program data, intake year; lulus after yudisium, keluar by status change', async () => {
  const { app, close } = createApp({ dbPath: ':memory:' })
  const ksa = encodeURIComponent('KSA/S1-INFORMATIKA')
  const list = await (await app.request(`/students?program=${ksa}`)).json()
  assert.deepEqual(
    list.students.map((s: { nim: string; status: string }) => [s.nim, s.status]),
    [
      ['2305110001', 'lulus'],
      ['2305110002', 'aktif'],
      ['2305110003', 'aktif'],
    ],
  )
  assert.deepEqual(list.students[2], {
    nim: '2305110003',
    name: 'Dimas Pratama',
    program: 'KSA/S1-INFORMATIKA',
    email: 'dimas.pratama@mhs.kampus-a.example',
    prodi: 'Informatika',
    fakultas: 'Fakultas Ilmu Komputer',
    jenjang: 'S1',
    angkatan: '2023',
    status: 'aktif',
  })
  const one = await (await app.request(`/students/2305110003?program=${ksa}`)).json()
  assert.equal(one.profile.email, 'dimas.pratama@mhs.kampus-a.example')

  const set = (status: string) =>
    app.request('/students/2305110003/status', { method: 'POST', body: JSON.stringify({ program: 'KSA/S1-INFORMATIKA', status }) })
  assert.equal((await (await set('cuti')).json()).status, 'cuti')
  assert.equal((await (await set('keluar')).json()).status, 'keluar')
  assert.equal((await set('lulus')).status, 400, 'lulus only comes from a yudisium')
  assert.equal(
    (
      await app.request('/students/2399999999/status', {
        method: 'POST',
        body: JSON.stringify({ program: 'KSA/S1-INFORMATIKA', status: 'cuti' }),
      })
    ).status,
    404,
  )
  assert.equal((await app.request('/students')).status, 400)
  close()
})

test('pas foto: a deterministic placeholder per student, never a real photo', async () => {
  const { app, close } = createApp({ dbPath: ':memory:' })
  const ksa = encodeURIComponent('KSA/S1-INFORMATIKA')
  const a = await app.request(`/students/2305110003/photo?program=${ksa}`)
  assert.equal(a.status, 200)
  assert.equal(a.headers.get('content-type'), 'image/svg+xml')
  const svg = await a.text()
  assert.match(svg, /^<svg [^>]*viewBox="0 0 300 400"/)
  assert.match(svg, />DP<\/text>/)
  assert.equal(await (await app.request(`/students/2305110003/photo?program=${ksa}`)).text(), svg, 'same bytes every time')
  assert.notEqual(await (await app.request(`/students/2305110002/photo?program=${ksa}`)).text(), svg)
  assert.equal((await app.request(`/students/2307120001/photo?program=${ksa}`)).status, 404)
  close()
})

test('bulk import: token per program, all-or-nothing, new rows v1, changed rows bump the version', async () => {
  const KSA = 'KSA/S1-INFORMATIKA'
  const { app, close } = createApp({ dbPath: ':memory:', importTokens: { [KSA]: 'token-impor-ksa' } })
  const post = (body: unknown, token: string | null = 'token-impor-ksa') =>
    app.request('/grades/import', {
      method: 'POST',
      headers: token ? { authorization: `Bearer ${token}` } : {},
      body: JSON.stringify(body),
    })
  const fresh = {
    semester: 20252,
    nim: '2305110002',
    courseCode: 'IF3301',
    courseName: 'Kecerdasan Buatan',
    credits: 3,
    letter: 'A-',
    score: 82,
  }
  const changed = {
    semester: SEMESTER,
    nim: '2305110003',
    courseCode: 'IF2202',
    courseName: 'Basis Data',
    credits: 3,
    letter: 'B',
    score: 71,
  }
  const same = {
    semester: SEMESTER,
    nim: '2305110001',
    courseCode: 'IF2201',
    courseName: 'Struktur Data',
    credits: 3,
    letter: 'A',
    score: 88,
  }

  assert.equal((await post({ program: KSA, rows: [fresh] }, null)).status, 401)
  assert.equal((await post({ program: KSA, rows: [fresh] }, 'salah')).status, 401)
  // a program without a token can't import, even with another program's token
  assert.equal((await post({ program: 'KSB/S1-SISTEM-INFORMASI', rows: [fresh] })).status, 401)

  // one bad row stops the whole batch
  const bad = await post({ program: KSA, rows: [fresh, { ...changed, letter: 'A' }, { ...fresh, nim: '2307120001' }] })
  assert.equal(bad.status, 400)
  const errs = (await bad.json()).errors as { index: number; error: string }[]
  assert.deepEqual(
    errs.map(e => e.index),
    [1, 2],
  )
  assert.match(errs[0]?.error ?? '', /tidak sesuai skor/)
  assert.match(errs[1]?.error ?? '', /bukan mahasiswa prodi ini/)
  assert.equal((await (await app.request(`/grades?program=${encodeURIComponent(KSA)}&semester=20252`)).json()).grades.length, 0)
  // a known course must keep its name and credits
  const renamed = await post({ program: KSA, rows: [{ ...changed, courseName: 'Basis Data Lanjut' }] })
  assert.match(JSON.stringify(await renamed.json()), /IF2202 di SIAKAD: Basis Data, 3 SKS/)

  const ok = await post({ program: KSA, rows: [fresh, changed, same] })
  assert.equal(ok.status, 200)
  assert.deepEqual(await ok.json(), { program: KSA, inserted: 1, updated: 1, unchanged: 1 })
  const now = (await (await app.request(`/grades?${q}`)).json()).grades as {
    nim: string
    courseCode: string
    version: number
    score: string
  }[]
  assert.deepEqual(
    now
      .filter(g => (g.nim === '2305110003' && g.courseCode === 'IF2202') || (g.nim === '2305110001' && g.courseCode === 'IF2201'))
      .map(g => [g.score, g.version]),
    [
      ['88.00', 1],
      ['71.00', 2],
    ],
  )
  const added = (await (await app.request(`/grades?program=${encodeURIComponent(KSA)}&semester=20252`)).json()).grades
  assert.equal(added[0].name, 'Siti Rahmawati')
  assert.equal(added[0].version, 1)
  close()
})
