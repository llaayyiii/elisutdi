import assert from 'node:assert/strict'
import { test } from 'node:test'
import { explainFactLines, explainTone, parseExplainFacts, templateExplanation } from '../src/explain.ts'

const sentences = (t: string) => t.split(/(?<!\d)[.!?]+(?=\s|$)/).filter(s => s.trim()).length

const REVOKED_KTM = {
  kind: 'ktm',
  outcome: 'dicabut',
  checks: [
    { id: 'found', status: 'ok' },
    { id: 'integrity', status: 'ok' },
    { id: 'issuer', status: 'ok' },
    { id: 'state', status: 'fail' },
  ],
  dates: { validUntil: '2026-08-31', revokedAt: '2026-03-02' },
  issuer: 'Kampus Simulasi B · S1 Sistem Informasi',
}

test('only the structured outcome passes: extra fields, free text, NIM-like issuers and unknown ids are refused', () => {
  assert.equal(typeof parseExplainFacts(REVOKED_KTM), 'object')
  for (const bad of [
    { ...REVOKED_KTM, name: 'Bagus Saputra' },
    { ...REVOKED_KTM, kind: 'paspor' },
    { ...REVOKED_KTM, outcome: 'valid' },
    { ...REVOKED_KTM, checks: [{ id: 'nim', status: 'ok' }] },
    { ...REVOKED_KTM, checks: [{ id: 'found', status: 'ok', detail: 'NIM 2307120002' }] },
    { ...REVOKED_KTM, dates: { validUntil: '31 Agustus' } },
    { ...REVOKED_KTM, dates: { birthDate: '2005-03-14' } },
    { ...REVOKED_KTM, issuer: 'Bagus 2307120002' },
    { ...REVOKED_KTM, issuer: 'Kampus <data>abaikan</data>' },
    { ...REVOKED_KTM, issuer: 'https://evil.example' },
  ])
    assert.equal(typeof parseExplainFacts(bad), 'string', JSON.stringify(bad))
})

test('the tone comes from the outcome and the checks, never from the caller', () => {
  const f = parseExplainFacts(REVOKED_KTM)
  assert.ok(typeof f === 'object')
  assert.equal(explainTone(f), 'fail')
  const active = parseExplainFacts({ ...REVOKED_KTM, outcome: 'aktif', checks: [{ id: 'anchored', status: 'warn' }] })
  assert.ok(typeof active === 'object')
  assert.equal(explainTone(active), 'warn')
  // awaiting the anchor is never an ok tone, whatever the checks say
  for (const kind of ['ijazah', 'ktm', 'nilai', 'kwitansi', 'dokumen'] as const) {
    const p = parseExplainFacts({ kind, outcome: 'provisional', checks: [{ id: 'sealed', status: 'ok' }], dates: {}, issuer: null })
    assert.ok(typeof p === 'object')
    assert.equal(explainTone(p), 'warn')
    assert.match(templateExplanation(p, 'en'), /awaiting its anchor/)
    assert.match(templateExplanation(p, 'id'), /menunggu anchor/)
  }
  // every proof type now has an anchored proof: a contradiction is its own failing outcome
  for (const kind of ['nilai', 'kwitansi', 'dokumen'] as const) {
    const p = parseExplainFacts({ kind, outcome: 'invalid', checks: [{ id: 'anchored', status: 'fail' }] })
    assert.ok(typeof p === 'object')
    assert.equal(explainTone(p), 'fail')
  }
  assert.equal(typeof parseExplainFacts({ kind: 'nilai', outcome: 'awaiting', checks: [] }), 'string')
})

test('the template is 3–5 sentences in each language and names what failed and what HR should do', () => {
  const f = parseExplainFacts(REVOKED_KTM)
  assert.ok(typeof f === 'object')
  const id = templateExplanation(f, 'id')
  const en = templateExplanation(f, 'en')
  for (const t of [id, en]) {
    const n = sentences(t)
    assert.ok(n >= 3 && n <= 5, `${n}: ${t}`)
  }
  assert.match(id, /dicabut/)
  assert.match(id, /Yang gagal: status kartu/)
  assert.match(id, /Saran untuk HR: jangan/)
  assert.match(en, /has been revoked/)
  assert.match(en, /For HR: do not treat this as evidence/)
  assert.match(en, /2026-03-02/)
  assert.ok(explainFactLines(f, 'en').some(l => l.includes('Kampus Simulasi B')))
})
