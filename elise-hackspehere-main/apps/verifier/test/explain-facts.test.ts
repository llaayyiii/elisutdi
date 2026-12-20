// What leaves the browser for "Jelaskan hasil ini": the structured outcome only, accepted by the AI service's parser,
// and never a name, NIM, grade, amount, hash or link from the package.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { programIdOf } from '@elise/chain'
import {
  type CardVerification,
  type DiplomaPackage,
  type DiplomaVerification,
  type DocumentAssessment,
  type KwitansiPackage,
  type KwitansiVerification,
  parseExplainFacts,
} from '@elise/credentials'
import { cardFacts, diplomaFacts, documentFacts, gradeFacts, isoDay, kwitansiFacts } from '../src/lib/explain-facts.ts'

const KSA = programIdOf('KSA/S1-INFORMATIKA')
const CFG = { programs: [{ programId: KSA, campus: 'Kampus Simulasi A', prodi: 'S1 Informatika' }] }
const ZERO = `0x${'0'.repeat(64)}` as const
const PERSONAL = /Siti|Rahma|2305110002|3\.41|0x14dC|IF2202|2400000|did:ethr/i

const pkg = {
  v: 2,
  tokenId: 7,
  vc: {
    validFrom: '2026-02-03T04:05:06Z',
    issuer: { id: 'did:ethr:0x70997970C51812dc3A010C7d01b50e0d17dc79C8', name: 'Kampus Simulasi A' },
    credentialSubject: {
      id: 'did:ethr:0x14dC79964da2C08b23698B3D3cc7Ca32193d9955',
      name: 'Siti Rahma',
      achieved: { gpa: '3.41', courseCount: 5 },
      elise: { semesterId: 20251, programId: KSA, sources: [{}, {}] },
    },
  },
  disclosures: [{}],
} as unknown as DiplomaPackage
const diploma = (fail: string[] = [], anchored = true): DiplomaVerification => ({
  valid: fail.length === 0,
  outcome: fail.includes('notRevoked') ? 'revoked' : fail.length ? 'invalid' : anchored ? 'valid' : 'provisional',
  provisional: fail.length === 0 && !anchored,
  vcHash: ZERO,
  trail: { anchored: null, sealed: null },
  checks: ['found', 'issuer', 'credentialHash', 'notRevoked', 'disclosures'].map(id => ({
    id: id as never,
    status: fail.includes(id) ? 'fail' : 'ok',
    detail: `Siti Rahma 2305110002 ${id}`,
  })),
  disclosures: [{ index: 0, semesterId: 20251, courseCode: 'IF2202', title: 'Basis Data', ok: true }],
  hiddenCourses: 4,
})

const accepted = (f: unknown) => {
  const parsed = parseExplainFacts(JSON.parse(JSON.stringify(f)))
  assert.equal(typeof parsed, 'object', String(parsed))
  assert.doesNotMatch(JSON.stringify(f), PERSONAL)
}

test('diploma: outcome from the checks, issuer and date only when the signed content checks out; pending public proof', () => {
  const ok = diplomaFacts(CFG, pkg, diploma(), { state: 'checking' })
  accepted(ok)
  assert.equal(ok.outcome, 'valid')
  // not proven at the anchored block yet: explained as awaiting the anchor, in the warning tone
  const provisional = diplomaFacts(CFG, pkg, diploma([], false), { state: 'unavailable', reason: 'x' })
  accepted(provisional)
  assert.equal(provisional.outcome, 'provisional')
  assert.equal(ok.issuer, 'Kampus Simulasi A · S1 Informatika')
  assert.deepEqual(ok.dates, { issuedAt: '2026-02-03' })
  assert.deepEqual(ok.checks.at(-1), { id: 'anchored', status: 'pending' })

  const revoked = diplomaFacts(CFG, pkg, diploma(['notRevoked']), { state: 'unavailable', reason: 'x' })
  accepted(revoked)
  assert.equal(revoked.outcome, 'revoked')
  const forged = diplomaFacts(CFG, pkg, diploma(['credentialHash']), { state: 'unavailable', reason: 'x' })
  assert.equal(forged.outcome, 'invalid')
  assert.equal(forged.issuer, null, 'an unverified package does not name its issuer')
  assert.deepEqual(forged.dates, {})
})

