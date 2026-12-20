import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { ServiceClaims } from '@elise/service-auth'
import type { Hex } from 'viem'
import { type ApplicationOps, createApplications } from '../src/applications.ts'
import { openDocument, sealDocument, sniffType } from '../src/files.ts'

const KSA = 'KSA/S1-INFORMATIKA'
const KSB = 'KSB/S1-SI'
const FUND = `0x${'ab'.repeat(32)}` as Hex
const claims = (c: Partial<ServiceClaims> & Pick<ServiceClaims, 'sub' | 'role'>) =>
  ({ aud: 'kip-service', iat: 0, exp: 0, jti: 'x', ...c }) as ServiceClaims
const gov = claims({ sub: 'puslapdik', role: 'pemerintah' })
const dimas = claims({ sub: '2305110003', role: 'mahasiswa', program: KSA, nim: '2305110003' })
const siti = claims({ sub: '2305110002', role: 'mahasiswa', program: KSA, nim: '2305110002' })
const adminA = claims({ sub: 'admin.ksa', role: 'admin', program: KSA })
const dosenA = claims({ sub: 'dosen.ksa', role: 'dosen', program: KSA })
const adminB = claims({ sub: 'admin.ksb', role: 'admin', program: KSB })
const PDF = Buffer.from('%PDF-1.4\n% surat keterangan tidak mampu\n%%EOF\n')
const record = {
  nim: '2305110003',
  salt: `0x${'01'.repeat(32)}`,
  courseCode: 'IF2201',
  credits: 3,
  letterGrade: 'B',
  score: '70.00',
  version: 1,
}
const proof = [`0x${'02'.repeat(32)}`]

function setup(over: Partial<ApplicationOps> = {}) {
  const calls: { verify: unknown[][]; admit: unknown[] } = { verify: [], admit: [] }
  let t = 1_800_000_000
  const ops: ApplicationOps = {
    fund: id => (id.toLowerCase() === FUND ? { code: 'KIP-2025', name: 'KIP Kuliah 2025', state: 'created' } : undefined),
    verifyEnrolment: async (...args) => {
      calls.verify.push(args)
    },
    admit: async input => {
      calls.admit.push(input)
      return { batchId: 4, item: { id: 9, state: 'authorized', error: null } }
    },
    itemState: async id => (id === 9 ? { local: 'authorized', onChain: 'AUTHORIZED' } : null),
    ...over,
  }
  const apps = createApplications({ dataDir: ':memory:', filesKey: 'k'.repeat(40), ops, now: () => t })
  return { apps, calls, tick: (s: number) => (t += s) }
}

const open = (apps: ReturnType<typeof setup>['apps'], over: Record<string, unknown> = {}) =>
  apps.openWindow(gov, {
    fundId: FUND,
    semester: 20251,
    title: 'KIP Kuliah 2025 jalur pengajuan',
    criteria: 'Mahasiswa aktif dari keluarga tidak mampu, IPK minimal 2,75.',
    allowance: 950_000,
    golongan: 3,
    ...over,
  })

test('windows: only government opens and closes; students see open ones until they close', () => {
  const { apps, tick } = setup()
  open(apps)
  assert.throws(() => apps.openWindow(dimas, {}), /Hanya petugas/)
  assert.throws(() => apps.openWindow(gov, { fundId: `0x${'cd'.repeat(32)}`, semester: 20251 }), /Dana tidak ditemukan/)
  assert.throws(() => open(apps, { criteria: 'pendek' }), /Kriteria/)
  const w = open(apps, { closesAt: 1_800_000_000 + 3600 })
  assert.equal(w.fundName, 'KIP Kuliah 2025')
  assert.deepEqual(w.counts, { DIAJUKAN: 0, DIVERIFIKASI_KAMPUS: 0, DISETUJUI: 0, DITOLAK: 0 })
  assert.equal(apps.windows(dimas).length, 2)
  tick(7200) // the window with a closing time has closed
  assert.deepEqual(
    apps.windows(dimas).map(x => x.id),
    [1],
  )
  apps.closeWindow(gov, 1)
  assert.deepEqual(apps.windows(dimas), [])
  assert.equal(apps.windows(gov).length, 2)
  assert.throws(() => apps.closeWindow(adminA, 2), /Hanya petugas/)
})

