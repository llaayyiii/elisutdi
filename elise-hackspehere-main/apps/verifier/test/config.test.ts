import assert from 'node:assert/strict'
import { test } from 'node:test'
import { type ConsortiumDeployment, type PublicDeployment, programIdOf } from '@elise/chain'
import { configFromDeployments, defaultNames } from '../scripts/config-from-deployments.ts'
import { findProgram, parseConfig, programLabel } from '../src/lib/config.ts'

const a = (n: number) => `0x${n.toString(16).padStart(40, '0')}` as `0x${string}`
const good = {
  consortiumRpc: 'https://rpc.konsorsium.example',
  consortiumChainId: 910001,
  publicRpc: 'https://sepolia.base.org',
  publicChainId: 84532,
  sbt: a(1),
  anchor: a(2),
  documents: a(3),
  anchorRegistry: a(4),
  programs: [{ programId: programIdOf('KSA/S1-INFORMATIKA'), campus: 'Kampus Simulasi A', prodi: 'S1 Informatika', extra: 1 }],
}

test('parseConfig accepts a complete config and drops unknown program fields', () => {
  const c = parseConfig(good)
  assert.equal(c.publicChainId, 84532)
  assert.deepEqual(c.programs[0], { programId: programIdOf('KSA/S1-INFORMATIKA'), campus: 'Kampus Simulasi A', prodi: 'S1 Informatika' })
  assert.deepEqual(parseConfig({ ...good, programs: undefined }).programs, [])
  // PaymentLedger and EducationFund are optional (older config.json files), but must be addresses when present
  assert.deepEqual([c.payments, c.fund], [null, null])
  assert.equal(parseConfig({ ...good, payments: a(5), fund: a(6) }).fund, a(6))
  assert.throws(() => parseConfig({ ...good, payments: 'bukan' }), /payments/)
  assert.equal(c.cards, null)
  assert.equal(parseConfig({ ...good, cards: a(7) }).cards, a(7))
  assert.throws(() => parseConfig({ ...good, cards: '0x1' }), /cards/)
  assert.equal(c.portalUrl, null)
  assert.equal(parseConfig({ ...good, portalUrl: 'https://portal.example/' }).portalUrl, 'https://portal.example')
  assert.throws(() => parseConfig({ ...good, portalUrl: 'javascript:alert(1)' }), /portalUrl/)
  // the public chain's name and explorer: optional (a local anvil has neither)
  assert.deepEqual([c.publicName, c.publicExplorer], [null, null])
  const base = parseConfig({ ...good, publicName: 'Base Sepolia', publicExplorer: 'https://sepolia.basescan.org/' })
  assert.deepEqual([base.publicName, base.publicExplorer], ['Base Sepolia', 'https://sepolia.basescan.org'])
  assert.throws(() => parseConfig({ ...good, publicExplorer: 'javascript:alert(1)' }), /publicExplorer/)
  assert.throws(() => parseConfig({ ...good, publicName: 42 }), /publicName/)
  assert.equal(c.explainUrl, null)
  assert.equal(parseConfig({ ...good, explainUrl: 'http://127.0.0.1:4724/' }).explainUrl, 'http://127.0.0.1:4724')
  assert.throws(() => parseConfig({ ...good, explainUrl: 'file:///etc' }), /explainUrl/)
})

test('parseConfig names every bad field', () => {
  assert.throws(
    () => parseConfig(null),
    /consortiumRpc, publicRpc, consortiumChainId, publicChainId, sbt, anchor, documents, anchorRegistry/,
  )
  assert.throws(
    () => parseConfig({ ...good, publicRpc: 'ftp://x', sbt: '0x12', consortiumChainId: '1' }),
    /config.json is invalid: publicRpc, consortiumChainId, sbt$/,
  )
  assert.throws(() => parseConfig({ ...good, programs: [{ programId: '0x1', campus: 'A', prodi: 'B' }] }), /programs/)
})

test('program lookup and label, with a fallback for unknown programs', () => {
  const c = parseConfig(good)
  assert.equal(findProgram(c, programIdOf('KSA/S1-INFORMATIKA').toUpperCase().replace('0X', '0x'))?.campus, 'Kampus Simulasi A')
  assert.equal(programLabel(c, programIdOf('KSA/S1-INFORMATIKA')), 'Kampus Simulasi A · S1 Informatika')
  assert.match(programLabel(c, programIdOf('LAIN')), /^Programme 0x[0-9a-f]{8}…[0-9a-f]{6}$/)
  assert.match(programLabel(c, programIdOf('LAIN'), 'id'), /^Prodi 0x[0-9a-f]{8}…[0-9a-f]{6}$/)
})

test('configFromDeployments maps Deploy.s.sol output, with given or derived program names', () => {
  const consortium = {
    chainId: 910001,
    sbt: a(1),
    anchor: a(2),
    documents: a(3),
    programCodes: ['KSA/S1-INFORMATIKA', 'KSB/S1-SISTEM-INFORMASI'],
  } as ConsortiumDeployment
  const pub: PublicDeployment = { chainId: 84532, council: a(9), anchorRegistry: a(4) }
  const c = configFromDeployments(consortium, pub, {
    consortiumRpc: 'http://127.0.0.1:9545',
    publicRpc: 'https://sepolia.base.org',
    names: { 'KSA/S1-INFORMATIKA': { campus: 'Kampus Simulasi A', prodi: 'S1 Informatika' } },
  })
  assert.equal(c.anchorRegistry, a(4))
  assert.equal(c.documents, a(3))
  assert.deepEqual(
    c.programs.map(p => [p.programId, p.campus, p.prodi]),
    [
      [programIdOf('KSA/S1-INFORMATIKA'), 'Kampus Simulasi A', 'S1 Informatika'],
      [programIdOf('KSB/S1-SISTEM-INFORMASI'), 'KSB', 'S1 Sistem Informasi'],
    ],
  )
  assert.deepEqual(defaultNames('TANPA-GARIS'), { campus: 'TANPA-GARIS', prodi: 'TANPA-GARIS' })
})

test('pinned validators: optional, validated, and taken from the docs/deployments file for the consortium chain', async () => {
  assert.deepEqual(parseConfig(good).validators, [])
  const v = [
    { address: a(11), name: 'Kemdikti' },
    { address: a(12), name: 'LLDIKTI' },
  ]
  assert.deepEqual(
    parseConfig({ ...good, validators: v }).validators.map(x => x.name),
    ['Kemdikti', 'LLDIKTI'],
  )
  assert.throws(() => parseConfig({ ...good, validators: [{ address: '0x12', name: 'X' }] }), /validators/)
  assert.throws(() => parseConfig({ ...good, validators: [v[0], v[0]] }), /validators/)
  assert.throws(() => parseConfig({ ...good, validators: [{ address: a(1), name: '' }] }), /validators/)

  const { readValidators, CONSORTIUM_VALIDATORS_FILE } = await import('@elise/chain/node')
  const pinned = readValidators(CONSORTIUM_VALIDATORS_FILE, 902026)
  assert.deepEqual(
    pinned.map(x => x.name),
    ['Kemdikti', 'LLDIKTI', 'PTN', 'PTS'],
  )
  assert.throws(() => readValidators(CONSORTIUM_VALIDATORS_FILE, 31337), /chain 902026, bukan 31337/)
})
