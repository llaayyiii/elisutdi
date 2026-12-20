import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { after, test } from 'node:test'
import { campusAudience, signServiceToken, type TokenSubject } from '@elise/service-auth'
import { Hono } from 'hono'
import { type Hex, keccak256, toHex, zeroHash } from 'viem'
import { guards, serviceAuth } from '../src/auth.ts'
import {
  type ChainDocument,
  changedGrades,
  createDocuments,
  filesKeyFrom,
  MAX_FILE_BYTES,
  mountDocuments,
  type Notary,
  openFile,
  refOf,
  sealFile,
  sha256Hex,
  sniffType,
} from '../src/documents.ts'
import { configFromEnv } from '../src/index.ts'

const KSA = 'KSA/S1-INFORMATIKA'
const KSB = 'KSB/S1-SISTEM-INFORMASI'
const SECRET = 's'.repeat(40)
const FILES_KEY = 'kunci-berkas-uji-yang-panjangnya-cukup-0001'

const dirs: string[] = []
const tmp = () => {
  const d = mkdtempSync(join(tmpdir(), 'elise-docs-'))
  dirs.push(d)
  return d
}
after(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true })
})

/** DocumentRegistry in memory, with the calls it received. */
function fakeNotary() {
  const docs = new Map<Hex, ChainDocument & { ref: Hex }>()
  const calls: string[] = []
  let failNext: Error | null = null
  const notary: Notary = {
    async record(sha, kind, ref) {
      calls.push(`record ${sha} ${kind}`)
      if (failNext) {
        const e = failNext
        failNext = null
        throw e
      }
      if (docs.has(sha)) throw new Error('AlreadyRecorded')
      docs.set(sha, {
        kind,
        recordedAt: 1_700_000_000 + docs.size,
        revoked: false,
        reasonHash: zeroHash,
        issuer: '0x00000000000000000000000000000000000000ca',
        ref,
      })
      return `0x${'a'.repeat(63)}${docs.size}` as Hex
    },
    async revoke(sha, reasonHash) {
      calls.push(`revoke ${sha}`)
      const d = docs.get(sha)
      if (!d) throw new Error('UnknownDocument')
      d.revoked = true
      d.reasonHash = reasonHash
      return `0x${'b'.repeat(64)}` as Hex
    },
    read: async sha => docs.get(sha) ?? null,
  }
  return { notary, docs, calls, failOnce: (e: Error) => (failNext = e) }
}

const pdf = (text: string) =>
  new TextEncoder().encode(`%PDF-1.4\n% ${text}\n1 0 obj << /Type /Catalog >> endobj\ntrailer << /Root 1 0 R >>\n%%EOF\n`)
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52])
const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 16, 0x4a, 0x46, 0x49, 0x46, 0])

const tok = (s: TokenSubject, aud = campusAudience(KSA)) => signServiceToken(SECRET, { ...s, aud })
const adminKSA = { sub: 'admin.ksa', role: 'admin', program: KSA } as const
const dosenKSA = { sub: 'dosen.ksa', role: 'dosen', program: KSA } as const
const adminKSB = { sub: 'admin.ksb', role: 'admin', program: KSB } as const
const siti = { sub: 'siti', role: 'mahasiswa', program: KSA, nim: '2305110002' } as const
const gov = { sub: 'pddikti', role: 'pemerintah' } as const

/** The document routes of one program's instance, behind the same service-token check as the real app. */
function instance(program: string, dataDir = tmp()) {
  const fake = fakeNotary()
  const docs = createDocuments({ program, filesKey: FILES_KEY, dataDir, notary: fake.notary })
  const app = new Hono()
  app.onError((e, c) => c.json({ error: e.message }, ((e as { status?: number }).status ?? 500) as 400))
  app.use('*', serviceAuth({ secret: SECRET }, program))
  mountDocuments(app, docs, guards(program), program)
  after(() => docs.close())
  const upload = (token: string, bytes: Uint8Array, fields: Record<string, string>, name = 'berkas.pdf') => {
    const form = new FormData()
    form.set('file', new File([bytes as Uint8Array<ArrayBuffer>], name))
    for (const [k, v] of Object.entries(fields)) form.set(k, v)
    return app.request('/documents', { method: 'POST', headers: { authorization: `Bearer ${token}` }, body: form })
  }
  const get = (token: string | null, path: string) => app.request(path, { headers: token ? { authorization: `Bearer ${token}` } : {} })
  const post = (token: string, path: string, body: unknown) =>
    app.request(path, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify(body),
    })
  return { app, docs, fake, dataDir, upload, get, post }
}

