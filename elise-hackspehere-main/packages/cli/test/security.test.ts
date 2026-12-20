import assert from 'node:assert/strict'
import { existsSync, statSync, unlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { ensureSecureDir, safeResolvePath, validateProjectName, writeSecureFile } from '../src/security.ts'

test('validateProjectName accepts valid names', () => {
  assert.equal(validateProjectName('elise-verifier'), 'elise-verifier')
  assert.equal(validateProjectName('Academic_Proof_1'), 'Academic_Proof_1')
  assert.equal(validateProjectName('t3n-skill'), 't3n-skill')
})

test('validateProjectName rejects directory traversal and unsafe characters', () => {
  assert.throws(() => validateProjectName(''), /cannot be empty/)
  assert.throws(() => validateProjectName('../../etc'), /Invalid project name/)
  assert.throws(() => validateProjectName('my project'), /Invalid project name/)
  assert.throws(() => validateProjectName('test;rm -rf'), /Invalid project name/)
  assert.throws(() => validateProjectName('skill/sub'), /Invalid project name/)
})

test('safeResolvePath enforces directory containment', () => {
  const base = join(tmpdir(), 'elise-test-base')
  ensureSecureDir(base)

  const safeChild = safeResolvePath(base, 'sub/file.txt')
  assert.ok(safeChild.startsWith(base))

  assert.throws(() => {
    safeResolvePath(base, '../../../etc/passwd')
  }, /Security Violation/)
})

test('writeSecureFile and ensureSecureDir set POSIX permissions', () => {
  const testDir = join(tmpdir(), 'elise-perm-test')
  ensureSecureDir(testDir)
  assert.ok(existsSync(testDir))

  const testFile = join(testDir, 'secret.json')
  writeSecureFile(testFile, '{"secret": true}')
  assert.ok(existsSync(testFile))

  if (process.platform !== 'win32') {
    const dirStat = statSync(testDir)
    // 0o700
    assert.equal((dirStat.mode & 0o777).toString(8), '700')

    const fileStat = statSync(testFile)
    // 0o600
    assert.equal((fileStat.mode & 0o777).toString(8), '600')
  }

  unlinkSync(testFile)
})
