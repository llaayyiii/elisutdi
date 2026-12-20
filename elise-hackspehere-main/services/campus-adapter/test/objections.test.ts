import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import { type ConsortiumDeployment, chainFor, OBJECTION_STATE, programIdOf } from '@elise/chain'
import { contextSalt, nimHash } from '@elise/hashing'
import { FILE_OBJECTION_TYPES, objectionDomain } from '@elise/hashing/typed-data'
import { campusAudience, ServiceAuthError, signServiceToken, type TokenSubject } from '@elise/service-auth'
import { Hono } from 'hono'
import type { ContentfulStatusCode } from 'hono/utils/http-status'
import type { Hex, PublicClient } from 'viem'
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts'
import { guards, serviceAuth } from '../src/auth.ts'
import { createObjections, mountObjections, outcomeHash, responseHash } from '../src/objections.ts'

const KSA = 'KSA/S1-INFORMATIKA'
const KSB = 'KSB/S1-SISTEM-INFORMASI'
const SECRET = 'o'.repeat(40)
const z = (n: number) => `0x${n.toString(16).padStart(40, '0')}` as Hex
const REGISTRY = z(7)
const dep = { chainId: 31337, objections: REGISTRY, programCodes: [KSA, KSB] } as unknown as ConsortiumDeployment
const SALT: Record<string, Hex> = { '2305110003': `0x${'a1'.repeat(32)}`, '2305110001': `0x${'b2'.repeat(32)}` }
// the student's registered wallet and a key that isn't it
const dimas = privateKeyToAccount(generatePrivateKey())
const stranger = privateKeyToAccount(generatePrivateKey())

// on-chain objections the fake client knows: #0 FILED, #1 ESCALATED, #2 RESOLVED (KSA), #3 FILED (KSB)
const onChain = [
  { programId: programIdOf(KSA), state: 1 },
  { programId: programIdOf(KSA), state: 3 },
  { programId: programIdOf(KSA), state: 4 },
  { programId: programIdOf(KSB), state: 1 },
]
let nonce = 0n
const writes: string[] = []
const client = {
  async readContract({ functionName, args }: { functionName: string; args?: readonly unknown[] }) {
    if (functionName === 'nonces') return nonce
    if (functionName === 'objectionCount') return BigInt(onChain.length)
    if (functionName === 'objection') {
      const o = onChain[Number(args?.[0])]
      if (!o) throw new Error('UnknownObjection')
      return {
        ...o,
        semesterId: 20251,
        kind: 1,
        student: dimas.address,
        subject: SALT['2305110003'],
        evidenceHash: SALT['2305110003'],
        filedAt: 1n,
        updatedAt: 1n,
      }
    }
    throw new Error(`unexpected read ${functionName}`)
  },
  async getBlock() {
    return { timestamp: 100n }
  },
  async simulateContract({ functionName }: { functionName: string }) {
    writes.push(functionName)
    throw new Error('no chain in unit tests')
  },
} as unknown as PublicClient

const siakad = {
  async student(_program: string, nim: string) {
    return {
      nim,
      grades: [
        { semester: 20251, courseCode: 'IF2203', courseName: 'Jaringan Komputer', credits: 3, letter: 'C', score: '61', version: 1 },
      ],
    }
  },
} as never

const objections = createObjections({
  program: KSA,
  programId: programIdOf(KSA),
  account: privateKeyToAccount('0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d'),
  conn: { chain: chainFor(31337, 'http://127.0.0.1:1'), client },
  dep,
  dataDir: ':memory:',
  siakad,
  saltFor: (_semester, nim) => SALT[nim] as Hex,
  exclusive: job => job(),
})
after(() => objections.close())

const app = new Hono()
app.onError((e, c) => {
  if (e instanceof ServiceAuthError) return c.json({ error: e.message }, e.status)
  return c.json({ error: e.message }, ((e as { status?: number }).status ?? 500) as ContentfulStatusCode)
})
app.use('*', serviceAuth({ secret: SECRET }, KSA))
mountObjections(app, objections, guards(KSA), KSA)

const token = (s: TokenSubject) => signServiceToken(SECRET, { ...s, aud: campusAudience(KSA) })
const student = (nim: string, program = KSA) => token({ sub: nim, role: 'mahasiswa', program, nim })
const ADMIN = token({ sub: 'admin.ksa', role: 'admin', program: KSA })
const DOSEN = token({ sub: 'dosen.ksa', role: 'dosen', program: KSA })
const GOV = token({ sub: 'pddikti', role: 'pemerintah' })

