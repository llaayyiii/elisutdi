import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { test } from 'node:test'
import {
  CARD_FIELDS,
  type CardPackage,
  decodeHolderChallenge,
  encodeCardPackage,
  encodeGradePackage,
  encodeHolderChallenge,
  encodeHolderResponse,
  holderTypedData,
} from '@elise/credentials'
import { signServiceToken, VERIFY_API_AUDIENCE } from '@elise/service-auth'
import type { Hex } from 'viem'
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts'
import { createApp, type detect, openAccessLog, parseHolderProof, type VerifyResult } from '../src/index.ts'

const SECRET = 'rahasia-layanan-verify-api-untuk-uji-pemegang'
const SUPERADMIN = `Bearer ${signServiceToken(SECRET, { sub: 'superadmin', role: 'pemerintah', perms: ['superadmin'], aud: VERIFY_API_AUDIENCE })}`
const SITI = `Bearer ${signServiceToken(SECRET, { sub: '2305110002', role: 'mahasiswa', program: 'KSA/S1-INFORMATIKA', nim: '2305110002', aud: VERIFY_API_AUDIENCE })}`
const H = `0x${'ab'.repeat(32)}` as const
const CHAIN_ID = 31337
const SBT = '0x5FbDB2315678afecb367f032d93F642f64180aa3' as Hex
const CARDS = '0xe7f1725E7734CE288F8367e1Bb143E90bb3F0512' as Hex
const holder = privateKeyToAccount(generatePrivateKey())
const stranger = privateKeyToAccount(generatePrivateKey())

const cardOf = (cardId: number): CardPackage => ({
  t: 'ktm',
  v: 1,
  cardId,
  issuerName: 'Kampus Simulasi A',
  status: 'aktif',
  signature: `0x${'11'.repeat(65)}`,
  entries: CARD_FIELDS.map(field => ({ field, digest: H })),
})
/** #7 active and held by `holder`; #9 revoked (no proven holder) */
const CARD = encodeCardPackage(cardOf(7))
const REVOKED = encodeCardPackage(cardOf(9))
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
        valid: d.pkg.cardId === 7,
        provisional: false,
        assurance: 'anchored',
        proof: { anchored: null, sealed: null },
        outcome: d.pkg.cardId === 7 ? 'aktif' : 'dicabut',
        status: d.pkg.cardId === 7 ? { code: 'AKTIF', label: 'Aktif', en: 'Active' } : { code: 'DICABUT', label: 'Dicabut', en: 'Revoked' },
        issuer: null,
        checks: [],
        cardId: d.pkg.cardId,
        authentic: true,
        validUntil: null,
        revokedAt: null,
        revealed: [],
        holderAddress: d.pkg.cardId === 7 ? holder.address : null,
      }
    : {
        kind: 'nilai',
        valid: true,
        provisional: false,
        assurance: 'anchored',
        proof: { anchored: null, sealed: null },
        outcome: 'valid',
        status: { code: 'SESUAI', label: 'Sesuai', en: 'Matches the verified report' },
        issuer: null,
        checks: [],
        semesterId: 20251,
        reportStatus: { code: 'SELARAS', label: 'Terverifikasi', en: 'Verified' },
        record: null,
      }

function setup() {
  let now = 1_790_000_000
  const h = createApp(
    {
      auth: { secret: SECRET },
      dataDir: ':memory:',
      consortiumRpc: 'http://unused',
      consortiumChainId: CHAIN_ID,
      publicRpc: 'http://unused',
      publicChainId: 2,
      deployment: { chainId: CHAIN_ID, sbt: SBT, cards: CARDS } as never,
      publicDeployment: 'unused',
    },
    { verify: fakeVerify as never, now: () => now },
  )
  const req = (path: string, body: unknown, auth?: string) =>
    h.app.request(path, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...(auth ? { authorization: auth } : {}) },
      body: JSON.stringify(body),
    })
  const key = async (label: string) => `Bearer ${((await (await req('/admin/keys', { label }, SUPERADMIN)).json()) as { key: string }).key}`
  const tick = (s: number) => {
    now += s
  }
  return { ...h, req, key, tick }
}

type Issued = { challenge: string; holder: string; verifier: string; kind: string; credentialId: number; typedData: any }
type Verified = { result: { kind: string }; holder: { confirmed: boolean; code: string; reason: string; en: string } | null }

test('challenge → the holder signs with the card key → confirmed; logged as holderConfirmed for the student', async () => {
  const s = setup()
  try {
    const hr = await s.key('HR PT Contoh')
    assert.equal((await s.req('/v1/holder/challenge', { package: CARD })).status, 401)
    const res = await s.req('/v1/holder/challenge', { package: CARD }, hr)
    assert.equal(res.status, 200)
    const issued = (await res.json()) as Issued
    assert.equal(issued.kind, 'ktm')
    assert.equal(issued.credentialId, 7)
    assert.equal(issued.holder, holder.address)
    assert.equal(issued.verifier, 'api:HR PT Contoh')
    assert.equal(issued.typedData.domain.name, 'ELISE holder proof')
    assert.equal(issued.typedData.domain.chainId, CHAIN_ID)
    assert.equal(issued.typedData.domain.verifyingContract, CARDS)
    assert.equal(typeof issued.typedData.message.expiresAt, 'string')
    const ch = decodeHolderChallenge(issued.challenge)
    assert.ok(ch.mac, 'tagged by the server')

    // without a proof: link only
    const plain = (await (await s.req('/v1/verify', { package: CARD }, hr)).json()) as Verified
    assert.deepEqual(plain.holder, {
      confirmed: false,
      code: 'notRequested',
      reason: 'Pemegang tidak dikonfirmasi (hanya tautan)',
      en: 'Holder not confirmed (link only)',
    })

    const signature = await holder.signTypedData(holderTypedData(ch))
    const ok = (await (
      await s.req('/v1/verify', { package: CARD, purpose: 'Interview', holderProof: { challenge: issued.challenge, signature } }, hr)
    ).json()) as Verified
    assert.equal(ok.holder?.confirmed, true, JSON.stringify(ok.holder))
    assert.equal(ok.holder?.en, 'Holder confirmed: the person presenting controls the holder address')

    // the same answer again: replayed
    const again = (await (
      await s.req('/v1/verify', { package: CARD, holderProof: { challenge: issued.challenge, signature } }, hr)
    ).json()) as Verified
    assert.equal(again.holder?.code, 'replayed')

    const { entries } = (await (await s.req('/access/entries', { credentials: [{ kind: 'ktm', id: 7 }] }, SITI)).json()) as {
      entries: { purpose: string | null; holderConfirmed: boolean | null }[]
    }
    assert.deepEqual(
      entries.map(e => [e.purpose, e.holderConfirmed]),
      [
        [null, false],
        ['Interview', true],
        [null, null],
      ],
    )
  } finally {
    s.close()
  }
})

