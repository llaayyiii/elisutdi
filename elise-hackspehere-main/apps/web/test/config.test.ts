import assert from 'node:assert/strict'
import { test } from 'node:test'
import { decodeDiplomaPackage, decodeGradePackage } from '@elise/credentials'
import { ATTESTER_AUDIENCE, campusAudience, verifyServiceToken } from '@elise/service-auth'
import { parseConfig } from '../lib/config.ts'
import { makeFormat } from '../lib/i18n/format.ts'
import { gradeLink } from '../lib/links.ts'
import { roundPhase } from '../lib/round.ts'

const S = 'x'.repeat(32)
const Z = `0x${'0'.repeat(64)}`
const H = `0x${'1'.repeat(64)}`

test('config: campus services, secrets, defaults', () => {
  const c = parseConfig({
    ELISE_SESSION_SECRET: S,
    CAMPUS_SERVICES: JSON.stringify({ 'KSA/S1-INFORMATIKA': { url: 'http://a/', secret: S, campus: 'Kampus A' } }),
    ATTESTER_URL: 'http://p/',
    ATTESTER_SECRET: S,
    VERIFIER_URL: 'http://v',
  })
  assert.deepEqual(c.campuses, [{ program: 'KSA/S1-INFORMATIKA', url: 'http://a', secret: S, campus: 'Kampus A', prodi: 'S1 INFORMATIKA' }])
  assert.deepEqual(c.attester, { url: 'http://p', secret: S })
  assert.equal(c.verifierUrl, 'http://v/')
  assert.deepEqual(c.semesters, [20242, 20251])
  assert.equal(c.demo, false)
  assert.equal(c.chain, null)
  assert.deepEqual([c.bankGateway, c.funds, c.bankUrl, c.identity], [null, [], null, null])
  assert.equal(c.ai, null)
  assert.deepEqual(parseConfig({ ELISE_SESSION_SECRET: S, AI_ASSISTANT_URL: 'http://ai/', AI_ASSISTANT_SECRET: S }).ai, {
    url: 'http://ai',
    secret: S,
  })
  assert.throws(() => parseConfig({ ELISE_SESSION_SECRET: S, AI_ASSISTANT_URL: 'http://ai/' }), /AI_ASSISTANT_SECRET/)
  const id = parseConfig({ ELISE_SESSION_SECRET: S, IDENTITY_RELAYER_URL: 'http://i/', IDENTITY_RELAYER_SECRET: S })
  assert.deepEqual(id.identity, { url: 'http://i', secret: S })
  assert.throws(() => parseConfig({ ELISE_SESSION_SECRET: S, IDENTITY_RELAYER_URL: 'http://i' }), /IDENTITY_RELAYER_SECRET/)
  assert.equal(c.governance, null)
  assert.deepEqual(parseConfig({ ELISE_SESSION_SECRET: S, GOVERNANCE_URL: 'http://g/', GOVERNANCE_SECRET: S }).governance, {
    url: 'http://g',
    secret: S,
  })
  assert.throws(() => parseConfig({ ELISE_SESSION_SECRET: S, GOVERNANCE_URL: 'http://g' }), /GOVERNANCE_SECRET/)
  const pay = parseConfig({
    ELISE_SESSION_SECRET: S,
    BANK_GATEWAY_URL: 'http://g/',
    BANK_GATEWAY_SECRET: S,
    FUND_SERVICES: JSON.stringify({
      PUSLAPDIK: { url: 'http://k/', secret: S, name: 'Puslapdik', agency: 'PUSLAPDIK' },
      PEMPROV: { url: 'http://p', secret: S },
    }),
    BANK_URL: 'http://b/',
  })
  assert.deepEqual([pay.bankGateway, pay.bankUrl], [{ url: 'http://g', secret: S }, 'http://b'])
  assert.deepEqual(pay.funds, [
    { code: 'PUSLAPDIK', url: 'http://k', secret: S, name: 'Puslapdik', agency: 'PUSLAPDIK' },
    { code: 'PEMPROV', url: 'http://p', secret: S, name: 'PEMPROV', agency: null },
  ])
  assert.throws(() => parseConfig({ ELISE_SESSION_SECRET: S, FUND_SERVICES: '{"X":{"url":"u"}}' }), /secret wajib/)
  assert.throws(() => parseConfig({ ELISE_SESSION_SECRET: S, BANK_GATEWAY_URL: 'http://g', BANK_GATEWAY_SECRET: 'pendek' }), /32/)
  assert.throws(() => parseConfig({}), /ELISE_SESSION_SECRET/)
  assert.throws(() => parseConfig({ ELISE_SESSION_SECRET: 'pendek' }), /32/)
  assert.throws(() => parseConfig({ ELISE_SESSION_SECRET: S, CAMPUS_SERVICES: '{"A":{"url":"u","secret":"pendek"}}' }), /32/)
  assert.throws(() => parseConfig({ ELISE_SESSION_SECRET: S, ATTESTER_URL: 'http://p' }), /ATTESTER_SECRET/)
  assert.throws(() => parseConfig({ ELISE_SESSION_SECRET: S, CONSORTIUM_RPC_URL: 'http://r' }), /CONSORTIUM_CHAIN_ID/)
})

