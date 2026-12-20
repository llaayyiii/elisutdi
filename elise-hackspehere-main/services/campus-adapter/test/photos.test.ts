import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'
import { campusAudience, signServiceToken, type TokenSubject } from '@elise/service-auth'
import { Hono } from 'hono'
import { guards, serviceAuth } from '../src/auth.ts'
import { sha256Hex } from '../src/documents.ts'
import { createPhotos, imageSize, MAX_PHOTO_BYTES, mountPhotos, photoProblem } from '../src/photos.ts'

const KSA = 'KSA/S1-INFORMATIKA'
const SECRET = 's'.repeat(40)
const FILES_KEY = 'kunci-berkas-uji-yang-panjangnya-cukup-0001'

const dirs: string[] = []
const tmp = () => {
  const d = mkdtempSync(join(tmpdir(), 'elise-foto-'))
  dirs.push(d)
  return d
}
after(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true })
})

/** PNG signature + IHDR with the given size, then `extra` bytes so files differ. */
function png(width: number, height: number, extra = 0) {
  const b = new Uint8Array(33 + extra)
  b.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52])
  new DataView(b.buffer).setUint32(16, width)
  new DataView(b.buffer).setUint32(20, height)
  b.fill(extra % 251, 33)
  return b
}

/** JPEG: SOI, an APP0 segment, then SOF0 with the size. */
function jpeg(width: number, height: number) {
  const app0 = [0xff, 0xe0, 0, 16, 0x4a, 0x46, 0x49, 0x46, 0, 1, 1, 0, 0, 1, 0, 1, 0, 0]
  const sof = [0xff, 0xc0, 0, 17, 8, height >> 8, height & 255, width >> 8, width & 255, 3, 1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1]
  return new Uint8Array([0xff, 0xd8, ...app0, ...sof, 0xff, 0xd9])
}

test('image size from PNG and JPEG headers; only 3:4 pas foto of a sensible size', () => {
  assert.deepEqual(imageSize(png(600, 800)), { width: 600, height: 800 })
  assert.deepEqual(imageSize(jpeg(450, 600)), { width: 450, height: 600 })
  assert.equal(photoProblem(png(600, 800)), null)
  assert.equal(photoProblem(jpeg(450, 600)), null)
  assert.match(photoProblem(png(800, 800))?.message ?? '', /3 × 4/)
  assert.match(photoProblem(png(120, 160))?.message ?? '', /terlalu kecil/)
  assert.match(photoProblem(new TextEncoder().encode('%PDF-1.4'))?.message ?? '', /JPEG atau PNG/)
  assert.equal(photoProblem(new Uint8Array(MAX_PHOTO_BYTES + 1).fill(0x89))?.status, 413)
})

const tok = (s: TokenSubject) => signServiceToken(SECRET, { ...s, aud: campusAudience(KSA) })
const siti = { sub: '2305110002', role: 'mahasiswa', program: KSA, nim: '2305110002' } as const
const dimas = { sub: '2305110003', role: 'mahasiswa', program: KSA, nim: '2305110003' } as const
const admin = { sub: 'admin.ksa', role: 'admin', program: KSA } as const
const dosen = { sub: 'dosen.ksa', role: 'dosen', program: KSA } as const
const gov = { sub: 'pddikti', role: 'pemerintah' } as const

test('student uploads, campus approves or rejects; the file is encrypted and only for the student and staff', async () => {
  const dataDir = tmp()
  const photos = createPhotos({ program: KSA, filesKey: FILES_KEY, dataDir })
  after(() => photos.close())
  const app = new Hono()
  app.onError((e, c) => c.json({ error: e.message }, ((e as { status?: number }).status ?? 500) as 400))
  app.use('*', serviceAuth({ secret: SECRET }, KSA))
  mountPhotos(app, photos, guards(KSA), KSA)
  const upload = (who: TokenSubject, bytes: Uint8Array) => {
    const form = new FormData()
    form.set('file', new File([bytes as Uint8Array<ArrayBuffer>], 'foto.png'))
    form.set('nim', '2305110003') // ignored: the NIM comes from the token
    return app.request('/photos', { method: 'POST', headers: { authorization: `Bearer ${tok(who)}` }, body: form })
  }
  const get = (who: TokenSubject, path: string) => app.request(path, { headers: { authorization: `Bearer ${tok(who)}` } })
  const post = (who: TokenSubject, path: string, body: unknown = {}) =>
    app.request(path, {
      method: 'POST',
      headers: { authorization: `Bearer ${tok(who)}`, 'content-type': 'application/json' },
      body: JSON.stringify(body),
    })

  // only a student, for themselves
  assert.equal((await upload(admin, png(600, 800))).status, 403)
  assert.equal((await upload(siti, png(800, 600))).status, 400)
  const first = await upload(siti, png(600, 800, 1))
  assert.equal(first.status, 201)
  const p1 = await first.json()
  assert.equal(p1.nim, '2305110002')
  assert.equal(p1.state, 'pending')
  // a second upload replaces the one still waiting
  const p2 = await (await upload(siti, png(600, 800, 2))).json()
  assert.equal(photos.list('2305110002').find(p => p.id === p1.id)?.state, 'superseded')

  // stored encrypted: the blob is not the file
  const blob = readFileSync(photos.blobPath('2305110002', p2.sha256) as string)
  assert.ok(!Buffer.from(blob).includes(Buffer.from(png(600, 800, 2))))

  // the file: its student and staff; another student or the government: does not exist
  const mine = await get(siti, `/photos/${p2.id}/file`)
  assert.equal(mine.status, 200)
  assert.equal(sha256Hex(new Uint8Array(await mine.arrayBuffer())), p2.sha256)
  assert.equal((await get(dosen, `/photos/${p2.id}/file`)).status, 200)
  assert.equal((await get(dimas, `/photos/${p2.id}/file`)).status, 404)
  assert.equal((await get(gov, `/photos/${p2.id}/file`)).status, 404)
  // lists: staff all, a student only their own
  assert.equal((await (await get(admin, '/photos')).json()).length, 2)
  assert.equal((await (await get(dimas, '/photos')).json()).length, 0)

  // decisions: admin only; rejection needs a reason
  assert.equal((await post(dosen, `/photos/${p2.id}/approve`)).status, 403)
  assert.equal((await post(siti, `/photos/${p2.id}/approve`)).status, 403)
  assert.equal((await post(admin, `/photos/${p2.id}/reject`, { reason: ' ' })).status, 400)
  const rejected = await (await post(admin, `/photos/${p2.id}/reject`, { reason: 'Wajah tertutup kacamata hitam' })).json()
  assert.equal(rejected.state, 'rejected')
  assert.equal((await post(admin, `/photos/${p2.id}/approve`)).status, 409)
  assert.equal(photos.approvedFor('2305110002'), null)

  const p3 = await (await upload(siti, png(600, 800, 3))).json()
  assert.equal((await post(admin, `/photos/${p3.id}/approve`)).status, 200)
  const approved = photos.approvedFor('2305110002')
  assert.equal(approved?.sha256, p3.sha256)
  assert.equal(sha256Hex(approved?.bytes as Uint8Array), p3.sha256)
  assert.match(photos.dataUrl(`foto:${p3.id}`) ?? '', /^data:image\/png;base64,/)
  // a later approval supersedes the earlier one
  const p4 = await (await upload(siti, png(600, 800, 4))).json()
  await post(admin, `/photos/${p4.id}/approve`)
  assert.equal(photos.approvedFor('2305110002')?.id, p4.id)
  assert.equal(photos.list('2305110002').find(p => p.id === p3.id)?.state, 'superseded')
})
