import assert from 'node:assert/strict'
import { test } from 'node:test'
import { type Hex, keccak256, toHex } from 'viem'
import { privateKeyToAccount } from 'viem/accounts'
import {
  CARD_FIELDS,
  type CardChainReads,
  type CardDisclosure,
  type CardHolderPackage,
  cardClaims,
  cardFieldLabel,
  cardHash,
  claimsOf,
  DEFAULT_REVEALED,
  decodeCardPackage,
  encodeCardPackage,
  fieldDigest,
  type OnChainCard,
  photoMatches,
  recoverCardSigner,
  shareCard,
  verifyCardPackage,
} from '../src/index.ts'

const campus = privateKeyToAccount('0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d')
const other = privateKeyToAccount('0x7c852118294e51e653712a81e05800f419141751be58f605c371e15141b007a6')
const holder = '0xdD2FD4581271e230360230F9337D5c0430Bf44C0' as Hex
const programId = keccak256(toHex('KSA/S1-INFORMATIKA'))
const salt = (n: number) => `0x${n.toString(16).padStart(32, '0')}` as Hex
const PHOTO = `0x${'ab'.repeat(32)}` as Hex

const VALUES: Record<(typeof CARD_FIELDS)[number], string> = {
  nama: 'Dimas Pratama',
  nim: '2305110003',
  email: 'dimas.pratama@mhs.kampus-a.example',
  prodi: 'Informatika',
  fakultas: 'Fakultas Ilmu Komputer',
  jenjang: 'S1',
  angkatan: '2023',
  foto: PHOTO,
}

async function makeCard(signer = campus): Promise<{ pkg: CardHolderPackage; onChain: OnChainCard }> {
  const disclosures: CardDisclosure[] = CARD_FIELDS.map((field, i) => ({ field, salt: salt(i + 1), value: VALUES[field] }))
  const claims = cardClaims({ programId, issuer: campus.address, issuerName: 'Kampus Simulasi A', holder, status: 'aktif', disclosures })
  const signature = await signer.signMessage({ message: { raw: cardHash(claims) } })
  const onChain: OnChainCard = {
    programId,
    cardHash: cardHash(claims),
    subject: keccak256(toHex('nim|salt')),
    reasonHash: `0x${'0'.repeat(64)}`,
    holder,
    issuer: campus.address,
    semesterId: 20251,
    issuedAt: 1_800_000_000,
    validUntil: 1_815_000_000,
    revokedAt: 0,
    replacedBy: 0,
  }
  return { pkg: { cardId: 3, claims, signature, disclosures }, onChain }
}

const reads = (onChain: OnChainCard, over: Partial<CardChainReads> = {}): CardChainReads => ({
  card: onChain,
  state: 'AKTIF',
  programIssuer: campus.address,
  semesterStatus: 'SELARAS',
  ...over,
})

const status = (r: { checks: { id: string; status: string }[] }, id: string) => r.checks.find(c => c.id === id)?.status

test('claims commit to every field through its salted digest, in a fixed order', async () => {
  const { pkg } = await makeCard()
  assert.equal(pkg.claims.digests.length, CARD_FIELDS.length)
  assert.equal(pkg.claims.digests[1], fieldDigest({ field: 'nim', salt: salt(2), value: '2305110003' }))
  // the field name is part of the digest: the same value under another field gives another digest
  assert.notEqual(fieldDigest({ field: 'nama', salt: salt(1), value: 'x' }), fieldDigest({ field: 'prodi', salt: salt(1), value: 'x' }))
  assert.equal(await recoverCardSigner(pkg.claims, pkg.signature), campus.address)
  // no date of birth, NIK or address can even be expressed
  assert.deepEqual([...CARD_FIELDS], ['nama', 'nim', 'email', 'prodi', 'fakultas', 'jenjang', 'angkatan', 'foto'])
})