async function req(method: string, path: string, body: unknown, bearer?: string) {
  const res = await app.request(path, {
    method,
    headers: { 'content-type': 'application/json', ...(bearer ? { authorization: `Bearer ${bearer}` } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  return { status: res.status, body: (await res.json()) as any }
}

const filing = { semester: 20251, course: 'if2203', text: 'Nilai UAS saya belum dimasukkan ke SIAKAD.', wallet: dimas.address }

async function signedDraft(nim = '2305110003', signer = dimas) {
  const d = await req('POST', '/objections/draft', filing, student(nim))
  assert.equal(d.status, 200, JSON.stringify(d.body))
  const signature = await signer.signTypedData({
    domain: objectionDomain(d.body.domain.chainId, d.body.domain.verifyingContract),
    types: FILE_OBJECTION_TYPES,
    primaryType: 'FileObjection',
    message: { ...d.body.message, nonce: BigInt(d.body.message.nonce) },
  })
  return { draft: d.body, body: { ...filing, statementSalt: d.body.statementSalt, nonce: d.body.message.nonce, signature } }
}

test('draft: the subject is the token’s student’s NIM hash salted for objections; the domain is this registry', async () => {
  const { draft } = await signedDraft()
  assert.deepEqual(draft.domain, { chainId: 31337, verifyingContract: REGISTRY })
  assert.equal(draft.message.subject, nimHash('2305110003', contextSalt(SALT['2305110003'] as Hex, 'objection')))
  assert.notEqual(draft.message.subject, nimHash('2305110003', SALT['2305110003'] as Hex), 'not the NIM hash of the grade leaves')
  assert.equal(draft.message.student, dimas.address)
  assert.equal(draft.message.programId, programIdOf(KSA))
  assert.equal(draft.message.kind, 1)
  assert.equal(draft.message.nonce, '0')
  // a body naming another NIM changes nothing: the NIM comes from the token
  const other = await req('POST', '/objections/draft', { ...filing, nim: '2305110001' }, student('2305110003'))
  assert.equal(other.body.message.subject, draft.message.subject)
})

test('only a student of this program files, and only with a text of reasonable length', async () => {
  for (const bearer of [ADMIN, DOSEN, GOV, student('2307120001', KSB)])
    assert.equal((await req('POST', '/objections/draft', filing, bearer)).status, 403)
  assert.equal((await req('POST', '/objections/draft', filing)).status, 401)
  assert.equal((await req('POST', '/objections/draft', { ...filing, text: 'pendek' }, student('2305110003'))).status, 400)
  assert.equal((await req('POST', '/objections/draft', { ...filing, wallet: 'bukan-alamat' }, student('2305110003'))).status, 400)
  assert.equal((await req('POST', '/objections/draft', { ...filing, course: 'IF9999' }, student('2305110003'))).status, 404)
  const { body } = await signedDraft()
  assert.equal((await req('POST', '/objections', body, ADMIN)).status, 403)
})

test('a bad signature is refused before anything reaches the chain', async () => {
  writes.length = 0
  // signed by a key that isn't the registered wallet
  const wrongKey = await signedDraft('2305110003', stranger)
  let r = await req('POST', '/objections', wrongKey.body, student('2305110003'))
  assert.equal(r.status, 400)
  assert.match(r.body.error, /bukan dari dompet terdaftar/)
  // the right wallet, but the text changed after signing
  const { body } = await signedDraft()
  r = await req('POST', '/objections', { ...body, text: `${filing.text} Mohon diperiksa.` }, student('2305110003'))
  assert.equal(r.status, 400)
  // the right signature presented by another student: the subject is rebuilt from that student's NIM, so it fails
  r = await req('POST', '/objections', body, student('2305110001'))
  assert.equal(r.status, 400)
  // malformed
  r = await req('POST', '/objections', { ...body, signature: '0x1234' }, student('2305110003'))
  assert.equal(r.status, 400)
  assert.deepEqual(writes, [])
  // a valid signature passes the check; a nonce already used since then is refused (still nothing sent)
  nonce = 1n
  r = await req('POST', '/objections', body, student('2305110003'))
  assert.equal(r.status, 409, JSON.stringify(r.body))
  assert.match(r.body.error, /sudah dipakai/)
  nonce = 0n
  assert.deepEqual(writes, [])
})

test('campus transitions follow the registry: respond only FILED, resolve not after escalation, admin only', async () => {
  writes.length = 0
  const text = 'Nilai UAS sudah diperiksa ulang bersama dosen pengampu.'
  for (const bearer of [DOSEN, student('2305110003'), GOV])
    assert.equal((await req('POST', '/objections/0/respond', { text }, bearer)).status, 403)
  assert.equal((await req('POST', '/objections/1/respond', { text }, ADMIN)).status, 409)
  assert.equal((await req('POST', '/objections/2/respond', { text }, ADMIN)).status, 409)
  const escalated = await req('POST', '/objections/1/resolve', { outcome: 'DITOLAK', text }, ADMIN)
  assert.equal(escalated.status, 409)
  assert.match(escalated.body.error, /PDDikti/)
  assert.equal((await req('POST', '/objections/2/resolve', { outcome: 'DITERIMA', text }, ADMIN)).status, 409)
  assert.equal((await req('POST', '/objections/0/resolve', { outcome: 'MUNGKIN', text }, ADMIN)).status, 400)
  assert.equal((await req('POST', '/objections/0/respond', { text: 'ok' }, ADMIN)).status, 400)
  // another program's objection and an unknown one
  assert.equal((await req('POST', '/objections/3/respond', { text }, ADMIN)).status, 404)
  assert.equal((await req('POST', '/objections/9/respond', { text }, ADMIN)).status, 404)
  assert.deepEqual(writes, [])
  // a FILED objection of this program goes on to the chain (the fake client stops it there)
  await req('POST', '/objections/0/respond', { text }, ADMIN)
  assert.deepEqual(writes, ['respond'])
  assert.equal(OBJECTION_STATE[1], 'FILED')
})

test('answer hashes bind the program, the objection and the outcome', () => {
  const p = programIdOf(KSA)
  assert.notEqual(responseHash(p, 0, 'a'), responseHash(p, 1, 'a'))
  assert.notEqual(responseHash(p, 0, 'a'), responseHash(programIdOf(KSB), 0, 'a'))
  assert.notEqual(outcomeHash(p, 0, 'DITERIMA', 'a'), outcomeHash(p, 0, 'DITOLAK', 'a'))
})