test('file type comes from the magic bytes, not the name', () => {
  assert.equal(sniffType(pdf('x')), 'application/pdf')
  assert.equal(sniffType(PNG), 'image/png')
  assert.equal(sniffType(JPEG), 'image/jpeg')
  assert.equal(sniffType(new TextEncoder().encode('bukan pdf, hanya teks')), null)
  assert.equal(sniffType(new TextEncoder().encode('GIF89a')), null)
  assert.equal(sniffType(new Uint8Array([0x25, 0x50, 0x44])), null) // truncated signature
})

test('upload: wrong type, empty, too large and unknown kind are refused before anything is stored', async () => {
  const k = instance(KSA)
  const admin = tok(adminKSA)
  const text = await k.upload(admin, new TextEncoder().encode('<html>bukan pdf</html>'), { kind: '5' }, 'sk-yudisium.pdf')
  assert.equal(text.status, 415)
  assert.equal((await k.upload(admin, new Uint8Array(0), { kind: '5' })).status, 400)
  assert.equal((await k.upload(admin, pdf('x'), { kind: '9' })).status, 400)
  assert.equal((await k.upload(admin, pdf('x'), { kind: '1' })).status, 400, 'evidence needs its semester')
  assert.equal((await k.upload(admin, pdf('x'), { kind: '2', semester: '20251' })).status, 400, 'an SK needs the NIM')
  const big = new Uint8Array(MAX_FILE_BYTES + 1)
  big.set(pdf('besar'))
  assert.equal((await k.upload(admin, big, { kind: '5' })).status, 413)
  assert.deepEqual(k.fake.calls, [])
  assert.deepEqual(readdirSync(join(k.dataDir, 'files')), [])
})

test('only this program admin uploads; staff list; government sees only the summary', async () => {
  const k = instance(KSA)
  for (const who of [dosenKSA, siti, gov, adminKSB]) assert.equal((await k.upload(tok(who), pdf('x'), { kind: '5' })).status, 403, who.sub)
  assert.equal((await k.upload(tok(adminKSB, campusAudience(KSB)), pdf('x'), { kind: '5' })).status, 401)
  assert.equal((await k.get(null, '/documents')).status, 401)
  assert.equal((await k.get(tok(dosenKSA), '/documents')).status, 200)
  for (const who of [siti, gov, adminKSB]) assert.equal((await k.get(tok(who), '/documents')).status, 403, who.sub)
  assert.equal((await k.get(tok(gov), '/documents/summary')).status, 200)
  assert.equal((await k.get(tok(siti), '/documents/summary')).status, 403)
})

