import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Check, CheckId, CheckStatus, DiplomaPackage, DiplomaVerification } from '@elise/credentials'
import type { ProvenCredential } from '@elise/stateproof'
import { type AnchoredInput, diplomaClaimsVerified, diplomaSections, diplomaVerdict, gradeVerdict } from '../src/lib/explain.ts'

const ZERO = `0x${'0'.repeat(64)}` as const
const pkg = {
  v: 2,
  tokenId: 7,
  vc: {
    issuer: { id: 'did:ethr:0x70997970C51812dc3A010C7d01b50e0d17dc79C8', name: 'Kampus Simulasi A' },
    credentialSubject: {
      id: 'did:ethr:0x14dC79964da2C08b23698B3D3cc7Ca32193d9955',
      name: 'Siti Rahma',
      achieved: { gpa: '3.41', courseCount: 5 },
      elise: { semesterId: 20251, sources: [{}, {}] },
    },
  },
  disclosures: [{}, {}],
} as unknown as DiplomaPackage

const ALL: CheckId[] = [
  'found',
  'issuer',
  'issuerCurrent',
  'credentialHash',
  'notRevoked',
  'graduation',
  'gpa',
  'sources',
  'sourcesCurrent',
  'disclosures',
  'holder',
  'anchored',
]
function result(over: Partial<Record<CheckId, CheckStatus>> = {}, ids = ALL): DiplomaVerification {
  const checks: Check[] = ids.map(id => ({ id, status: over[id] ?? 'ok', detail: `detail ${id}` }))
  const valid = checks.every(c => c.status !== 'fail')
  const failed = (id: CheckId) => checks.some(c => c.id === id && c.status === 'fail')
  const provisional = valid && checks.find(c => c.id === 'anchored')?.status !== 'ok'
  return {
    valid,
    outcome: failed('found') ? 'notFound' : failed('notRevoked') ? 'revoked' : !valid ? 'invalid' : provisional ? 'provisional' : 'valid',
    provisional,
    vcHash: ZERO,
    checks,
    trail: { anchored: null, sealed: null },
    disclosures: [
      { index: 0, semesterId: 20242, courseCode: 'IF1102', title: 'Logika', ok: true },
      { index: 1, semesterId: 20251, courseCode: 'IF2202', title: 'Basis Data', ok: true },
    ],
    hiddenCourses: 3,
  }
}
const proven = (credentialHash: `0x${string}` = `0x${'1'.repeat(64)}`): ProvenCredential => ({
  state: 'proven',
  basis: 'anchored',
  blockNumber: 42n,
  blockHash: ZERO,
  timestamp: 0,
  seal: { state: 'notApplicable', reason: 'anvil' },
  owner: '0x14dc79964da2c08b23698b3d3cc7ca32193d9955',
  credentialHash,
  programId: ZERO,
  sourceRoot: ZERO,
  reasonHash: ZERO,
  subject: ZERO,
  issuer: '0x70997970c51812dc3a010c7d01b50e0d17dc79c8',
  semesterId: 20251,
  revoked: false,
})
const marks = (r: DiplomaVerification, a: AnchoredInput) => Object.fromEntries(diplomaSections(pkg, r, a).map(s => [s.key, s.mark]))