test('not confirmed: another key, expired, another API key, a changed challenge, a mismatched answer code', async () => {
  const s = setup()
  try {
    const hr = await s.key('HR PT Contoh')
    const other = await s.key('HR PT Lain')
    const issue = async () =>
      decodeHolderChallenge(((await (await s.req('/v1/holder/challenge', { package: CARD }, hr)).json()) as Issued).challenge)
    const verify = async (challenge: string, signature: string, auth = hr) =>
      ((await (await s.req('/v1/verify', { package: CARD, holderProof: { challenge, signature } }, auth)).json()) as Verified).holder

    const ch = await issue()
    const code = encodeHolderChallenge(ch)
    assert.equal((await verify(code, await stranger.signTypedData(holderTypedData(ch))))?.code, 'wrongSigner')
    const signature = await holder.signTypedData(holderTypedData(ch))
    assert.equal((await verify(code, signature, other))?.code, 'badMac', 'issued to another API key')
    // a challenge whose expiry was stretched no longer carries a valid tag
    assert.equal((await verify(encodeHolderChallenge({ ...ch, expiresAt: ch.expiresAt + 100 }), signature))?.code, 'badMac')
    assert.equal((await verify('ELISE-HC1.rusak', signature))?.code, 'malformed')
    // the answer code of another challenge
    const second = await issue()
    const answer = encodeHolderResponse({ nonce: second.nonce, signature })
    assert.equal((await verify(code, answer))?.code, 'unknownNonce')
    // the student's answer code for this challenge works like the raw signature
    assert.equal((await verify(code, encodeHolderResponse({ nonce: ch.nonce, signature })))?.confirmed, true)

    const late = await issue()
    s.tick(301)
    assert.equal((await verify(encodeHolderChallenge(late), await holder.signTypedData(holderTypedData(late))))?.code, 'expired')

    // a challenge for card #7 used with card #9 (revoked, no proven holder)
    const fresh = await issue()
    const res = await s.req(
      '/v1/verify',
      {
        package: REVOKED,
        holderProof: { challenge: encodeHolderChallenge(fresh), signature: await holder.signTypedData(holderTypedData(fresh)) },
      },
      hr,
    )
    assert.equal(((await res.json()) as Verified).holder?.code, 'wrongCredential')
  } finally {
    s.close()
  }
})

test('refused: a grade proof (no holder) → 422; a revoked card → 409; a bad holderProof shape → 400; grade proofs say so', async () => {
  const s = setup()
  try {
    const hr = await s.key('HR PT Contoh')
    assert.equal((await s.req('/v1/holder/challenge', { package: GRADE }, hr)).status, 422)
    assert.equal((await s.req('/v1/holder/challenge', { package: REVOKED }, hr)).status, 409)
    assert.equal((await s.req('/v1/holder/challenge', { package: 'bukan bukti' }, hr)).status, 422)
    assert.equal((await s.req('/v1/verify', { package: CARD, holderProof: 'x' }, hr)).status, 400)
    const grade = (await (await s.req('/v1/verify', { package: GRADE }, hr)).json()) as Verified
    assert.equal(grade.holder?.code, 'notApplicable')
    assert.equal(grade.holder?.en, "Grade proofs aren't tied to a holder")
    assert.throws(() => parseHolderProof({ challenge: 1, signature: '0x' }))
    assert.equal(parseHolderProof(undefined), null)
  } finally {
    s.close()
  }
})

test('access log: a database from before holder proofs gains the column; old entries read as link only', () => {
  const db = new DatabaseSync(':memory:')
  db.exec(`create table access(
      id integer primary key autoincrement, ref text not null, kind text not null, key_id text not null, org text not null,
      endpoint text not null, at text not null, valid integer not null, outcome text not null,
      status_code text not null, status_label text not null, status_en text not null, disclosed text not null,
      purpose text, flag_reason text, flag_note text, flagged_at text)`)
  const scope = { ijazah: '1:sbt', ktm: '1:cards' }
  const secret = 'x'.repeat(32)
  const first = openAccessLog(db, { secret, scope })
  db.prepare(
    `insert into access(ref, kind, key_id, org, endpoint, at, valid, outcome, status_code, status_label, status_en, disclosed)
     values (?, 'ktm', 'k', 'HR', 'verify', ?, 1, 'aktif', 'AKTIF', 'Aktif', 'Active', '[]')`,
  ).run(first.refOf({ kind: 'ktm', id: 1 }), new Date().toISOString())
  const log = openAccessLog(db, { secret, scope })
  assert.equal(log.entries([{ kind: 'ktm', id: 1 }])[0]?.holderConfirmed, null)
})