test('notarized once per hash, encrypted at rest, decrypted only for this program', async () => {
  const k = instance(KSA)
  const bytes = pdf('Ijazah lama 1998 a.n. Budi')
  const sha = sha256Hex(bytes)
  const first = await k.upload(tok(adminKSA), bytes, { kind: '3', note: 'arsip fakultas' }, '../../ijazah-lama.pdf')
  assert.equal(first.status, 201)
  const doc = (await first.json()) as Record<string, unknown>
  assert.equal(doc.sha256, sha)
  assert.equal(doc.kind, 3)
  assert.equal(doc.name, 'ijazah-lama.pdf', 'no directories in the stored name')
  assert.equal(doc.mime, 'application/pdf')
  assert.equal(doc.state, 'recorded')
  assert.equal(doc.ref, zeroHash)
  assert.equal(k.fake.docs.get(sha)?.kind, 3)

  // the same bytes again: the same document, no second chain write
  const again = await k.upload(tok(adminKSA), bytes, { kind: '3' }, 'salinan.pdf')
  assert.equal(again.status, 200)
  assert.equal(((await again.json()) as { name: string }).name, 'ijazah-lama.pdf')
  assert.equal(k.fake.calls.filter(c => c.startsWith('record')).length, 1)

  // on disk: neither the plaintext nor any part of it, and the blob only opens for this program and hash
  const blob = readFileSync(k.docs.blobPath(sha) as string)
  assert.notDeepEqual(new Uint8Array(blob), bytes)
  assert.equal(blob.includes(Buffer.from('Ijazah lama 1998')), false)
  assert.equal(blob.includes(Buffer.from('%PDF')), false)
  const key = filesKeyFrom(FILES_KEY)
  assert.deepEqual(new Uint8Array(openFile(key, KSA, sha, blob)), bytes)
  assert.throws(() => openFile(key, KSB, sha, blob))
  assert.throws(() => openFile(filesKeyFrom('kunci-lain-yang-juga-cukup-panjang-000000'), KSA, sha, blob))
  // a fresh IV per encryption: the same file never gives the same blob twice
  assert.notDeepEqual(sealFile(key, KSA, sha, bytes), sealFile(key, KSA, sha, bytes))

  const down = await k.get(tok(dosenKSA), `/documents/${sha}`)
  assert.equal(down.status, 200)
  assert.equal(down.headers.get('content-type'), 'application/pdf')
  assert.match(down.headers.get('content-disposition') ?? '', /^attachment; filename\*=UTF-8''ijazah-lama\.pdf$/)
  assert.deepEqual(new Uint8Array(await down.arrayBuffer()), bytes)

  // anyone but this program's staff: the document does not exist
  for (const who of [siti, gov, adminKSB, { ...dosenKSA, program: KSB }])
    assert.equal((await k.get(tok(who), `/documents/${sha}`)).status, 404, who.sub)
  assert.equal((await k.get(tok(adminKSA), `/documents/${'0x'.padEnd(66, '1')}`)).status, 404)
  assert.equal((await k.get(tok(adminKSA), '/documents/bukan-hash')).status, 404)

  // the other program's own instance never had it
  const other = instance(KSB)
  assert.equal((await other.get(tok(adminKSB, campusAudience(KSB)), `/documents/${sha}`)).status, 404)

  const list = (await (await k.get(tok(adminKSA), '/documents')).json()) as { sha256: string; onChain: string; recordedAt: number }[]
  assert.equal(list.length, 1)
  assert.equal(list[0]?.onChain, 'RECORDED')
})

test('PNG and JPEG are accepted; a failed chain write is retried by uploading again', async () => {
  const k = instance(KSA)
  assert.equal((await k.upload(tok(adminKSA), PNG, { kind: '4' }, 'khs.png')).status, 201)
  k.fake.failOnce(new Error('koneksi RPC putus'))
  const failed = await k.upload(tok(adminKSA), JPEG, { kind: '5' }, 'foto.jpg')
  assert.equal(failed.status, 500)
  assert.equal(k.docs.get(sha256Hex(JPEG))?.state, 'failed')
  const retried = await k.upload(tok(adminKSA), JPEG, { kind: '5' }, 'foto.jpg')
  assert.equal(retried.status, 200)
  assert.equal(((await retried.json()) as { state: string; mime: string }).state, 'recorded')
  assert.equal(k.docs.get(sha256Hex(JPEG))?.mime, 'image/jpeg')
})

