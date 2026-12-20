import assert from 'node:assert/strict'
import { test } from 'node:test'
import { letterFor as siakadLetterFor } from '@elise/mock-siakad'
import {
  CSV_COLUMNS,
  checkRows,
  csvDigest,
  displayCell,
  type ImportContext,
  letterFor,
  MAX_ROWS,
  parseCsv,
  parseGradeCsv,
  semesterOf,
  summarize,
  toImportRows,
} from '../src/grade-import.ts'

const HEADER = 'nim,kode_mk,nama_mk,sks,nilai_huruf,skor,semester'

const ctx = (): ImportContext => ({
  students: new Map([
    ['2305110001', { name: 'Ahmad Fauzi', status: 'lulus' }],
    ['2305110002', { name: 'Siti Rahmawati', status: 'aktif' }],
    ['2305110004', { name: 'Keluar', status: 'keluar' }],
  ]),
  courses: new Map([
    ['IF2201', { name: 'Struktur Data', credits: 3 }],
    ['IF2202', { name: 'Basis Data', credits: 3 }],
  ]),
  grades: new Map([['20251|2305110002|IF2201', { letter: 'B+', score: '76.00' }]]),
  graduations: new Map([['2305110001', 20251]]),
  reported: new Set([20251]),
})

test('the campus scale is the same as SIAKAD’s', () => {
  for (let s = 0; s <= 100; s += 0.25) assert.equal(letterFor(s), siakadLetterFor(s), String(s))
})

test('CSV: quotes, escaped quotes, CRLF, semicolons, BOM and blank lines', () => {
  assert.deepEqual(parseCsv('a,"b, c","d ""e"""\r\n\r\n1,2,3', ','), [
    ['a', 'b, c', 'd "e"'],
    ['1', '2', '3'],
  ])
  assert.deepEqual(parseCsv('a;"x\ny";2,5', ';'), [['a', 'x\ny', '2,5']])
  assert.throws(() => parseCsv('a,"b', ','), /kutip/)
  const semi = parseGradeCsv(`﻿NIM;Kode MK;Nama MK;SKS;Nilai huruf;Skor;Semester\n2305110002;if2201;Struktur Data;3;B+;76,0;20251\n`)
  assert.deepEqual(semi.fileErrors, [])
  assert.equal(semi.rows[0]?.courseCode, 'IF2201')
  assert.equal(semi.rows[0]?.score, 76)
  assert.deepEqual(semi.rows[0]?.errors, [])
})

test('file-level problems: missing columns, no rows, too many rows, binary', () => {
  assert.match(parseGradeCsv('nim,skor\n1,2').fileErrors[0] ?? '', /kode_mk, nama_mk, sks, nilai_huruf, semester/)
  assert.match(parseGradeCsv(`${HEADER}\n`).fileErrors[0] ?? '', /Tidak ada baris/)
  const many = `${HEADER}\n${Array.from({ length: MAX_ROWS + 1 }, () => '2305110002,IF2201,Struktur Data,3,A,90,20251').join('\n')}`
  assert.match(parseGradeCsv(many).fileErrors[0] ?? '', /Paling banyak 1000 baris/)
  assert.match(parseGradeCsv('a\u0000b').fileErrors[0] ?? '', /bukan teks/)
  assert.deepEqual([...CSV_COLUMNS], HEADER.split(','))
})

