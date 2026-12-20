import assert from 'node:assert/strict'
import { test } from 'node:test'
import { concat, type Hex, keccak256 } from 'viem'
import {
  callHash,
  decodeCall,
  encodeTemplate,
  explanationOf,
  explanationsFor,
  type GovernedDeployment,
  proposalFacts,
  templateArgs,
  templateProposalExplanation,
  UNNAMED_ADDRESS,
} from '../src/index.ts'

const a = (n: number) => `0x${n.toString(16).padStart(40, '0')}` as Hex
const DEP: GovernedDeployment = {
  council: a(1),
  anchor: a(2),
  sbt: a(3),
  payments: a(4),
  fund: a(5),
  cards: a(6),
  programCodes: ['KSA/S1-INFORMATIKA', 'KSB/S1-SISTEM-INFORMASI'],
}
const BANK2 = '0x71bE63f3384f5fb98995898A86B02Fb2426c5788' as Hex
const NAMES = {
  programs: { 'KSA/S1-INFORMATIKA': 'Kampus Simulasi A · S1 Informatika' },
  addresses: { [BANK2.toLowerCase()]: 'Bank mitra kedua (simulasi)' },
}
const call = (template: Parameters<typeof templateArgs>[1], params: Parameters<typeof templateArgs>[2]) =>
  encodeTemplate(DEP, template, templateArgs(DEP, template, params), { now: 1_800_000_000, delay: 120 })

test('callHash is keccak256(target ‖ data)', () => {
  const c = call('unpause', {})
  assert.equal(callHash(c.target, c.data), keccak256(concat([c.target, c.data])))
})

test('facts carry institution names from configuration, never an unnamed address', () => {
  const rotate = call('rotateIssuer', { program: 'KSA/S1-INFORMATIKA', account: a(99) })
  const f = proposalFacts(decodeCall(DEP, rotate.target, rotate.data), NAMES)
  assert.equal(f.template, 'rotateIssuer')
  assert.deepEqual(f.institutions, ['Kampus Simulasi A · S1 Informatika'])
  assert.deepEqual(
    f.args.map(x => x.value),
    ['Kampus Simulasi A · S1 Informatika', UNNAMED_ADDRESS],
  )
  assert.ok(!JSON.stringify(f).includes(a(99).slice(2)))

  const bank = call('grantBank', { account: BANK2 })
  const fb = proposalFacts(decodeCall(DEP, bank.target, bank.data), NAMES)
  assert.deepEqual(fb.institutions, ['Bank mitra kedua (simulasi)'])
  const text = templateProposalExplanation(fb)
  assert.match(text, /Bank mitra kedua \(simulasi\)/)
  assert.match(text, /mencatat pembayaran/)
  assert.doesNotMatch(text, /0x/)
})

test('a call outside the templates gets the fixed "outside the templates" text', () => {
  const data = '0xdeadbeef00000000000000000000000000000000000000000000000000000001' as Hex
  const f = proposalFacts(decodeCall(DEP, DEP.anchor, data), NAMES)
  assert.equal(f.template, null)
  assert.match(templateProposalExplanation(f), /bukan salah satu templat ELISE/)
})

test('an explanation matches only the call it was written for', () => {
  const c = call('setCardMaxValidity', { days: 540 })
  const other = call('setCardMaxValidity', { days: 600 })
  const published = [{ proposal: 0, callHash: callHash(c.target, c.data), text: 'x', origin: 'ai' as const, createdAt: '' }]
  assert.equal(explanationOf({ id: 0, ...c }, published)?.matches, true)
  assert.equal(explanationOf({ id: 0, ...other }, published)?.matches, false)
  assert.equal(explanationOf({ id: 1, ...c }, published), null)
  assert.deepEqual(Object.keys(explanationsFor([{ id: 0, ...c }], published)), ['0'])
  assert.match(templateProposalExplanation(proposalFacts(decodeCall(DEP, c.target, c.data), NAMES)), /540 hari/)
})