test('grade, KTM, kwitansi and document facts pass the parser and carry no personal data', () => {
  accepted(
    gradeFacts(CFG, KSA, {
      outcome: 'revised',
      valid: false,
      provisional: false,
      trail: { anchored: null, sealed: null },
      leaf: ZERO,
      status: 'SELARAS',
      checks: [{ id: 'agreed', status: 'ok', detail: 'IF2202 B+' }],
    }),
  )
  const card: CardVerification = {
    outcome: 'dicabut',
    authentic: true,
    provisional: false,
    trail: { anchored: null, sealed: null },
    checks: [
      { id: 'found', status: 'ok', detail: 'KTM #3' },
      { id: 'state', status: 'fail', detail: 'Dicabut: Siti Rahma' },
    ],
    revealed: [{ field: 'nama', label: 'Nama', value: 'Siti Rahma' }],
    hidden: ['nim'],
    card: {
      programId: KSA,
      cardHash: ZERO,
      subject: ZERO,
      reasonHash: ZERO,
      holder: '0x14dC79964da2C08b23698B3D3cc7Ca32193d9955',
      issuer: '0x70997970C51812dc3A010C7d01b50e0d17dc79C8',
      semesterId: 20251,
      issuedAt: 1_770_000_000,
      validUntil: 1_790_000_000,
      revokedAt: 1_780_000_000,
      replacedBy: 0,
    },
  }
  const k = cardFacts(CFG, card)
  accepted(k)
  const pendingCard = cardFacts(CFG, { ...card, outcome: 'aktif', provisional: true })
  accepted(pendingCard)
  assert.equal(pendingCard.outcome, 'provisional')
  assert.equal(cardFacts(CFG, { ...card, outcome: 'aktif' }).outcome, 'aktif')
  assert.deepEqual(Object.keys(k.dates), ['issuedAt', 'validUntil', 'revokedAt'])
  assert.equal(k.dates.revokedAt, isoDay(1_780_000_000))

  const kw = { kind: 'pembayaran', name: 'Siti Rahma', payment: { program: 'KSA/S1-INFORMATIKA', nim: '2305110002', amount: 2400000 } }
  const kr: KwitansiVerification = {
    outcome: 'unbooked',
    genuine: true,
    provisional: false,
    trail: { anchored: null, sealed: null },
    key: ZERO,
    checks: [
      { id: 'bank', status: 'ok', detail: 'Rp 2.400.000', at: 1_770_000_000 },
      { id: 'campus', status: 'fail', detail: 'belum' },
    ],
  }
  const kf = kwitansiFacts(CFG, kw as unknown as KwitansiPackage, kr)
  accepted(kf)
  assert.equal(kf.issuer, 'Kampus Simulasi A · S1 Informatika')
  assert.deepEqual(Object.keys(kf.dates), ['paidAt'])

  const doc = (programs: string[], revoked = false): DocumentAssessment => ({
    outcome: programs.length ? (revoked ? 'revoked' : 'valid') : 'notFound',
    records: programs.map(p => ({
      programId: p as `0x${string}`,
      kind: 2,
      issuer: ZERO,
      recordedAt: 1_770_000_000,
      ref: ZERO,
      revoked,
      reasonHash: ZERO,
      kindLabel: 'SK yudisium',
      proven: true,
    })),
    active: revoked ? 0 : programs.length,
    multipleClaims: new Set(programs).size > 1,
    provisional: false,
    anchored: programs.length ? { status: 'ok', detail: 'proven at 3' } : null,
    sealed: null,
    trail: { anchored: null, sealed: null },
  })
  const none = documentFacts(CFG, doc([]))
  accepted(none)
  assert.deepEqual(none.checks, [{ id: 'recorded', status: 'fail' }])
  // a valid document awaiting the anchor, and its proof checks, pass the parser too
  const waiting = documentFacts(CFG, { ...doc([KSA]), provisional: true, anchored: { status: 'warn', detail: 'later' } })
  accepted(waiting)
  assert.equal(waiting.outcome, 'provisional')
  const two = documentFacts(CFG, doc([KSA, programIdOf('KSB/S1-SISTEM-INFORMASI')]))
  accepted(two)
  assert.equal(two.issuer, null)
  assert.ok(two.checks.some(c => c.id === 'singleIssuer' && c.status === 'warn'))
})