test('row checks: formats, ranges, grade against score, formulas, duplicates', () => {
  const { rows } = parseGradeCsv(
    [
      HEADER,
      '2305110002,IF2202,Basis Data,3,A,91.5,20251', // 2: ok
      'abc,IF 22,Basis Data,9,Z,101,2025', // 3: everything wrong
      '2305110002,IF2202,Basis Data,3,A,91.5,20251', // 4: duplicate of 2
      '2305110002,IF2203,=HYPERLINK("http://x"),3,B,70,20251', // 5: formula
      '2305110002,IF2204,Jaringan,3,A,70,20254', // 6: letter vs score, bad semester digit
      '2305110002,YUDISIUM,Yudisium,3,A,90,20251', // 7
    ].join('\n'),
  )
  assert.deepEqual(rows[0]?.errors, [])
  assert.equal(rows[1]?.errors.length, 6)
  assert.match(rows[2]?.errors[0] ?? '', /Ganda dengan baris 2/)
  assert.match(rows[3]?.errors[0] ?? '', /rumus spreadsheet/)
  assert.deepEqual(rows[4]?.errors, [
    'Nilai huruf A tidak sesuai skor 70 (menurut skala kampus: B)',
    'Semester harus kode 5 angka: tahun + 1 (ganjil), 2 (genap), atau 3 (pendek), mis. 20251',
  ])
  assert.match(rows[5]?.errors[0] ?? '', /YUDISIUM bukan mata kuliah/)
  assert.equal(semesterOf('20253'), 20253)
  assert.equal(semesterOf('19991'), null)
})

test('against SIAKAD: another program’s NIM, catalogue, yudisium, keluar; new / changed / same and revisions', () => {
  const { rows } = parseGradeCsv(
    [
      HEADER,
      '2305110002,IF2201,Struktur Data,3,B+,76,20251', // same
      '2305110002,IF2201,Struktur Data,3,A-,80,20252', // new, unreported semester
      '2305110002,IF2202,Basis Data,3,A,88,20251', // new in a reported semester → revision
      '2307120001,IF2201,Struktur Data,3,A,88,20251', // KSB's NIM
      '2305110002,IF2201,Struktur Data Lanjut,4,A,88,20253', // catalogue mismatch
      '2305110001,IF2202,Basis Data,3,A,88,20252', // after yudisium
      '2305110004,IF2202,Basis Data,3,A,88,20251', // keluar
    ].join('\n'),
  )
  const checked = checkRows(rows, ctx())
  assert.deepEqual(
    checked.map(r => r.action),
    ['sama', 'baru', 'baru', null, null, null, null],
  )
  assert.deepEqual(
    checked.map(r => r.revision),
    [false, false, true, false, false, false, false],
  )
  assert.equal(checked[0]?.name, 'Siti Rahmawati')
  assert.deepEqual(checked[0]?.before, { letter: 'B+', score: '76.00' })
  assert.deepEqual(checked[3]?.errors, ['NIM ini bukan mahasiswa prodi ini di SIAKAD'])
  assert.deepEqual(checked[4]?.errors, ['Nama MK IF2201 di SIAKAD: "Struktur Data"', 'SKS IF2201 di SIAKAD: 3'])
  assert.match(checked[5]?.errors[0] ?? '', /sudah diyudisium di semester 20251/)
  assert.match(checked[6]?.errors[0] ?? '', /sudah keluar/)

  const csv = 'x'
  const p = summarize(csvDigest(csv), [], checked)
  assert.equal(p.ready, false)
  assert.deepEqual(p.summary, { rows: 7, invalid: 4, baru: 2, ubah: 0, sama: 1 })
  assert.deepEqual(p.revisionSemesters, [20251])
  const ok = summarize(csvDigest(csv), [], checked.slice(0, 3))
  assert.equal(ok.ready, true)
  assert.deepEqual(toImportRows(ok.rows)[1], {
    semester: 20252,
    nim: '2305110002',
    courseCode: 'IF2201',
    courseName: 'Struktur Data',
    credits: 3,
    letter: 'A-',
    score: 80,
  })
  // a changed score in a reported semester
  const changed = checkRows(parseGradeCsv(`${HEADER}\n2305110002,IF2201,Struktur Data,3,A,90,20251`).rows, ctx())
  assert.equal(changed[0]?.action, 'ubah')
  assert.equal(changed[0]?.revision, true)
})

test('cells shown back lose control characters and are cut short', () => {
  assert.equal(displayCell('a\u0007b\u001bc'), 'abc')
  assert.equal(displayCell('x'.repeat(200)).length, 80)
})