test('round phases', () => {
  const r = { issuerSeal: Z, authoritySeal: Z, openedAt: 0, issuerRevealed: false, authorityRevealed: false }
  assert.equal(roundPhase(r), 'none')
  assert.equal(roundPhase({ ...r, issuerSeal: H }), 'waiting-authority')
  assert.equal(roundPhase({ ...r, issuerSeal: H, authoritySeal: H }), 'campus-reveal')
  assert.equal(roundPhase({ ...r, issuerSeal: H, authoritySeal: H, issuerRevealed: true }), 'waiting-reveal')
  assert.equal(roundPhase({ ...r, issuerSeal: H, authoritySeal: H, issuerRevealed: true, authorityRevealed: true }), 'closed')
})

test('grade links put the package in the fragment of /nilai/', () => {
  const pkg = {
    t: 'nilai' as const,
    v: 1 as const,
    programId: H as `0x${string}`,
    semesterId: 20251,
    record: { nimHash: H as `0x${string}`, courseCode: 'IF2201', credits: 3, letterGrade: 'B+', scoreX100: 7600, version: 1 },
    proof: [H as `0x${string}`],
  }
  const link = gradeLink('http://v', pkg)
  assert.ok(link.startsWith('http://v/nilai/#'))
  assert.deepEqual(decodeGradePackage(link), pkg)
  assert.throws(() => decodeDiplomaPackage(link))
})

test('semester labels', () => {
  assert.equal(makeFormat('id').semester(20251), 'Ganjil 2025/2026')
  assert.equal(makeFormat('id').semester(20242), 'Genap 2024/2025')
  assert.equal(makeFormat('en').semester(20251), 'Odd 2025/2026')
})

