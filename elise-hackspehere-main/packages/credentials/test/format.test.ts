import assert from 'node:assert/strict'
import { test } from 'node:test'
import { decimalId, scoreX100Id } from '../src/format.ts'

test('scores and GPA in Indonesian notation', () => {
  assert.equal(decimalId('3.2'), '3,20')
  assert.equal(decimalId(78), '78,00')
  assert.equal(decimalId('72.5'), '72,50')
  assert.equal(decimalId('abc'), 'abc')
  assert.equal(decimalId(''), '')
  assert.equal(scoreX100Id(7600), '76,00')
  assert.equal(scoreX100Id(10000), '100,00')
})
