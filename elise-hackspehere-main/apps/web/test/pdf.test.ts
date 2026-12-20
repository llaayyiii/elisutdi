import assert from 'node:assert/strict'
import { test } from 'node:test'
import { imagesPdf } from '../lib/pdf.ts'

test('imagesPdf: one ID-1 page per image, valid xref offsets', () => {
  const jpeg = (n: number) => Uint8Array.from([0xff, 0xd8, n, 0xff, 0xd9])
  const bytes = imagesPdf(
    [
      { jpeg: jpeg(1), width: 1011, height: 638 },
      { jpeg: jpeg(2), width: 1011, height: 638 },
    ],
    85.6,
    54,
  )
  const text = new TextDecoder('latin1').decode(bytes)
  assert.ok(text.startsWith('%PDF-1.4'))
  assert.ok(text.trimEnd().endsWith('%%EOF'))
  assert.match(text, /\/Count 2/)
  assert.equal(text.match(/\/MediaBox \[0 0 242\.65 153\.07\]/g)?.length, 2, '85.6 × 54 mm in points')
  assert.equal(text.match(/\/Filter \/DCTDecode/g)?.length, 2)

  const xref = Number(/startxref\n(\d+)/.exec(text)?.[1])
  assert.ok(text.slice(xref).startsWith('xref'))
  const entries = text.slice(xref).split('\n').slice(3, 11)
  entries.forEach((line, i) => {
    const offset = Number(line.slice(0, 10))
    assert.ok(text.slice(offset).startsWith(`${i + 1} 0 obj`), `object ${i + 1} at ${offset}`)
  })
})

test('imagesPdf: a page can carry its own size (landscape diploma, portrait transcript)', () => {
  const jpeg = Uint8Array.from([0xff, 0xd8, 0xff, 0xd9])
  const text = new TextDecoder('latin1').decode(
    imagesPdf(
      [
        { jpeg, width: 3508, height: 2480 },
        { jpeg, width: 2480, height: 3508, widthMm: 210, heightMm: 297 },
      ],
      297,
      210,
    ),
  )
  assert.match(text, /\/Count 2/)
  assert.deepEqual(
    [...text.matchAll(/\/MediaBox \[0 0 ([\d.]+) ([\d.]+)\]/g)].map(m => `${m[1]}×${m[2]}`),
    ['841.89×595.28', '595.28×841.89'],
  )
})