test('a shared package hides the fields not chosen and round-trips through the link', async () => {
  const { pkg, onChain } = await makeCard()
  const shared = shareCard(pkg, DEFAULT_REVEALED)
  const link = `https://verifier.example/ktm/#${encodeCardPackage(shared)}`
  assert.ok(!link.includes('2305110003'), 'NIM is not in the link')
  assert.ok(!link.includes('dimas.pratama'), 'nor the e-mail')
  assert.ok(link.length < 1100, `small enough for a printed QR (${link.length})`)
  const back = decodeCardPackage(link)
  assert.deepEqual(back, shared)
  assert.equal(cardHash(claimsOf(back, onChain)), onChain.cardHash, 'the verifier rebuilds the signed claims')
  assert.deepEqual(
    back.entries.filter(e => 'value' in e).map(e => e.field),
    ['nama', 'prodi', 'fakultas', 'jenjang', 'angkatan', 'foto'],
  )
})

test('verify: an untouched card is aktif, with hidden fields counted and nothing else revealed', async () => {
  const { pkg, onChain } = await makeCard()
  const shared = decodeCardPackage(encodeCardPackage(shareCard(pkg, ['nama', 'foto'])))
  const r = await verifyCardPackage(shared, reads(onChain))
  assert.equal(r.outcome, 'aktif')
  assert.ok(r.authentic)
  assert.ok(
    r.checks.every(c => c.status === 'ok'),
    JSON.stringify(r.checks),
  )
  assert.deepEqual(
    r.revealed.map(f => [f.field, f.value]),
    [
      ['nama', 'Dimas Pratama'],
      ['foto', PHOTO],
    ],
  )
  assert.deepEqual(r.hidden, ['nim', 'email', 'prodi', 'fakultas', 'jenjang', 'angkatan'])
})

test('verify: any tampering makes the card palsu', async () => {
  const { pkg, onChain } = await makeCard()
  const shared = shareCard(pkg, DEFAULT_REVEALED)
  const edit = (f: (p: typeof shared) => void) => {
    const copy = structuredClone(shared)
    f(copy)
    return copy
  }
  const cases = {
    'revealed value': edit(p => {
      const e = p.entries[0] as CardDisclosure
      e.value = 'Dimas Pratama Putra'
    }),
    'hidden digest': edit(p => {
      p.entries[1] = { field: 'nim', digest: fieldDigest({ field: 'nim', salt: salt(2), value: '2305119999' }) }
    }),
    status: edit(p => {
      p.status = 'cuti'
    }),
    'issuer name': edit(p => {
      p.issuerName = 'Kampus Lain'
    }),
  }
  for (const [what, p] of Object.entries(cases)) {
    const r = await verifyCardPackage(p, reads(onChain))
    assert.equal(r.outcome, 'palsu', what)
    assert.equal(status(r, 'integrity'), 'fail', what)
  }

  // another card id reads another card's record, whose hash this content can't match
  const otherCard = await makeCard()
  const swapped = await verifyCardPackage(
    edit(p => (p.cardId = 4)),
    reads({ ...otherCard.onChain, cardHash: keccak256(toHex('kartu lain')) }),
  )
  assert.equal(swapped.outcome, 'palsu')

  // a character changed in the link itself is either undecodable or palsu
  const link = encodeCardPackage(shared)
  const i = link.length - 30
  const flipped = `${link.slice(0, i)}${link[i] === 'A' ? 'B' : 'A'}${link.slice(i + 1)}`
  let outcome = 'undecodable'
  try {
    outcome = (await verifyCardPackage(decodeCardPackage(flipped), reads(onChain))).outcome
  } catch {}
  assert.ok(['undecodable', 'palsu'].includes(outcome), outcome)
})

test('verify: a card signed by another key is palsu even if its hash were recorded', async () => {
  const { pkg, onChain } = await makeCard(other)
  const r = await verifyCardPackage(shareCard(pkg, DEFAULT_REVEALED), reads(onChain))
  assert.equal(status(r, 'integrity'), 'ok')
  assert.equal(status(r, 'issuer'), 'fail')
  assert.equal(r.outcome, 'palsu')
})

