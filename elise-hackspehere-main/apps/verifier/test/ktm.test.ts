import assert from 'node:assert/strict'
import { test } from 'node:test'
import { academicStatusLabel } from '../src/lib/ktm.ts'

test('academic status follows the card state on chain, not only the signed status', () => {
  assert.equal(academicStatusLabel('aktif', 'aktif'), 'Active student')
  assert.equal(academicStatusLabel('aktif', 'cuti'), 'On academic leave')
  for (const o of ['dicabut', 'kedaluwarsa', 'digantikan', 'palsu', 'tidak-ditemukan'] as const) {
    assert.doesNotMatch(academicStatusLabel(o, 'aktif'), /^Active student/)
    assert.doesNotMatch(academicStatusLabel(o, 'aktif', 'id'), /^Mahasiswa aktif/)
  }
  assert.match(academicStatusLabel('dicabut', 'aktif'), /revoked/)
  assert.equal(academicStatusLabel('palsu', 'aktif'), 'Not verified')
  // Indonesian
  assert.equal(academicStatusLabel('aktif', 'aktif', 'id'), 'Mahasiswa aktif')
  assert.equal(academicStatusLabel('aktif', 'cuti', 'id'), 'Cuti akademik')
  assert.match(academicStatusLabel('dicabut', 'aktif', 'id'), /dicabut/)
  assert.equal(academicStatusLabel('palsu', 'aktif', 'id'), 'Tidak terverifikasi')
})