test('apply → campus verifies → funder approves: the full path, with who may see what', async () => {
  const { apps, calls } = setup()
  open(apps)
  await assert.rejects(apps.apply(adminA, 1, { statement: 'x'.repeat(30) }), /Hanya mahasiswa/)
  await assert.rejects(apps.apply(dimas, 1, { statement: 'pendek' }), /Pernyataan/)
  await assert.rejects(
    apps.apply(dimas, 1, {
      statement: 'Orang tua saya buruh harian.',
      document: { name: 'x.exe', base64: Buffer.from('MZ...').toString('base64') },
    }),
    /PDF, PNG, atau JPEG/,
  )
  const a = await apps.apply(dimas, 1, {
    statement: 'Orang tua saya buruh harian dan adik saya tiga orang.',
    document: { name: 'SKTM "desa".pdf', base64: PDF.toString('base64') },
  })
  assert.equal(a.status, 'DIAJUKAN')
  assert.equal(a.nim, '2305110003')
  assert.equal(a.program, KSA)
  assert.deepEqual(a.document && { name: a.document.name, type: a.document.type, size: a.document.size }, {
    name: 'SKTM _desa_.pdf',
    type: 'application/pdf',
    size: PDF.length,
  })
  await assert.rejects(apps.apply(dimas, 1, { statement: 'Orang tua saya buruh harian, sekali lagi.' }), /sudah mengajukan/)

  // visibility: the applicant and government see the statement and the document; the campus sees neither; others nothing
  assert.equal((await apps.list(dimas)).length, 1)
  assert.equal((await apps.list(siti)).length, 0)
  assert.equal((await apps.list(adminB)).length, 0)
  const campusView = (await apps.list(dosenA))[0]!
  assert.equal(campusView.statement, null)
  assert.equal(campusView.document, null)
  assert.match((await apps.list(gov))[0]!.statement ?? '', /buruh harian/)
  assert.deepEqual(apps.document(gov, a.id).bytes, PDF)
  assert.deepEqual(apps.document(dimas, a.id).bytes, PDF)
  assert.throws(() => apps.document(adminA, a.id), /tidak ditemukan/)
  assert.throws(() => apps.document(siti, a.id), /tidak ditemukan/)

  // the funder can't approve before the campus has verified; only the program's admin verifies
  await assert.rejects(apps.approve(gov, a.id, {}), /diverifikasi kampus/)
  await assert.rejects(apps.campus(dosenA, a.id, { decision: 'verify' }), /admin prodi/)
  await assert.rejects(apps.campus(adminB, a.id, { decision: 'verify' }), /tidak ditemukan/)
  await assert.rejects(
    apps.campus(adminA, a.id, { decision: 'verify', semester: 20251, record: { ...record, nim: '2305110002' }, proof }),
    /bukan milik/,
  )
  const verified = await apps.campus(adminA, a.id, { decision: 'verify', semester: 20251, record, proof })
  assert.equal(verified.status, 'DIVERIFIKASI_KAMPUS')
  assert.deepEqual(calls.verify, [[KSA, 20251, record, proof]])
  assert.equal(verified.campus?.by, 'admin.ksa')
  await assert.rejects(apps.campus(adminA, a.id, { decision: 'verify', semester: 20251, record, proof }), /sudah diproses/)

  await assert.rejects(apps.approve(adminA, a.id, {}), /Hanya petugas/)
  const approved = await apps.approve(gov, a.id, { wallet: '0xdD2FD4581271e230360230F9337D5c0430Bf44C0' })
  assert.equal(approved.status, 'DISETUJUI')
  assert.equal(approved.onChain, 'AUTHORIZED')
  assert.equal(approved.batchId, 4)
  assert.deepEqual(calls.admit, [
    {
      batchId: null,
      fundId: FUND,
      semester: 20251,
      nim: '2305110003',
      wallet: '0xdD2FD4581271e230360230F9337D5c0430Bf44C0',
      golongan: 3,
      allowance: 950_000,
    },
  ])
  // the window keeps its batch: the next approval joins it
  assert.equal(apps.windows(gov)[0]!.batchId, 4)
  assert.deepEqual(apps.windows(gov)[0]!.counts, { DIAJUKAN: 0, DIVERIFIKASI_KAMPUS: 0, DISETUJUI: 1, DITOLAK: 0 })
  assert.throws(() => apps.reject(gov, a.id, { reason: 'terlambat' }), /sudah diputuskan/)
})

