import assert from 'node:assert/strict'
import { test } from 'node:test'
import { buildTree, CONTEXT_COURSE, canonical, contextSalt, isCourseRecord, nimHash, YUDISIUM } from '@elise/hashing'
import { reasonHashOf } from '../src/index.ts'
import { buildSnapshot } from '../src/snapshot.ts'
import { openStore } from '../src/store.ts'

const P = 'KSA/S1-INFORMATIKA'
const grades = [
  { nim: '2305110001', courseCode: 'IF2201', credits: 3, letter: 'A', score: '88.00', version: 1 },
  { nim: '2305110001', courseCode: 'IF2202', credits: 3, letter: 'A', score: '91.50', version: 1 },
  { nim: '2305110002', courseCode: 'IF2201', credits: 3, letter: 'B+', score: '76.00', version: 1 },
]
const graduations = [{ nim: '2305110001', semester: 20251, gpa: '3.90' }]

test('snapshot: grades plus one YUDISIUM record per graduate, sharing the student salt', () => {
  const store = openStore(':memory:')
  const records = buildSnapshot(grades, graduations, nim => store.saltFor(P, 20251, nim))
  assert.equal(records.length, 4 + 2 * 2)
  const y = records.find(r => r.courseCode === YUDISIUM)
  assert.equal(y?.score, '3.90')
  assert.equal(y?.salt, records[0]?.salt)
  assert.notEqual(records[0]?.salt, records[2]?.salt)
  assert.throws(() => buildSnapshot(grades, [{ nim: 'X', semester: 20251, gpa: '3.00' }], () => '0x00'), /tanpa nilai/)
  store.close()
})

test('snapshot: every student gets a KTM and a scholarship record, each salted for its context only', () => {
  const store = openStore(':memory:')
  const salt = (nim: string) => store.saltFor(P, 20251, nim)
  const records = buildSnapshot(grades, graduations, salt)
  for (const nim of ['2305110001', '2305110002']) {
    const course = canonical(records.find(r => r.nim === nim && isCourseRecord(r)) as (typeof records)[number])[0]
    for (const ctx of ['card', 'fund'] as const) {
      const r = records.find(x => x.nim === nim && x.courseCode === CONTEXT_COURSE[ctx])
      assert.ok(r, `${nim} ${ctx}`)
      assert.equal(r.salt, contextSalt(salt(nim), ctx))
      assert.equal(canonical(r)[0], nimHash(nim, contextSalt(salt(nim), ctx)))
      assert.notEqual(canonical(r)[0], course, 'never the NIM hash of the grade leaves')
      assert.equal(r.credits, 0)
    }
  }
  store.close()
})

test('salts: one per student per semester, reused across revisions', () => {
  const store = openStore(':memory:')
  const salt = (nim: string, sem = 20251) => store.saltFor(P, sem, nim)
  const before = buildSnapshot(grades, graduations, n => salt(n))
  // SIAKAD edit: one grade changes, version bumps
  const edited = grades.map((g, i) => (i === 2 ? { ...g, score: '81.00', letter: 'A-', version: 2 } : g))
  const after = buildSnapshot(edited, graduations, n => salt(n))
  assert.deepEqual(
    after.map(r => r.salt),
    before.map(r => r.salt),
  )
  // only the edited leaf differs, so the root changes and the other students' proofs keep their leaves
  const [a, b] = [before.map(canonical), after.map(canonical)]
  assert.deepEqual(a.filter((l, i) => JSON.stringify(l) !== JSON.stringify(b[i])).length, 1)
  assert.notEqual(buildTree(before).root, buildTree(after).root)
  assert.equal(buildTree(before).root, buildTree(buildSnapshot(grades, graduations, n => salt(n))).root)
  // another semester or program → a different salt
  assert.notEqual(salt('2305110001', 20252), salt('2305110001'))
  assert.notEqual(store.saltFor('KSB/S1-SISTEM-INFORMASI', 20251, '2305110001'), salt('2305110001'))
  store.close()
})

test('report rows keep the reveal data and are listed newest first, failed hidden', () => {
  const store = openStore(':memory:')
  const base = {
    program: P,
    semester: 20251,
    root: '0x01',
    count: 3,
    reason: '',
    reason_hash: '0x00',
    feeder_id: 1,
    records: '[]',
    seal: '0x02',
    seal_salt: '0x03',
  } as const
  const a = store.addReport(base)
  store.setState(a, 'committed', { commit_tx: '0xaa' })
  const b = store.addReport({ ...base, root: '0x04' })
  store.setState(b, 'failed', { error: 'NotProgramIssuer' })
  assert.deepEqual(
    store.reports(P, 20251).map(r => r.id),
    [a],
  )
  assert.deepEqual(
    store.reports(P, 20251, true).map(r => r.id),
    [b, a],
  )
  assert.deepEqual(
    store.pending(P).map(r => [r.id, r.state, r.seal_salt, r.commit_tx]),
    [[a, 'committed', '0x03', '0xaa']],
  )
  assert.equal(store.get(b)?.error, 'NotProgramIssuer')
  store.close()
})

test('reason hash: zero for no reason, keccak of the text otherwise', () => {
  assert.equal(reasonHashOf(''), `0x${'0'.repeat(64)}`)
  assert.equal(reasonHashOf('abc'), '0x4e03657aea45a94fc7d47ba826c8d667c0d1e6e33a64a036ec44f58fa12d6c45')
})