test('revoke: admin only, reason required, the reason hash goes on-chain, once', async () => {
  const k = instance(KSA)
  const bytes = pdf('dokumen lain')
  const sha = sha256Hex(bytes)
  await k.upload(tok(adminKSA), bytes, { kind: '5' })
  assert.equal((await k.post(tok(dosenKSA), `/documents/${sha}/revoke`, { reason: 'x' })).status, 403)
  assert.equal((await k.post(tok(adminKSA), `/documents/${sha}/revoke`, {})).status, 400)
  assert.equal((await k.post(tok(adminKSA), `/documents/${'0x'.padEnd(66, '2')}/revoke`, { reason: 'x' })).status, 404)
  const reason = 'Salah unggah: berkas milik prodi lain'
  const res = await k.post(tok(adminKSA), `/documents/${sha}/revoke`, { reason })
  assert.equal(res.status, 200)
  assert.equal(((await res.json()) as { reasonHash: string }).reasonHash, keccak256(toHex(reason)))
  assert.equal(k.fake.docs.get(sha)?.reasonHash, keccak256(toHex(reason)))
  assert.equal((await k.post(tok(adminKSA), `/documents/${sha}/revoke`, { reason })).status, 409)
  const [row] = (await (await k.get(tok(adminKSA), '/documents')).json()) as { onChain: string; revoked: { reason: string } }[]
  assert.equal(row?.onChain, 'REVOKED')
  assert.equal(row?.revoked.reason, reason)
})

test('evidence and SK are bound to their revision or yudisium (ref on-chain), and checked before use', async () => {
  const k = instance(KSA)
  const ev = pdf('berita acara banding IF2202')
  const sk = pdf('SK yudisium 017/2025')
  const evSha = sha256Hex(ev)
  const skSha = sha256Hex(sk)
  await k.upload(tok(adminKSA), ev, { kind: '1', semester: '20251' })
  await k.upload(tok(adminKSA), sk, { kind: '2', semester: '20251', nim: '2305110002' })
  // the ref is salted: hashing the context alone (e.g. every NIM of a cohort) never finds it
  const evDoc = k.docs.get(evSha)
  const skDoc = k.docs.get(skSha)
  assert.match(String(evDoc?.refSalt), /^0x[0-9a-f]{64}$/)
  assert.match(String(skDoc?.refSalt), /^0x[0-9a-f]{64}$/)
  assert.notEqual(evDoc?.refSalt, skDoc?.refSalt)
  assert.equal(k.fake.docs.get(evSha)?.ref, refOf(`revision:${KSA}:20251`, evDoc?.refSalt as Hex))
  assert.equal(k.fake.docs.get(skSha)?.ref, refOf(`yudisium:${KSA}:20251:2305110002`, skDoc?.refSalt as Hex))
  assert.notEqual(k.fake.docs.get(skSha)?.ref, keccak256(toHex(`yudisium:${KSA}:20251:2305110002`)))

  assert.equal(k.docs.evidenceFor(evSha, 20251), evSha)
  assert.throws(() => k.docs.evidenceFor(evSha, 20242), /keperluan lain/)
  assert.throws(() => k.docs.evidenceFor(skSha, 20251), /jenis dokumen lain/)
  assert.throws(() => k.docs.evidenceFor(`0x${'3'.repeat(64)}`, 20251), /tidak ditemukan/)
  assert.equal(k.docs.skFor(skSha, 20251, '2305110002'), skSha)
  assert.throws(() => k.docs.skFor(skSha, 20251, '2305110001'), /keperluan lain/)
  await k.post(tok(adminKSA), `/documents/${skSha}/revoke`, { reason: 'SK diganti' })
  assert.throws(() => k.docs.skFor(skSha, 20251, '2305110002'), /dicabut/)

  // revisions: grades changed after the first report, with and without evidence
  k.docs.noteRevision({ semester: 20251, reportId: 2, changed: 1, evidence: evSha })
  k.docs.noteRevision({ semester: 20251, reportId: 3, changed: 2, evidence: null })
  k.docs.noteRevision({ semester: 20251, reportId: 4, changed: 0, evidence: null }) // yudisium only: no grade changed
  const s = (await (await k.get(tok(gov), '/documents/summary')).json()) as Record<string, number>
  assert.equal(s.revisions, 2)
  assert.equal(s.changedGrades, 3)
  assert.equal(s.revisionsWithoutEvidence, 1)
  assert.equal(s.changedWithoutEvidence, 2)
  assert.equal(k.docs.get(evSha)?.reportId, 2)
})

