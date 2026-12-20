import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  canRead,
  canSubmit,
  checkLogin,
  checkToken,
  issueToken,
  PDDIKTI,
  PEMPROV,
  PUSLAPDIK,
  parseFeederPasswords,
  sameSecret,
} from '../src/auth.ts'

test('FEEDER_PASSWORDS: JSON and CODE=secret pairs', () => {
  const json = parseFeederPasswords('{"PDDIKTI":"p","KSA/S1-INFORMATIKA":"a","EMPTY":""}')
  assert.deepEqual(
    [...json],
    [
      ['PDDIKTI', 'p'],
      ['KSA/S1-INFORMATIKA', 'a'],
    ],
  )
  const pairs = parseFeederPasswords('PDDIKTI=p; KSA/S1-INFORMATIKA=a=b\nKSB/S1-SISTEM-INFORMASI=c,broken')
  assert.deepEqual(
    [...pairs],
    [
      ['PDDIKTI', 'p'],
      ['KSA/S1-INFORMATIKA', 'a=b'],
      ['KSB/S1-SISTEM-INFORMASI', 'c'],
    ],
  )
  assert.equal(parseFeederPasswords(undefined).size, 0)
  assert.throws(() => parseFeederPasswords('{bad'), /JSON/)
  assert.throws(() => parseFeederPasswords('{"x":1}x'), /JSON/)
})

test('login needs the account’s own secret', () => {
  const pw = parseFeederPasswords('PDDIKTI=p,KSA/S1-INFORMATIKA=a')
  assert.ok(checkLogin(pw, 'KSA/S1-INFORMATIKA', 'a'))
  assert.ok(!checkLogin(pw, 'KSA/S1-INFORMATIKA', 'p')) // another account's secret
  assert.ok(!checkLogin(pw, 'KSB/S1-SISTEM-INFORMASI', 'a')) // account without a secret
  assert.ok(!checkLogin(pw, 'PDDIKTI', undefined))
  assert.ok(!sameSecret('ab', 'abc') && !sameSecret(1, '1') && sameSecret('abc', 'abc'))
})

test('permissions: campus submits only its own program, only PDDikti reads', () => {
  assert.ok(canSubmit('KSA/S1-INFORMATIKA', 'KSA/S1-INFORMATIKA'))
  assert.ok(!canSubmit('KSA/S1-INFORMATIKA', 'KSB/S1-SISTEM-INFORMASI'))
  assert.ok(!canSubmit(PDDIKTI, PDDIKTI))
  assert.ok(canRead(PDDIKTI) && !canRead('KSA/S1-INFORMATIKA'))
  assert.ok(canRead(PUSLAPDIK) && !canSubmit(PUSLAPDIK, PUSLAPDIK))
  assert.ok(canRead(PEMPROV) && !canSubmit(PEMPROV, PEMPROV))
})

test('tokens: signed, expiring, bound to the secret', () => {
  const t = issueToken('s', 'KSA/S1-INFORMATIKA', 1000, 0)
  assert.equal(checkToken('s', t, 999), 'KSA/S1-INFORMATIKA')
  assert.equal(checkToken('s', t, 1000), null)
  assert.equal(checkToken('other', t, 0), null)
  const [b, sig] = t.split('.')
  const forged = `${Buffer.from('PDDIKTI.999999').toString('base64url')}.${sig}`
  assert.equal(checkToken('s', forged, 0), null)
  assert.equal(checkToken('s', `${b}.`, 0), null)
  assert.equal(checkToken('s', undefined), null)
})
