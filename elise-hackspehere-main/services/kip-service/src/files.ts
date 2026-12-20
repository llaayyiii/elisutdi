// Supporting documents of scholarship applications, kept by the funder that decides on them. Checked by their magic
// bytes (PDF, PNG, JPEG, at most 2 MB), encrypted at rest with AES-256-GCM under this service's FILES_KEY (a fresh IV
// per file; the application id and the file's SHA-256 are authenticated), never written to any chain, and served back
// only to the applicant and to government (funder) officers.
import { createCipheriv, createDecipheriv, createHash, hkdfSync, randomBytes } from 'node:crypto'

export const MAX_DOCUMENT_BYTES = 2 * 1024 * 1024
export const MIN_FILES_KEY_BYTES = 32

export type DocumentType = 'application/pdf' | 'image/png' | 'image/jpeg'

/** The type the bytes really are, from their signature; the name and the browser's media type are not trusted. */
export function sniffType(bytes: Uint8Array): DocumentType | null {
  const starts = (sig: number[]) => sig.every((b, i) => bytes[i] === b)
  if (starts([0x25, 0x50, 0x44, 0x46, 0x2d])) return 'application/pdf'
  if (starts([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return 'image/png'
  if (starts([0xff, 0xd8, 0xff])) return 'image/jpeg'
  return null
}

export const sha256Hex = (bytes: Uint8Array) => `0x${createHash('sha256').update(bytes).digest('hex')}`

/** The AES-256 key from FILES_KEY (at least 32 bytes of secret), stretched with HKDF-SHA256. */
export function filesKeyFrom(secret: string | undefined): Buffer {
  if (!secret || Buffer.byteLength(secret, 'utf8') < MIN_FILES_KEY_BYTES)
    throw new Error(`FILES_KEY minimal ${MIN_FILES_KEY_BYTES} byte (kunci enkripsi berkas)`)
  return Buffer.from(hkdfSync('sha256', Buffer.from(secret, 'utf8'), 'elise-fund-files', 'aes-256-gcm v1', 32))
}

const MAGIC = Buffer.from('EFD1')
const aadOf = (applicationId: number, sha: string) => Buffer.from(`${applicationId}\n${sha.toLowerCase()}`, 'utf8')

/** MAGIC ‖ IV (12) ‖ tag (16) ‖ ciphertext. */
export function sealDocument(key: Buffer, applicationId: number, sha: string, plain: Uint8Array): Buffer {
  const iv = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', key, iv)
  cipher.setAAD(aadOf(applicationId, sha))
  const body = Buffer.concat([cipher.update(plain), cipher.final()])
  return Buffer.concat([MAGIC, iv, cipher.getAuthTag(), body])
}

export function openDocument(key: Buffer, applicationId: number, sha: string, blob: Uint8Array): Buffer {
  const b = Buffer.from(blob)
  if (b.length < 32 || !b.subarray(0, 4).equals(MAGIC)) throw new Error('berkas terenkripsi rusak')
  const decipher = createDecipheriv('aes-256-gcm', key, b.subarray(4, 16))
  decipher.setAAD(aadOf(applicationId, sha))
  decipher.setAuthTag(b.subarray(16, 32))
  return Buffer.concat([decipher.update(b.subarray(32)), decipher.final()])
}