test('changedGrades counts changed, added and removed grade records, never YUDISIUM', () => {
  const r = (nim: string, courseCode: string, letterGrade: string, score: number | string) => ({ nim, courseCode, letterGrade, score })
  const before = [r('1', 'A', 'B', 70), r('1', 'B', 'A', 85), r('2', 'A', 'C', 60)]
  assert.equal(changedGrades(before, before), 0)
  assert.equal(changedGrades(before, [r('1', 'A', 'B', '70.00'), r('1', 'B', 'A', 85), r('2', 'A', 'C', 60)]), 0)
  assert.equal(
    changedGrades(before, [r('1', 'A', 'B+', 71), r('1', 'B', 'A', 85), r('2', 'A', 'C', 60), r('2', 'YUDISIUM', 'LULUS', 3.5)]),
    1,
  )
  assert.equal(changedGrades(before, [r('1', 'A', 'B', 70), r('3', 'A', 'B', 70)]), 3)
})

test('FILES_KEY: at least 32 bytes, required by configFromEnv', () => {
  assert.throws(() => filesKeyFrom('pendek'), /minimal 32/)
  assert.throws(() => filesKeyFrom(undefined), /minimal 32/)
  assert.equal(filesKeyFrom('x'.repeat(32)).length, 32)
  const env = {
    CAMPUS_KEY: '0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d',
    PROGRAM_CODE: KSA,
    SIAKAD_URL: 'http://siakad.test',
    FEEDER_URL: 'http://feeder.test',
    FEEDER_PASSWORD: 'x',
    RPC_URL: 'http://127.0.0.1:1',
    CHAIN_ID: '31337',
    DEPLOYMENT: '/tidak/ada.json',
    SERVICE_AUTH_SECRET: SECRET,
    BANK_CALLBACK_SECRET: 'rahasia-notifikasi',
  }
  assert.throws(() => configFromEnv(env), /FILES_KEY belum di-set/)
  assert.throws(() => configFromEnv({ ...env, FILES_KEY: 'pendek' }), /FILES_KEY minimal 32/)
  assert.equal(configFromEnv({ ...env, FILES_KEY }).filesKey, FILES_KEY)
})

test('a documents.db from before salted refs opens, keeps its rows and still checks them', async () => {
  const dataDir = tmp()
  mkdirSync(dataDir, { recursive: true })
  const old = new DatabaseSync(join(dataDir, 'documents.db'))
  old.exec(`create table documents(
      id integer primary key autoincrement, program text not null, sha256 text not null, kind integer not null,
      name text not null, mime text not null, size integer not null, note text not null, context text not null, ref text not null,
      semester integer, nim text, report_id integer, uploaded_by text not null, state text not null, record_tx text, error text,
      revoked_reason text, revoke_tx text, revoked_at text, created_at text not null, updated_at text not null,
      unique(program, sha256))`)
  const sha = `0x${'5'.repeat(64)}` as Hex
  const context = `yudisium:${KSA}:20251:2305110002`
  old
    .prepare(`insert into documents(program, sha256, kind, name, mime, size, note, context, ref, semester, nim, uploaded_by, state, created_at, updated_at)
              values (?,?,2,'sk.pdf','application/pdf',10,'',?,?,20251,'2305110002','admin.ksa','recorded','t','t')`)
    .run(KSA, sha, context, keccak256(toHex(context)))
  old.close()

  const k = instance(KSA, dataDir)
  const doc = k.docs.get(sha)
  assert.equal(doc?.refSalt, null)
  assert.equal(doc?.ref, keccak256(toHex(context)), 'an old ref stays as it was recorded')
  assert.equal(k.docs.skFor(sha, 20251, '2305110002'), sha, 'lookups go by context, not by ref')
  // new uploads into the same database are salted
  const fresh = pdf('SK yudisium 018/2025')
  await k.upload(tok(adminKSA), fresh, { kind: '2', semester: '20251', nim: '2305110003' })
  assert.match(String(k.docs.get(sha256Hex(fresh))?.refSalt), /^0x[0-9a-f]{64}$/)
})
