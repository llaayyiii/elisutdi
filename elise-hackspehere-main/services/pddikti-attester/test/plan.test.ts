import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Hex } from 'viem'
import { latestPerSemester, nextStep, reasonFor } from '../src/plan.ts'
import { openStore } from '../src/store.ts'

const Z = `0x${'0'.repeat(64)}` as Hex
const h = (n: number) => `0x${n.toString(16).padStart(64, '0')}` as Hex
const sub = (id: number, program: string, semester = 20251) => ({ id, program, semester, count: 1, submitted_at: '' })

test('only the latest submission per program/semester is attested', () => {
  const { latest, superseded } = latestPerSemester([sub(1, 'A'), sub(2, 'B'), sub(3, 'A'), sub(4, 'A', 20252)])
  assert.deepEqual(
    latest.map(s => s.id),
    [2, 3, 4],
  )
  assert.deepEqual(superseded, [1])
})

test('nextStep follows the on-chain round', () => {
  const round = { issuerSeal: h(1), authoritySeal: Z, issuerRevealed: false, authorityRevealed: false }
  assert.equal(nextStep({ ...round, issuerSeal: Z }, undefined), 'wait-campus')
  assert.equal(nextStep(round, undefined), 'attest')
  assert.equal(nextStep({ ...round, authoritySeal: h(2), authorityRevealed: true }, undefined), 'done')
  // our seal is in this round but unrevealed (crash between attestRoot and reveal)
  assert.equal(nextStep({ ...round, authoritySeal: h(2) }, { issuer_seal: h(1), seal: h(2) }), 'reveal')
  // a seal we can't open (lost salt) or from an older round → seal again
  assert.equal(nextStep({ ...round, authoritySeal: h(2) }, undefined), 'attest')
  assert.equal(nextStep({ ...round, issuerSeal: h(3) }, { issuer_seal: h(1), seal: h(2) }), 'attest')
  // the campus revealed: our seal is final, an unopenable one can't be replaced until the next campus round
  assert.equal(nextStep({ ...round, authoritySeal: h(2), issuerRevealed: true }, undefined), 'locked')
  assert.equal(nextStep({ ...round, authoritySeal: h(2), issuerRevealed: true }, { issuer_seal: h(1), seal: h(2) }), 'reveal')
})

test('the reason names the Feeder submission', () => {
  assert.equal(reasonFor(7), 'Pemeriksaan kiriman Neo Feeder #7')
})

test('store: newest unrevealed seal is the pending one', () => {
  const s = openStore(':memory:')
  const base = {
    feeder_id: 1,
    program: 'A',
    semester: 20251,
    issuer_seal: h(1),
    root: h(5),
    count: 3,
    salt: h(6),
    seal: h(7),
    reason: reasonFor(1),
  }
  const a = s.add(base)
  s.setState(a, 'sealed', { attest_tx: h(8) })
  assert.equal(s.pending('A', 20251)?.id, a)
  s.setState(a, 'revealed', { reveal_tx: h(9) })
  assert.equal(s.pending('A', 20251), undefined)
  assert.deepEqual([s.get(a)?.attest_tx, s.get(a)?.reveal_tx], [h(8), h(9)])
  s.close()
})
