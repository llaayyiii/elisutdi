import { existsSync, readFileSync, statSync } from 'node:fs'
import type { Hex } from 'viem'
import { type CanonicalLeaf, hashDocument } from '../core/hash.ts'

export interface HashResult {
  filePath: string
  size: number
  sha256: Hex
  keccak256: Hex
  merkleLeaf?: CanonicalLeaf
}

/** CLI wrapper: hash a document file and print its SHA-256, keccak256, and canonical Merkle leaf (if any). */
export function hashCommand(filePath: string): HashResult {
  if (!existsSync(filePath)) {
    throw new Error(`File not found: "${filePath}"`)
  }

  const stat = statSync(filePath)
  const buffer = readFileSync(filePath)
  const doc = hashDocument(buffer)

  console.log('\n======================================================')
  console.log('ELISE Document Cryptography & Canonical Hash')
  console.log('======================================================')
  console.log(`File      : ${filePath}`)
  console.log(`Size      : ${stat.size} bytes`)
  console.log(`SHA-256   : ${doc.sha256}`)
  console.log(`Keccak-256: ${doc.keccak256}`)

  if (doc.merkleLeaf) {
    const m = doc.merkleLeaf
    console.log('\n[Canonical Merkle Leaf (Dual Attestation)]')
    console.log(`  Record Type : ${m.graduation ? 'Graduation / Yudisium' : 'Course Grade'}`)
    console.log(`  Salted NIM  : ${m.nimHash}`)
    console.log(`  Course Code : ${m.courseCode}`)
    console.log(`  Credits     : ${m.credits}`)
    console.log(`  Letter Grade: ${m.letterGrade}`)
    console.log(`  Score (x100): ${m.scoreX100}`)
    console.log(`  Version     : ${m.version}`)
    console.log(`  Leaf Hash   : ${m.leaf}`)
  }

  console.log('======================================================\n')

  return { filePath, size: stat.size, sha256: doc.sha256, keccak256: doc.keccak256, merkleLeaf: doc.merkleLeaf }
}
