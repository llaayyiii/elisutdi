import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createT, defineMessages, LOCALES, mergeMessages, placeholdersOf } from '../lib/i18n/core.ts'
import { makeFormat } from '../lib/i18n/format.ts'
import { AREAS, type Messages, messages, pickAreas, ROOT_AREAS } from '../lib/i18n/messages/index.ts'
import { rich } from '../lib/i18n/rich.ts'

test('every key exists in both locales, with the same placeholders and the same shape', () => {
  const en = Object.keys(messages.en).sort()
  const id = Object.keys(messages.id).sort()
  assert.deepEqual(id, en, 'en and id have different keys')
  for (const k of en) {
    const e = messages.en[k as keyof typeof messages.en]
    const i = messages.id[k as keyof typeof messages.id]
    assert.equal(typeof i, typeof e, `${k}: one locale is a plural, the other is not`)
    assert.deepEqual(placeholdersOf(i), placeholdersOf(e), `${k}: placeholders differ`)
    for (const text of typeof e === 'string'
      ? [e, i as string]
      : [e.one, e.other, (i as { one: string }).one, (i as { other: string }).other])
      assert.ok(text.trim().length > 0, `${k}: empty text`)
  }
})

test('every key starts with the name of the area it lives in', () => {
  for (const [area, section] of Object.entries(AREAS))
    for (const k of Object.keys(section.en)) assert.ok(k.startsWith(`${area}.`), `${k} is in area ${area}`)
})

test('the same key in two sections is refused', () => {
  const a = defineMessages({ en: { 'x.a': 'A' }, id: { 'x.a': 'A' } })
  assert.throws(() => mergeMessages(a, a), /defined twice/)
})

test('t fills placeholders, formats numbers per locale and picks plurals', () => {
  const s = defineMessages({
    en: { 'x.hi': 'Hi {name}, {n} left', 'x.rows': { one: '{count} row', other: '{count} rows' } },
    id: { 'x.hi': 'Halo {name}, sisa {n}', 'x.rows': { one: '{count} baris', other: '{count} baris' } },
  })
  const en = createT<typeof s.en>(s.en, 'en')
  const id = createT<typeof s.en>(s.id, 'id')
  assert.equal(en('x.hi', { name: 'Siti', n: 1200 }), 'Hi Siti, 1,200 left')
  assert.equal(id('x.hi', { name: 'Siti', n: 1200 }), 'Halo Siti, sisa 1.200')
  assert.equal(en('x.rows', { count: 1 }), '1 row')
  assert.equal(en('x.rows', { count: 3 }), '3 rows')
  assert.equal(id('x.rows', { count: 3 }), '3 baris')
  // @ts-expect-error a message with placeholders needs its values
  assert.equal(en('x.hi'), 'Hi {name}, {n} left')
  // @ts-expect-error unknown keys do not typecheck; at runtime the key comes back
  assert.equal(en('x.nope'), 'x.nope')
})

test('a section whose Indonesian side misses or adds a key does not typecheck', () => {
  // @ts-expect-error 'x.b' is missing in id
  defineMessages({ en: { 'x.a': 'A', 'x.b': 'B' }, id: { 'x.a': 'A' } })
  // @ts-expect-error 'x.c' is not an English key
  defineMessages({ en: { 'x.a': 'A' }, id: { 'x.a': 'A', 'x.c': 'C' } })
})

test('the catalog translator knows every root key in both locales', () => {
  for (const locale of LOCALES) {
    const t = createT<Messages>(messages[locale], locale)
    assert.notEqual(t('shell.nav.home'), 'shell.nav.home')
    const root = pickAreas(locale, ROOT_AREAS)
    assert.ok('common.techDetails' in root && !('kampus.area' in root))
  }
})

test('formats: en-US notation for English, id-ID for Indonesian, rupiah in both', () => {
  const en = makeFormat('en')
  const id = makeFormat('id')
  assert.equal(en.decimal(3.2), '3.20')
  assert.equal(id.decimal(3.2), '3,20')
  assert.equal(en.rupiah(4_800_000), 'Rp 4,800,000')
  assert.equal(id.rupiah(4_800_000), 'Rp 4.800.000')
  assert.equal(en.semester(20251), 'Odd 2025/2026')
  assert.equal(id.semester(20242), 'Genap 2024/2025')
  assert.equal(en.duration(80), '1 min 20 s')
  assert.equal(id.duration(6 * 86_400 + 23 * 3600), '6 hari 23 jam')
  assert.equal(en.gpa(null), '-')
  assert.equal(en.dateTime(''), '-')
  assert.match(en.date('2026-11-21T03:00:00Z'), /Nov 21, 2026/)
  assert.match(id.date('2026-11-21T03:00:00Z'), /21 Nov 2026/)
})

test('rich wraps tagged chunks', () => {
  const out = rich('Use <b>{x}</b> now', { b: c => `[${c}]` }) as unknown[]
  assert.equal(out.length, 3)
  assert.equal(out[0], 'Use ')
  assert.equal(out[2], ' now')
})