test('rejections carry a reason and who rejected; a failed check leaves the application for another try', async () => {
  const { apps } = setup({
    verifyEnrolment: async () => {
      throw Object.assign(new Error('Laporan semester 20251 prodi ini belum terverifikasi'), { status: 409 })
    },
    admit: async () => {
      throw new Error('Tidak lolos cek data: prodi Data berbeda')
    },
  })
  open(apps)
  const a = await apps.apply(dimas, 1, { statement: 'Saya mahasiswa aktif dan butuh biaya hidup.' })
  await assert.rejects(apps.campus(adminA, a.id, { decision: 'verify', semester: 20251, record, proof }), /belum terverifikasi/)
  assert.equal((await apps.list(gov))[0]!.status, 'DIAJUKAN')
  await assert.rejects(apps.campus(adminA, a.id, { decision: 'reject', reason: '' }), /Alasan/)
  const r = await apps.campus(adminA, a.id, { decision: 'reject', reason: 'Tidak terdaftar aktif semester ini' })
  assert.equal(r.status, 'DITOLAK')
  assert.deepEqual(r.rejection, { by: 'kampus', reason: 'Tidak terdaftar aktif semester ini' })

  const b = await apps.apply(siti, 1, { statement: 'Saya mahasiswa aktif dan butuh biaya hidup.' })
  const f = await apps.reject(gov, b.id, { reason: 'Kuota jendela ini sudah penuh' })
  assert.deepEqual(f.rejection, { by: 'pemberi', reason: 'Kuota jendela ini sudah penuh' })
})

test('approval that fails the funder check keeps DIVERIFIKASI_KAMPUS with the reason', async () => {
  const { apps } = setup({
    admit: async () => {
      throw new Error('Tidak lolos cek data: prodi Data berbeda')
    },
  })
  open(apps)
  const a = await apps.apply(dimas, 1, { statement: 'Saya mahasiswa aktif dan butuh biaya hidup.' })
  await apps.campus(adminA, a.id, { decision: 'verify', semester: 20251, record, proof })
  await assert.rejects(apps.approve(gov, a.id, {}), /Data berbeda/)
  const after = (await apps.list(gov))[0]!
  assert.equal(after.status, 'DIVERIFIKASI_KAMPUS')
  assert.match(after.error ?? '', /Data berbeda/)
})

test('documents: magic bytes decide the type; the blob is bound to its application', () => {
  assert.equal(sniffType(PDF), 'application/pdf')
  assert.equal(sniffType(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0])), 'image/png')
  assert.equal(sniffType(Buffer.from([0xff, 0xd8, 0xff, 0xe0])), 'image/jpeg')
  assert.equal(sniffType(Buffer.from('GIF89a')), null)
  const key = Buffer.alloc(32, 7)
  const blob = sealDocument(key, 1, '0xaa', PDF)
  assert.ok(!blob.includes(PDF.subarray(0, 8)), 'stored encrypted')
  assert.deepEqual(openDocument(key, 1, '0xaa', blob), PDF)
  assert.throws(() => openDocument(key, 2, '0xaa', blob))
})

test('without FILES_KEY a document is refused, a plain application still works', async () => {
  const apps = createApplications({
    dataDir: ':memory:',
    ops: {
      fund: () => ({ code: 'X', name: 'X', state: 'created' }),
      verifyEnrolment: async () => {},
      admit: async () => ({ batchId: 1, item: { id: 1, state: 'authorized', error: null } }),
      itemState: async () => null,
    },
  })
  apps.openWindow(gov, { fundId: FUND, semester: 20251, title: 'Beasiswa', criteria: 'Mahasiswa aktif semua prodi.', allowance: 0 })
  await assert.rejects(
    apps.apply(dimas, 1, {
      statement: 'Saya mahasiswa aktif dan butuh biaya hidup.',
      document: { name: 'a.pdf', base64: PDF.toString('base64') },
    }),
    /FILES_KEY/,
  )
  assert.equal((await apps.apply(dimas, 1, { statement: 'Saya mahasiswa aktif dan butuh biaya hidup.' })).document, null)
})
