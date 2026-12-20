import assert from 'node:assert/strict'
import { test } from 'node:test'
import { contextRecord, type GradeRecord } from '@elise/hashing'
import { acknowledgement, decide, type ProgramView, REASONS } from '../src/eligibility.ts'

const SALT = `0x${'11'.repeat(32)}` as const
const rec = (nim: string): GradeRecord => ({ nim, salt: SALT, courseCode: 'IF1', credits: 3, letterGrade: 'A', score: 90, version: 1 })
const view = (program: string, status: ProgramView['status'], agreed: string[] | null, latest: string[] | null): ProgramView => ({
  program,
  status,
  // a campus report: the grade plus the student's reserved scholarship record
  agreed: agreed?.flatMap(n => [rec(n), contextRecord(n, SALT, 'fund')]) ?? null,
  latest: latest?.map(rec) ?? null,
})

test('LULUS only from the agreed report of a SELARAS program', () => {
  const vs = [
    view('A', 'SELARAS', ['1', '2'], ['1', '2', '3']),
    view('B', 'SELISIH', ['4'], ['4']),
    view('C', 'MENUNGGU', null, ['5']),
    view('X', null, null, ['6']),
  ]
  const ok = decide(' 1 ', vs)
  assert.equal(ok.result, 'LULUS')
  assert.equal(ok.program, 'A')
  assert.equal(ok.record?.nim, '1')
  assert.equal(ok.record?.courseCode, '@DANA', 'the scholarship record, never a grade leaf')
  assert.deepEqual([decide('9', vs).result, decide('9', vs).reason], ['DITAHAN', REASONS.notReported])
  assert.equal(decide('3', vs).reason, REASONS.notAgreed)
  assert.equal(decide('4', vs).reason, REASONS.discrepancy('B'))
  assert.equal(decide('5', vs).reason, REASONS.pending('C'))
  assert.equal(decide('6', vs).reason, REASONS.unregistered)
  assert.equal(decide('4', vs).record, null)
  // an agreed report without the scholarship record (made before it existed) holds instead of using a grade leaf
  const old = decide('1', [{ program: 'A', status: 'SELARAS', agreed: [rec('1')], latest: [rec('1')] }])
  assert.deepEqual([old.result, old.reason, old.record], ['DITAHAN', REASONS.noFundRecord, null])
})

test('acknowledgement: pending until the deadline, then overdue; final states kept', () => {
  assert.deepEqual(acknowledgement('SETTLED', 100, 150, 100), { status: 'PENDING', dueAt: 200 })
  assert.deepEqual(acknowledgement('SETTLED', 100, 201, 100), { status: 'OVERDUE', dueAt: 200 })
  assert.equal(acknowledgement('ACKNOWLEDGED', 100, 999, 100).status, 'ACKNOWLEDGED')
  assert.equal(acknowledgement('DISPUTED', 100, 999, 100).status, 'DISPUTED')
  assert.equal(acknowledgement('AUTHORIZED', 0, 999, 100).status, null)
})