test('verify: on-chain state decides kedaluwarsa, dicabut, digantikan, tidak ditemukan', async () => {
  const { pkg, onChain } = await makeCard()
  const shared = shareCard(pkg, DEFAULT_REVEALED)
  const expired = await verifyCardPackage(shared, reads(onChain, { state: 'KEDALUWARSA' }))
  assert.equal(expired.outcome, 'kedaluwarsa')
  assert.ok(expired.authentic)
  const reason = keccak256(toHex('Mengundurkan diri'))
  const revoked = await verifyCardPackage(shared, reads({ ...onChain, revokedAt: 1_801_000_000, reasonHash: reason }, { state: 'DICABUT' }))
  assert.equal(revoked.outcome, 'dicabut')
  assert.match(revoked.checks.find(c => c.id === 'state')?.tech ?? '', new RegExp(reason))
  const replaced = await verifyCardPackage(shared, reads({ ...onChain, replacedBy: 7 }, { state: 'DIGANTIKAN' }))
  assert.equal(replaced.outcome, 'digantikan')
  assert.match(replaced.checks.find(c => c.id === 'state')?.detail ?? '', /#7/)
  const missing = await verifyCardPackage(shared, { card: null, state: 'TIDAK_ADA', programIssuer: campus.address })
  assert.equal(missing.outcome, 'tidak-ditemukan')
})

test('verify: a rotated key and a semester under revision are notes, not failures', async () => {
  const { pkg, onChain } = await makeCard()
  const r = await verifyCardPackage(shareCard(pkg, []), reads(onChain, { programIssuer: other.address, semesterStatus: 'SELISIH' }))
  assert.equal(r.outcome, 'aktif')
  assert.equal(status(r, 'issuerCurrent'), 'warn')
  assert.equal(status(r, 'enrolment'), 'warn')
  assert.equal(r.revealed.length, 0)
})

test('verify: the anchored proof backs the card, waits for a newer card, and overrides an RPC that hides a revocation', async () => {
  const { pkg, onChain } = await makeCard()
  const shared = shareCard(pkg, DEFAULT_REVEALED)
  const { subject: _s, reasonHash: _r, ...stored } = onChain
  const proven = (over: Partial<OnChainCard> = {}) => ({ state: 'proven' as const, blockNumber: 42n, ...stored, ...over })

  // without a proof there is no anchored check and the card is only provisional; with a matching proof it is ok
  let r = await verifyCardPackage(shared, reads(onChain))
  assert.equal(status(r, 'anchored'), undefined)
  assert.equal(r.provisional, true)
  r = await verifyCardPackage(shared, reads(onChain, { anchored: proven() }))
  assert.equal(r.outcome, 'aktif')
  assert.equal(r.provisional, false)
  assert.equal(status(r, 'anchored'), 'ok')
  assert.match(r.checks.find(c => c.id === 'anchored')?.tech ?? '', /blok konsorsium #42/)

  // a card issued after the latest anchor: still aktif from the RPC, the proof is pending
  r = await verifyCardPackage(
    shared,
    reads(onChain, { anchored: proven({ issuedAt: 0, cardHash: `0x${'0'.repeat(64)}`, holder: `0x${'0'.repeat(40)}` }) }),
  )
  assert.equal(r.outcome, 'aktif')
  assert.equal(r.provisional, true)
  assert.equal(status(r, 'anchored'), 'warn')
  assert.match(r.checks.find(c => c.id === 'anchored')?.detail ?? '', /setelah salinan terakhir/)

  // the proof could not be made (public chain down): a note, not a failure
  r = await verifyCardPackage(
    shared,
    reads(onChain, { anchored: { state: 'unavailable', reason: 'jaringan publik tidak bisa dihubungi' } }),
  )
  assert.equal(r.outcome, 'aktif')
  assert.equal(r.provisional, true)
  assert.equal(status(r, 'anchored'), 'warn')

  // revoked or renewed after the anchor: the RPC's newer state shows, the proof notes it is not copied yet
  r = await verifyCardPackage(shared, reads({ ...onChain, revokedAt: 1_801_000_000 }, { state: 'DICABUT', anchored: proven() }))
  assert.equal(r.outcome, 'dicabut')
  assert.equal(r.provisional, false) // only an aktif card can be provisional
  assert.equal(status(r, 'anchored'), 'warn')
  assert.match(r.checks.find(c => c.id === 'anchored')?.detail ?? '', /pencabutan terbaru belum tersalin/)
  r = await verifyCardPackage(shared, reads({ ...onChain, validUntil: 1_830_000_000, semesterId: 20252 }, { anchored: proven() }))
  assert.equal(r.outcome, 'aktif')
  assert.equal(r.provisional, false) // the card itself is proven; only the renewal waits for the next anchor
  assert.match(r.checks.find(c => c.id === 'anchored')?.detail ?? '', /perpanjangan/)

  // an RPC that hides a revocation the anchored block already has: the card reads dicabut, the check fails
  r = await verifyCardPackage(shared, reads(onChain, { anchored: proven({ revokedAt: 1_801_000_000 }) }))
  assert.equal(r.outcome, 'dicabut')
  assert.equal(status(r, 'anchored'), 'fail')
  assert.equal(status(r, 'state'), 'fail')
  r = await verifyCardPackage(shared, reads(onChain, { anchored: proven({ replacedBy: 9 }) }))
  assert.equal(r.outcome, 'digantikan')

  // an RPC that serves another card hash than the anchored one: not authentic
  r = await verifyCardPackage(shared, reads(onChain, { anchored: proven({ cardHash: keccak256(toHex('kartu lain')) }) }))
  assert.equal(r.outcome, 'palsu')
  assert.equal(r.authentic, false)
  assert.equal(status(r, 'anchored'), 'fail')
})

test('photo match compares the SHA-256 of the checker’s image with the revealed photo field', async () => {
  const { pkg } = await makeCard()
  assert.equal(photoMatches(shareCard(pkg, ['foto']), PHOTO), true)
  assert.equal(photoMatches(shareCard(pkg, ['foto']), `0x${'cd'.repeat(32)}`), false)
  assert.equal(photoMatches(shareCard(pkg, ['nama']), PHOTO), null)
})

test('decode rejects other packages and malformed entries', async () => {
  const { pkg } = await makeCard()
  const good = JSON.parse(Buffer.from(encodeCardPackage(shareCard(pkg, ['nama'])), 'base64url').toString())
  const enc = (v: unknown) => Buffer.from(JSON.stringify(v)).toString('base64url')
  assert.throws(() => decodeCardPackage('bukan-paket'), /Bukan paket KTM/)
  assert.throws(() => decodeCardPackage(enc({ ...good, t: 'nilai' })), /Bukan paket KTM/)
  assert.throws(() => decodeCardPackage(enc({ ...good, v: 2 })), /Versi paket KTM/)
  assert.throws(() => decodeCardPackage(enc({ ...good, s: 'lulus' })), /tidak lengkap/)
  assert.throws(() => decodeCardPackage(enc({ ...good, f: good.f.slice(1) })), /tidak lengkap/)
  assert.throws(() => decodeCardPackage(enc({ ...good, f: [good.f[0], good.f[1].slice(0, 10), ...good.f.slice(2)] })), /tidak lengkap/)
  assert.throws(() => decodeCardPackage(enc({ ...good, g: 'AAAA' })), /tidak lengkap/)
})

test('English: check details and field labels in the reader’s language; the Indonesian default stays', async () => {
  const { pkg, onChain } = await makeCard()
  const shared = decodeCardPackage(encodeCardPackage(shareCard(pkg, ['nama', 'prodi'])))
  const en = await verifyCardPackage(shared, reads(onChain), 'en')
  assert.match(en.checks.find(c => c.id === 'found')?.detail ?? '', /is recorded on the ELISE network/)
  assert.match(en.checks.find(c => c.id === 'state')?.detail ?? '', /^Valid until \w+ \d+, \d{4}$/)
  assert.match(en.checks.find(c => c.id === 'enrolment')?.detail ?? '', /semester report verified by the campus and PDDikti/)
  assert.deepEqual(
    en.revealed.map(f => f.label),
    ['Name', 'Study programme'],
  )
  const id = await verifyCardPackage(shared, reads(onChain))
  assert.match(id.checks.find(c => c.id === 'found')?.detail ?? '', /tercatat di jaringan ELISE/)
  assert.equal(cardFieldLabel('angkatan', 'en'), 'Intake year')
  assert.equal(cardFieldLabel('angkatan', 'id'), 'Angkatan')
  for (const f of CARD_FIELDS) assert.ok(cardFieldLabel(f, 'en') && cardFieldLabel(f, 'id'))
})
