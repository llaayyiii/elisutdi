import assert from 'node:assert/strict'
import { test } from 'node:test'
import { anchorNote, dateLabel, gpaLabel, rupiahLabel, scoreLabel, semesterLabel, shortHex, sizeLabel } from '../src/lib/format.ts'

test('semester codes', () => {
  assert.equal(semesterLabel(20251), 'Odd 2025/2026')
  assert.equal(semesterLabel(20242), 'Even 2024/2025')
  assert.equal(semesterLabel(20243), 'Short term 2024/2025')
  assert.equal(semesterLabel(7), 'Semester 7')
  assert.equal(semesterLabel(20259), 'Semester 20259')
  assert.equal(semesterLabel(20251, 'id'), 'Ganjil 2025/2026')
  assert.equal(semesterLabel(20242, 'id'), 'Genap 2024/2025')
  assert.equal(semesterLabel(20243, 'id'), 'Pendek 2024/2025')
})

test('numbers in English and Indonesian notation', () => {
  assert.equal(scoreLabel(7600), '76.00')
  assert.equal(scoreLabel(10000), '100.00')
  assert.equal(gpaLabel('3.41'), '3.41')
  assert.equal(gpaLabel('abc'), 'abc')
  assert.equal(sizeLabel(512), '512 B')
  assert.equal(sizeLabel(1536), '1.5 KB')
  assert.equal(sizeLabel(5 * 1024 * 1024), '5 MB')
  assert.equal(rupiahLabel(4800000), 'Rp 4,800,000')
  assert.equal(scoreLabel(7600, 'id'), '76,00')
  assert.equal(gpaLabel('3.41', 'id'), '3,41')
  assert.equal(sizeLabel(1536, 'id'), '1,5 KB')
  assert.equal(rupiahLabel(4800000, 'id'), 'Rp 4.800.000')
})

test('dates and hashes', () => {
  assert.equal(dateLabel('2026-03-05T10:00:00Z'), 'March 5, 2026')
  assert.equal(dateLabel(Date.UTC(2026, 0, 2, 12) / 1000), 'January 2, 2026')
  assert.equal(dateLabel('2026-03-05T10:00:00Z', false, 'id'), '5 Maret 2026')
  assert.equal(dateLabel(Date.UTC(2026, 0, 2, 12) / 1000, false, 'id'), '2 Januari 2026')
  assert.equal(dateLabel('bukan tanggal'), '-')
  assert.equal(shortHex(`0x${'ab'.repeat(32)}`), '0xabababab…ababab')
  assert.equal(shortHex('0x1234'), '0x1234')
})

test('anchor note: "Recorded on Base Sepolia at block #N" with a link to the transaction', () => {
  const reg = '0x93b2CCBb4ecf21f8104efe8801265794a7BCC7d1'
  const tx = `0x${'ab'.repeat(32)}`
  const base = { publicName: 'Base Sepolia', publicExplorer: 'https://sepolia.basescan.org', anchorRegistry: reg }
  const at = Date.UTC(2026, 10, 21, 8) / 1000
  const found = anchorNote(base, { consortiumBlock: 1234n, anchoredAt: at, txHash: tx, publicBlock: 61752125 })
  assert.equal(found.text, 'Recorded on Base Sepolia at block #61752125')
  assert.equal(found.href, `https://sepolia.basescan.org/tx/${tx}`)
  assert.match(found.detail, /^Copy of consortium block #1234, recorded November 21, 2026/)
  const id = anchorNote(base, { consortiumBlock: 1234n, anchoredAt: at, txHash: tx, publicBlock: 61752125 }, 'id')
  assert.equal(id.text, 'Tercatat di Base Sepolia pada blok #61752125')
  assert.match(id.detail, /^Salinan blok konsorsium #1234, dicatat 21 November 2026/)
  // the event log could not be searched: the registry's events instead
  const unknown = anchorNote(base, { consortiumBlock: 1234n, anchoredAt: at, txHash: null, publicBlock: null })
  assert.equal(unknown.text, 'Recorded on Base Sepolia')
  assert.equal(unknown.href, `https://sepolia.basescan.org/address/${reg}#events`)
  // a local anvil: no name, no explorer, no link
  const local = anchorNote(
    { publicName: null, publicExplorer: null, anchorRegistry: reg },
    { consortiumBlock: 9, anchoredAt: at, txHash: tx, publicBlock: 12 },
  )
  assert.deepEqual([local.text, local.href], ['Recorded on the public chain at block #12', null])
})