test('service tokens name the user and target one service', async () => {
  process.env.ELISE_SESSION_SECRET = S
  process.env.CAMPUS_SERVICES = JSON.stringify({ 'KSA/S1-INFORMATIKA': { url: 'http://a', secret: S } })
  const { subjectOf } = await import('../lib/services.ts')
  const student = {
    id: 1,
    login: '2305110002',
    name: 'S',
    role: 'mahasiswa' as const,
    program: 'KSA/S1-INFORMATIKA',
    nim: '2305110002',
    agency: null,
    wallet: null,
    superadmin: false,
  }
  assert.deepEqual(subjectOf(student), { sub: '2305110002', role: 'mahasiswa', program: 'KSA/S1-INFORMATIKA', nim: '2305110002' })
  assert.deepEqual(subjectOf({ ...student, login: 'pddikti', role: 'pemerintah', program: null, nim: null, agency: 'PDDIKTI' as const }), {
    sub: 'pddikti',
    role: 'pemerintah',
  })
  assert.deepEqual(subjectOf({ ...student, login: 'admin.ksa', role: 'admin', nim: '123' }), {
    sub: 'admin.ksa',
    role: 'admin',
    program: 'KSA/S1-INFORMATIKA',
  })
  // the superadmin carries its permission to the services; the flag on a non-government account carries nothing
  const sa = {
    ...student,
    login: 'superadmin',
    role: 'pemerintah' as const,
    program: null,
    nim: null,
    agency: 'KEMDIKTI' as const,
    superadmin: true,
  }
  assert.deepEqual(subjectOf(sa), { sub: 'superadmin', role: 'pemerintah', perms: ['superadmin'] })
  assert.equal(subjectOf({ ...student, superadmin: true }).perms, undefined)
  const { signServiceToken } = await import('@elise/service-auth')
  const t = signServiceToken(S, { ...subjectOf(student), aud: campusAudience('KSA/S1-INFORMATIKA') })
  assert.ok(verifyServiceToken(t, { secret: S, audience: campusAudience('KSA/S1-INFORMATIKA') }).ok)
  assert.equal(verifyServiceToken(t, { secret: S, audience: ATTESTER_AUDIENCE }).ok, false)
})

test('config: the public chain for /transparansi (optional)', () => {
  assert.equal(parseConfig({ ELISE_SESSION_SECRET: S }).publicChain, null)
  const c = parseConfig({
    ELISE_SESSION_SECRET: S,
    PUBLIC_RPC_URL: 'https://sepolia.base.org',
    PUBLIC_CHAIN_ID: '84532',
    PUBLIC_DEPLOYMENT: '/repo/docs/deployments/base-sepolia.json',
    PUBLIC_NETWORK_NAME: 'Base Sepolia',
    PUBLIC_EXPLORER_URL: 'https://sepolia.basescan.org/',
  })
  assert.deepEqual(c.publicChain, {
    rpcUrl: 'https://sepolia.base.org',
    chainId: 84532,
    deployment: '/repo/docs/deployments/base-sepolia.json',
    name: 'Base Sepolia',
    explorer: 'https://sepolia.basescan.org',
  })
  assert.throws(() => parseConfig({ ELISE_SESSION_SECRET: S, PUBLIC_RPC_URL: 'http://127.0.0.1:4702' }), /PUBLIC_CHAIN_ID/)
  assert.throws(
    () => parseConfig({ ELISE_SESSION_SECRET: S, PUBLIC_RPC_URL: 'http://127.0.0.1:4702', PUBLIC_CHAIN_ID: '84532' }),
    /PUBLIC_DEPLOYMENT/,
  )
})

test('config: Vercel defaults demo mode on unless ELISE_DEMO=0 is set', () => {
  assert.equal(parseConfig({ ELISE_SESSION_SECRET: S, VERCEL: '1' }).demo, true)
  assert.equal(parseConfig({ ELISE_SESSION_SECRET: S, VERCEL: '1' }).verifierUrl, 'https://elisutdi.vercel.app/verifikasi/')
  assert.equal(
    parseConfig({ ELISE_SESSION_SECRET: S, VERCEL: '1', VERCEL_PROJECT_PRODUCTION_URL: 'custom.vercel.app' }).verifierUrl,
    'https://custom.vercel.app/verifikasi/',
  )
  assert.equal(parseConfig({ ELISE_SESSION_SECRET: S, VERCEL: '1', ELISE_DEMO: '0' }).demo, false)
  assert.equal(parseConfig({ ELISE_SESSION_SECRET: S, VERCEL: '1', ELISE_DEMO: '0' }).verifierUrl, 'https://verify.utdi.me/')
  assert.equal(parseConfig({ ELISE_SESSION_SECRET: S, VERCEL: '1', ELISE_DEMO: '1' }).demo, true)
  assert.equal(parseConfig({ ELISE_SESSION_SECRET: S }).demo, false)
})
