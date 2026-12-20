import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { test } from 'node:test'
import { CARD_FIELDS, type CardPackage, encodeCardPackage, encodeGradePackage } from '@elise/credentials'
import { signServiceToken, type TokenSubject, VERIFY_API_AUDIENCE } from '@elise/service-auth'
import {
  cardDisclosed,
  cleanFlag,
  cleanPurpose,
  createApp,
  type detect,
  diplomaDisclosed,
  openAccessLog,
  parseCredentials,
  type VerifyResult,
} from '../src/index.ts'

const SECRET = 'rahasia-layanan-verify-api-untuk-uji-akses-01'
const token = (s: TokenSubject) => `Bearer ${signServiceToken(SECRET, { ...s, aud: VERIFY_API_AUDIENCE })}`
const SUPERADMIN = token({ sub: 'superadmin', role: 'pemerintah', perms: ['superadmin'] })
const LLDIKTI = token({ sub: 'lldikti', role: 'pemerintah' })
const SITI = token({ sub: '2305110002', role: 'mahasiswa', program: 'KSA/S1-INFORMATIKA', nim: '2305110002' })
const DIMAS = token({ sub: '2305110003', role: 'mahasiswa', program: 'KSA/S1-INFORMATIKA', nim: '2305110003' })
const ADMIN = token({ sub: 'admin.ksa', role: 'admin', program: 'KSA/S1-INFORMATIKA' })
const H = `0x${'ab'.repeat(32)}` as const
const SALT = `0x${'cd'.repeat(16)}` as const

/** Siti's KTM #7 revealing her name, programme and NIM; everything else hidden. */
const cardOf = (cardId: number): CardPackage => ({
  t: 'ktm',
  v: 1,
  cardId,
  issuerName: 'Kampus Simulasi A',
  status: 'aktif',
  signature: `0x${'11'.repeat(65)}`,
  entries: CARD_FIELDS.map(field =>
    field === 'nama'
      ? { field, salt: SALT, value: 'Siti Rahmawati' }
      : field === 'prodi'
        ? { field, salt: SALT, value: 'S1 Informatika' }
        : field === 'nim'
          ? { field, salt: SALT, value: '2305110002' }
          : { field, digest: H },
  ),
})
const CARD = encodeCardPackage(cardOf(7))
const OTHER_CARD = encodeCardPackage(cardOf(8))
const UNKNOWN_CARD = encodeCardPackage(cardOf(999))
const GRADE = encodeGradePackage({
  t: 'nilai',
  v: 1,
  programId: H,
  semesterId: 20251,
  record: { nimHash: H, courseCode: 'IF2201', credits: 3, letterGrade: 'B+', scoreX100: 7600, version: 1 },
  proof: [H],
})

const fakeVerify = async (d: ReturnType<typeof detect>): Promise<VerifyResult> =>
  d.kind === 'ktm'
    ? {
        kind: 'ktm',
        valid: d.pkg.cardId !== 999,
        provisional: false,
        assurance: 'anchored',
        proof: { anchored: null, sealed: null },
        outcome: d.pkg.cardId === 999 ? 'tidak-ditemukan' : 'aktif',
        status:
          d.pkg.cardId === 999
            ? { code: 'TIDAK_ADA', label: 'Tidak ada', en: 'Not found' }
            : { code: 'AKTIF', label: 'Aktif', en: 'Active' },
        issuer: null,
        checks: [],
        cardId: d.pkg.cardId,
        authentic: true,
        validUntil: null,
        revokedAt: null,
        revealed: [],
        holderAddress: null,
      }
    : {
        kind: 'nilai',
        valid: true,
        provisional: false,
        assurance: 'consortium',
        proof: { anchored: null, sealed: null },
        outcome: 'valid',
        status: { code: 'SESUAI', label: 'Sesuai', en: 'Matches the verified report' },
        issuer: null,
        checks: [],
        semesterId: 20251,
        reportStatus: { code: 'SELARAS', label: 'Terverifikasi', en: 'Verified' },
        record: null,
      }

