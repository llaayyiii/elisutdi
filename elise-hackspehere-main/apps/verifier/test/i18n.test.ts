import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createT, MESSAGES, pickLocale, placeholdersOf } from '../src/lib/i18n.ts'

test('English and Indonesian have the same keys and placeholders, and no empty text', () => {
  const en = MESSAGES.en
  const id = MESSAGES.id
  assert.deepEqual(Object.keys(id).sort(), Object.keys(en).sort())
  for (const [k, v] of Object.entries(en)) {
    const other = id[k as keyof typeof id]
    assert.ok(v.trim(), `en ${k} is empty`)
    assert.ok(other.trim(), `id ${k} is empty`)
    assert.deepEqual(placeholdersOf(other), placeholdersOf(v), `placeholders of ${k}`)
  }
})

test('the language: ?lang= first, then the stored choice, then English', () => {
  assert.equal(pickLocale('', null), 'en')
  assert.equal(pickLocale('?lang=id', null), 'id')
  assert.equal(pickLocale('?lang=en', 'id'), 'en')
  assert.equal(pickLocale('', 'id'), 'id')
  assert.equal(pickLocale('?lang=fr', 'xx'), 'en')
})

test('placeholders are filled, numbers formatted for the locale', () => {
  assert.equal(
    createT('en')('diploma.courses.some', { shown: 2, total: 1200 }),
    '2 of 1,200 courses, each proven against a verified semester report.',
  )
  assert.equal(createT('id')('diploma.courses.some', { shown: 2, total: 1200 }).startsWith('2 dari 1.200'), true)
})