test('a genuine diploma: every section ok, the public-chain title names the block', () => {
  const r = result()
  const sections = diplomaSections(pkg, r, proven(), 'Kampus Simulasi A')
  assert.deepEqual(Object.fromEntries(sections.map(s => [s.key, s.mark])), {
    issuer: 'ok',
    recorded: 'ok',
    graduation: 'ok',
    sources: 'ok',
    holder: 'ok',
    disclosures: 'ok',
    anchored: 'ok',
  })
  const anchored = sections.find(s => s.key === 'anchored')!
  assert.equal(anchored.title, 'Proven from the public chain')
  assert.match(anchored.details.join(' '), /Consortium block #42/)
  assert.match(sections.find(s => s.key === 'graduation')!.text, /Odd 2025\/2026.*GPA of 3\.41/)
  assert.match(sections.find(s => s.key === 'disclosures')!.text, /^2 revealed grades/)
  assert.deepEqual(sections.find(s => s.key === 'recorded')!.details, ['detail found', 'detail credentialHash', 'detail notRevoked'])
  assert.deepEqual(diplomaVerdict(r, sections), { tone: 'ok', title: 'This diploma is genuine and valid', subtitle: 'All checks passed.' })
  // the same in Indonesian
  const id = diplomaSections(pkg, r, proven(), 'Kampus Simulasi A', 'id')
  assert.equal(id.find(s => s.key === 'anchored')!.title, 'Terbukti dari jaringan publik')
  assert.match(id.find(s => s.key === 'anchored')!.details.join(' '), /Blok konsorsium #42/)
  assert.match(id.find(s => s.key === 'graduation')!.text, /Ganjil 2025\/2026.*IPK 3,41/)
  assert.match(id.find(s => s.key === 'disclosures')!.text, /^2 nilai yang dibuka/)
  assert.deepEqual(diplomaVerdict(r, id, 'id'), { tone: 'ok', title: 'Ijazah ini asli dan berlaku', subtitle: 'Semua pemeriksaan lolos.' })
})

test('while the public proof runs, the section is pending and the verdict says so', () => {
  const r = result(
    {},
    ALL.filter(id => id !== 'anchored'),
  )
  const sections = diplomaSections(pkg, r, { state: 'checking' })
  assert.equal(sections.find(s => s.key === 'anchored')!.mark, 'pending')
  assert.deepEqual(diplomaVerdict(r, sections), {
    tone: 'warn',
    title: 'Verified — awaiting anchor',
    subtitle: 'The proof from the public chain is being checked.',
  })
})

test('not proven at the anchored block (not yet covered, or the proof is unavailable): provisional, never plain verified', () => {
  for (const anchored of [proven(ZERO), { state: 'unavailable', reason: 'RPC mati' } as const]) {
    const r = result({ anchored: 'warn' })
    const v = diplomaVerdict(r, diplomaSections(pkg, r, anchored))
    assert.equal(v.tone, 'warn')
    assert.equal(v.title, 'Verified — awaiting anchor')
    assert.match(v.subtitle, /not yet proven on the public chain/)
    const id = diplomaVerdict(r, diplomaSections(pkg, r, anchored, undefined, 'id'), 'id')
    assert.equal(id.title, 'Terverifikasi — menunggu anchor')
  }
})

test('warnings: rotated key, revised source, not yet anchored', () => {
  const r = result({ issuerCurrent: 'warn', sourcesCurrent: 'warn', anchored: 'warn' })
  const sections = diplomaSections(pkg, r, proven(ZERO))
  assert.deepEqual(
    sections.filter(s => s.mark === 'warn').map(s => s.key),
    ['issuer', 'sources', 'anchored'],
  )
  assert.match(sections.find(s => s.key === 'issuer')!.text, /has been replaced/)
  assert.match(sections.find(s => s.key === 'anchored')!.text, /after the last copy/)
  assert.match(sections.find(s => s.key === 'anchored')!.details.join(' '), /#42/)
  // not yet anchored: the headline waits for the anchor, whatever the other notes
  assert.equal(diplomaVerdict(r, sections).title, 'Verified — awaiting anchor')
  const two = result({ issuerCurrent: 'warn', sourcesCurrent: 'warn' })
  assert.equal(diplomaVerdict(two, diplomaSections(pkg, two, proven())).subtitle, '2 notes need attention.')
  assert.equal(diplomaVerdict(two, diplomaSections(pkg, two, proven(), undefined, 'id'), 'id').subtitle, '2 catatan perlu diperhatikan.')
  const one = result({ issuerCurrent: 'warn' })
  assert.equal(diplomaVerdict(one, diplomaSections(pkg, one, proven())).subtitle, '1 note needs attention.')
  assert.equal(marks(result({ anchored: 'warn' }), { state: 'unavailable', reason: 'RPC mati' }).anchored, 'warn')
})

test('failures pick the matching explanation and verdict', () => {
  let r = result({ notRevoked: 'fail' })
  let sections = diplomaSections(pkg, r, proven())
  assert.match(sections.find(s => s.key === 'recorded')!.text, /revoked/)
  assert.equal(diplomaVerdict(r, sections).title, 'This diploma has been revoked')

  r = result({ credentialHash: 'fail', issuer: 'fail', gpa: 'fail', anchored: 'fail' })
  sections = diplomaSections(pkg, r, proven())
  assert.match(sections.find(s => s.key === 'recorded')!.text, /changed/)
  assert.match(sections.find(s => s.key === 'graduation')!.text, /^The GPA on the diploma does not match/)
  assert.equal(sections.find(s => s.key === 'anchored')!.title, 'Differs from the public chain')
  assert.equal(diplomaVerdict(r, sections).title, 'This diploma did not pass the check')

  assert.equal(marks(result({ disclosures: 'fail' }), proven()).disclosures, 'fail')
})

test('the holder section names only the on-chain wallet, never a field from the link', () => {
  for (const r of [result(), result({ issuer: 'fail', credentialHash: 'fail' }), result({ holder: 'fail' })]) {
    const holder = diplomaSections(pkg, r, proven()).find(s => s.key === 'holder')!
    assert.doesNotMatch(holder.text, /Siti/)
    assert.doesNotMatch(holder.title, /Siti/)
    assert.doesNotMatch(holder.details.join(' '), /Siti/)
  }
  assert.match(
    diplomaSections(pkg, result(), proven())
      .find(s => s.key === 'holder')!
      .details.join(' '),
    /did:ethr:0x14dC79964da2C08b23698B3D3cc7Ca32193d9955/,
  )
})

test('a forged diploma (signature or content hash fails): its claims are not presented as passed', () => {
  assert.equal(diplomaClaimsVerified(result()), true)
  for (const failed of ['issuer', 'credentialHash', 'found', 'anchored'] as const)
    assert.equal(diplomaClaimsVerified(result({ [failed]: 'fail' })), false, failed)
  assert.equal(diplomaClaimsVerified(result({ disclosures: 'fail', holder: 'fail' })), true)

  // the GPA and the revealed courses matched the forged content only: amber, and the text says so
  const sections = diplomaSections(pkg, result({ issuer: 'fail', credentialHash: 'fail' }), proven())
  const by = Object.fromEntries(sections.map(s => [s.key, s]))
  assert.equal(by.graduation!.mark, 'warn')
  assert.doesNotMatch(by.graduation!.text, /GPA of 3\.41 matches/)
  assert.match(by.graduation!.text, /not verified/)
  assert.equal(by.disclosures!.mark, 'warn')
  assert.match(by.disclosures!.text, /not proven to be signed by the campus/)
  assert.equal(by.holder!.mark, 'ok') // the token's holder is a chain fact
  assert.equal(
    sections.filter(s => s.mark === 'ok').some(s => /Siti/.test(s.text)),
    false,
  )
})

test('a token that does not exist: only the recorded section is checked, no public-chain section', () => {
  const r = result({ found: 'fail' }, ['found'])
  const sections = diplomaSections(pkg, r, { state: 'checking' })
  assert.equal(sections.find(s => s.key === 'recorded')!.mark, 'fail')
  assert.ok(sections.filter(s => s.key !== 'recorded').every(s => s.mark === 'skip'))
  assert.equal(
    sections.some(s => s.key === 'anchored'),
    false,
  )
  assert.equal(diplomaVerdict(r, sections).title, 'This diploma was not found')
})

test('grade verdicts', () => {
  assert.equal(gradeVerdict('valid').tone, 'ok')
  assert.equal(gradeVerdict('revised').title, 'This grade has been revised')
  assert.equal(gradeVerdict('reported').title, 'This grade is not verified')
  assert.equal(gradeVerdict('revised', 'id').title, 'Nilai ini sudah direvisi')
  assert.equal(gradeVerdict('reported', 'id').title, 'Nilai ini belum terverifikasi')
  assert.equal(gradeVerdict('unknown').tone, 'fail')
})