function setup(dataDir = ':memory:') {
  const h = createApp(
    {
      auth: { secret: SECRET },
      dataDir,
      consortiumRpc: 'http://unused',
      consortiumChainId: 1,
      publicRpc: 'http://unused',
      publicChainId: 2,
      deployment: 'unused',
      publicDeployment: 'unused',
    },
    { verify: fakeVerify as never },
  )
  const req = (method: string, path: string, body?: unknown, auth?: string) =>
    h.app.request(path, {
      method,
      headers: { 'content-type': 'application/json', ...(auth ? { authorization: auth } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    })
  const issue = async (label: string) =>
    ((await (await req('POST', '/admin/keys', { label }, SUPERADMIN)).json()) as { id: string; key: string }).key
  return { ...h, req, issue }
}

const SITI_IDS = [
  { kind: 'ijazah', id: 1 },
  { kind: 'ktm', id: 7 },
]
const DIMAS_IDS = [{ kind: 'ktm', id: 8 }]
type Entries = { retentionDays: number; entries: { id: number; credential: { kind: string; id: number }; [k: string]: unknown }[] }

test('purpose: trimmed, control and bidi characters stripped, at most 120 characters; missing or blank → null', () => {
  assert.equal(cleanPurpose(undefined), null)
  assert.equal(cleanPurpose(null), null)
  assert.equal(cleanPurpose('   \n\t '), null)
  assert.equal(cleanPurpose('  Hiring:\u0000 Junior\nData\u202e Analyst  '), 'Hiring: Junior Data Analyst')
  assert.equal(cleanPurpose('x'.repeat(120)), 'x'.repeat(120))
  assert.throws(() => cleanPurpose('x'.repeat(121)), /120/)
  assert.throws(() => cleanPurpose(42), /teks/)
})

test('disclosed: field names only, never values', () => {
  const names = cardDisclosed(cardOf(7))
  assert.deepEqual(names, ['institution', 'studentStatus', 'name', 'nim', 'program'])
  assert.equal(JSON.stringify(names).includes('Siti'), false)
  assert.deepEqual(diplomaDisclosed({ disclosures: [] }), ['name', 'degree', 'institution', 'graduationSemester', 'gpa', 'credits'])
  assert.equal(diplomaDisclosed({ disclosures: [{}, {}] as never }).at(-1), 'courses')
})

test('flag and credential input: fixed reasons, short note, known kinds and integer ids', () => {
  assert.deepEqual(cleanFlag('not-applied', undefined), { reason: 'not-applied', note: null })
  assert.deepEqual(cleanFlag('other', '  Not me\u0007 '), { reason: 'other', note: 'Not me' })
  assert.throws(() => cleanFlag('spam', ''), /reason/)
  assert.throws(() => cleanFlag('other', 'x'.repeat(201)), /200/)
  assert.deepEqual(
    parseCredentials([
      { kind: 'ijazah', id: 1 },
      { kind: 'ijazah', id: 1 },
      { kind: 'ktm', id: 2 },
    ]),
    [
      { kind: 'ijazah', id: 1 },
      { kind: 'ktm', id: 2 },
    ],
  )
  for (const bad of [null, 'x', [{ kind: 'nilai', id: 1 }], [{ kind: 'ktm', id: 1.5 }], [{ kind: 'ktm', id: '1' }]])
    assert.throws(() => parseCredentials(bad), /kind/, JSON.stringify(bad))
})

test('credentialRef: an HMAC that never equals or contains the credential id; stable per secret, different per scope', () => {
  const db = new DatabaseSync(':memory:')
  const a = openAccessLog(db, { secret: 's'.repeat(32), scope: { ijazah: '1:0xSBT', ktm: '1:0xCARDS' } })
  const b = openAccessLog(db, { secret: 't'.repeat(32), scope: { ijazah: '1:0xSBT', ktm: '1:0xCARDS' } })
  const ref = a.refOf({ kind: 'ijazah', id: 1 })
  assert.match(ref, /^[0-9a-f]{64}$/)
  assert.equal(ref, a.refOf({ kind: 'ijazah', id: 1 }))
  assert.notEqual(ref, a.refOf({ kind: 'ktm', id: 1 }))
  assert.notEqual(ref, b.refOf({ kind: 'ijazah', id: 1 }))
  for (const raw of ['ijazah', 'ktm', '0xsbt', 'elise:']) assert.equal(ref.includes(raw), false)
  db.close()
})

test('checks are logged per credential with organisation, purpose and field names; the student sees only their own', async () => {
  const s = setup()
  try {
    const hr = await s.issue('PT Data Nusantara')
    const other = await s.issue('PT Contoh Logistik')
    const ok = await s.req(
      'POST',
      '/v1/verify',
      { package: `https://verify.utdi.me/ktm/#${CARD}`, purpose: ' Hiring:\nJunior Data Analyst ' },
      `Bearer ${hr}`,
    )
    assert.equal(ok.status, 200)
    // a batch: Siti's card twice (one entry), Dimas's card, a grade proof (not logged), a card that doesn't exist and junk
    const batch = await s.req(
      'POST',
      '/v1/verify/batch',
      { packages: [CARD, CARD, OTHER_CARD, GRADE, UNKNOWN_CARD, 'rusak'] },
      `Bearer ${other}`,
    )
    assert.equal(batch.status, 200)
    assert.equal((await s.req('POST', '/v1/verify', { package: CARD, purpose: 'x'.repeat(121) }, `Bearer ${hr}`)).status, 400)

    // only students, only with their ids
    assert.equal((await s.req('POST', '/access/entries', { credentials: SITI_IDS })).status, 401)
    assert.equal((await s.req('POST', '/access/entries', { credentials: SITI_IDS }, ADMIN)).status, 403)
    assert.equal((await s.req('POST', '/access/entries', { credentials: SITI_IDS }, LLDIKTI)).status, 403)
    assert.equal((await s.req('POST', '/access/entries', { credentials: 'semua' }, SITI)).status, 400)

    const mine = (await (await s.req('POST', '/access/entries', { credentials: SITI_IDS }, SITI)).json()) as Entries
    assert.equal(mine.retentionDays, 365)
    assert.equal(mine.entries.length, 2)
    const [fromBatch, withPurpose] = mine.entries as Record<string, any>[]
    assert.deepEqual(withPurpose?.credential, { kind: 'ktm', id: 7 })
    assert.equal(withPurpose?.organisation, 'PT Data Nusantara')
    assert.equal(withPurpose?.purpose, 'Hiring: Junior Data Analyst')
    assert.equal(withPurpose?.endpoint, 'verify')
    assert.deepEqual(withPurpose?.disclosed, ['institution', 'studentStatus', 'name', 'nim', 'program'])
    assert.deepEqual(withPurpose?.result, { valid: true, outcome: 'aktif', status: { code: 'AKTIF', label: 'Aktif', en: 'Active' } })
    assert.equal(withPurpose?.flag, null)
    assert.equal(fromBatch?.organisation, 'PT Contoh Logistik')
    assert.equal(fromBatch?.purpose, null)
    assert.equal(fromBatch?.endpoint, 'batch')
    assert.equal('keyId' in (withPurpose ?? {}), false)

    const dimas = (await (await s.req('POST', '/access/entries', { credentials: DIMAS_IDS }, DIMAS)).json()) as Entries
    assert.deepEqual(
      dimas.entries.map(e => e.credential),
      [{ kind: 'ktm', id: 8 }],
    )
    assert.deepEqual(((await (await s.req('POST', '/access/entries', { credentials: [] }, DIMAS)).json()) as Entries).entries, [])

    // the database holds no package, value, NIM or credential id in the clear
    const rows = JSON.stringify(s.keys.db.prepare('select * from access').all())
    for (const leak of ['Siti', '2305110002', 'S1 Informatika', CARD.slice(0, 32), 'verify.utdi.me', '"ktm:7"'])
      assert.equal(rows.includes(leak), false, leak)
  } finally {
    s.close()
  }
})

test('flags: only on your own entries, once, from a fixed set; the superadmin sees count and latest per key', async () => {
  const s = setup()
  try {
    const hr = await s.issue('PT Data Nusantara')
    await s.req('POST', '/v1/verify', { package: CARD, purpose: 'Hiring' }, `Bearer ${hr}`)
    const [entry] = ((await (await s.req('POST', '/access/entries', { credentials: SITI_IDS }, SITI)).json()) as Entries).entries
    assert.ok(entry)
    const flag = (body: unknown, auth = SITI) => s.req('POST', `/access/entries/${entry.id}/flag`, body, auth)

    assert.equal((await flag({ credentials: SITI_IDS, reason: 'spam' })).status, 400)
    assert.equal((await flag({ credentials: SITI_IDS, reason: 'other', note: 'x'.repeat(201) })).status, 400)
    // Dimas, with his own ids, can't flag Siti's entry, nor can anyone guess ids
    assert.equal((await flag({ credentials: DIMAS_IDS, reason: 'not-applied' }, DIMAS)).status, 404)
    assert.equal((await s.req('POST', '/access/entries/9999/flag', { credentials: SITI_IDS, reason: 'other' }, SITI)).status, 404)
    assert.equal((await flag({ credentials: SITI_IDS, reason: 'not-applied' }, LLDIKTI)).status, 403)

    const done = await flag({ credentials: SITI_IDS, reason: 'not-applied', note: 'I never applied there' })
    assert.equal(done.status, 200)
    assert.equal(((await done.json()) as { flag: { reason: string } }).flag.reason, 'not-applied')
    assert.equal((await flag({ credentials: SITI_IDS, reason: 'other' })).status, 409)

    const keys = (await (await s.req('GET', '/admin/keys', undefined, LLDIKTI)).json()) as any[]
    const k = keys.find(x => x.label === 'PT Data Nusantara')
    assert.equal(k.checks, 1)
    assert.equal(k.flags.count, 1)
    assert.equal(k.flags.latest.reason, 'not-applied')
    assert.equal(k.flags.latest.note, 'I never applied there')
    assert.match(k.flags.latest.ref, /^[0-9a-f]{12}$/)
    assert.equal(JSON.stringify(keys).includes('2305110002'), false)
  } finally {
    s.close()
  }
})

test('retention: entries older than the period are deleted', () => {
  const db = new DatabaseSync(':memory:')
  const log = openAccessLog(db, { secret: 's'.repeat(32), scope: { ijazah: 'a', ktm: 'b' }, retentionDays: 30 })
  const entry = (at: Date) =>
    log.record(
      {
        credential: { kind: 'ijazah', id: 1 },
        keyId: 'k',
        org: 'PT',
        endpoint: 'verify',
        purpose: null,
        disclosed: ['name'],
        result: { valid: true, outcome: 'valid', status: { code: 'BERLAKU', label: 'Asli', en: 'Valid' } },
      },
      at,
    )
  const now = Date.now()
  entry(new Date(now - 40 * 86_400_000))
  entry(new Date(now - 10 * 86_400_000))
  assert.equal(log.entries([{ kind: 'ijazah', id: 1 }]).length, 1)
  entry(new Date(now))
  assert.equal(log.prune(now + 25 * 86_400_000), 1)
  assert.equal(log.entries([{ kind: 'ijazah', id: 1 }]).length, 1)
  assert.throws(() => openAccessLog(db, { secret: 's'.repeat(32), scope: { ijazah: 'a', ktm: 'b' }, retentionDays: 0 }), /> 0/)
  db.close()
})

test('the HMAC secret: ACCESS_LOG_SECRET, or one kept owner-only next to the database across restarts', () => {
  const dir = mkdtempSync(join(tmpdir(), 'verify-api-akses-'))
  try {
    const a = setup(dir)
    const ref = a.access.refOf({ kind: 'ktm', id: 7 })
    a.close()
    const b = setup(dir)
    assert.equal(b.access.refOf({ kind: 'ktm', id: 7 }), ref)
    b.close()
    assert.equal(statSync(join(dir, 'access-log.key')).mode & 0o777, 0o600)
    assert.equal(readFileSync(join(dir, 'access-log.key'), 'utf8').includes(ref), false)
    assert.throws(
      () =>
        createApp(
          {
            auth: { secret: SECRET },
            dataDir: ':memory:',
            accessSecret: 'pendek',
            consortiumRpc: 'x',
            consortiumChainId: 1,
            publicRpc: 'x',
            publicChainId: 2,
            deployment: 'unused',
            publicDeployment: 'unused',
          },
          { verify: fakeVerify as never },
        ),
      /ACCESS_LOG_SECRET/,
    )
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
