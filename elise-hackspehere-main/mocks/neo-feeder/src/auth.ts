// Feeder accounts and tokens. One secret per account (each program code, plus "PDDIKTI", "PUSLAPDIK" and "PEMPROV"), from FEEDER_PASSWORDS:
//   JSON:  {"PDDIKTI":"…","KSA/S1-INFORMATIKA":"…"}
//   pairs: PDDIKTI=…,KSA/S1-INFORMATIKA=…   (separated by , ; or newline)
// An account missing from the map cannot log in; there is no shared fallback password.
import { createHmac, timingSafeEqual } from 'node:crypto'

export const PDDIKTI = 'PDDIKTI'
/** Puslapdik (KIP Kuliah): a government account that may read agreed reports, never submit. */
export const PUSLAPDIK = 'PUSLAPDIK'
/** A provincial government that funds its own scholarships: read-only, like Puslapdik. */
export const PEMPROV = 'PEMPROV'
const READERS: ReadonlySet<string> = new Set([PDDIKTI, PUSLAPDIK, PEMPROV])

export function parseFeederPasswords(raw: string | undefined): Map<string, string> {
  const out = new Map<string, string>()
  const text = raw?.trim()
  if (!text) return out
  if (text.startsWith('{')) {
    let obj: unknown
    try {
      obj = JSON.parse(text)
    } catch {
      throw new Error('FEEDER_PASSWORDS bukan JSON yang valid')
    }
    if (!obj || typeof obj !== 'object' || Array.isArray(obj)) throw new Error('FEEDER_PASSWORDS harus berupa objek JSON')
    for (const [k, v] of Object.entries(obj)) if (typeof v === 'string' && k.trim() && v) out.set(k.trim(), v)
    return out
  }
  for (const pair of text.split(/[,;\n]/)) {
    const i = pair.indexOf('=')
    if (i <= 0) continue
    const [k, v] = [pair.slice(0, i).trim(), pair.slice(i + 1).trim()]
    if (k && v) out.set(k, v)
  }
  return out
}

/** Constant-time compare; false for a missing secret or a non-string input. */
export function sameSecret(given: unknown, expected: string | undefined) {
  if (typeof given !== 'string' || !expected) return false
  const [x, y] = [Buffer.from(given), Buffer.from(expected)]
  return x.length === y.length && timingSafeEqual(x, y)
}

export const checkLogin = (passwords: Map<string, string>, username: unknown, password: unknown) =>
  typeof username === 'string' && sameSecret(password, passwords.get(username))

/** A campus account submits only for the program it is named after; government accounts submit nothing. */
export const canSubmit = (user: string, program: unknown) => !READERS.has(user) && program === user
/** Only government accounts (PDDikti, Puslapdik) list and read submissions. */
export const canRead = (user: string) => READERS.has(user)

// Token = base64url("user.expiry") + "." + HMAC. Usernames contain "/" and "-" but never ".".
export function issueToken(secret: string, user: string, ttlMs: number, now = Date.now()) {
  const v = `${user}.${now + ttlMs}`
  return `${Buffer.from(v).toString('base64url')}.${createHmac('sha256', secret).update(v).digest('base64url')}`
}

export function checkToken(secret: string, token: unknown, now = Date.now()): string | null {
  if (typeof token !== 'string') return null
  const [b, sig] = token.split('.')
  const v = Buffer.from(b ?? '', 'base64url').toString()
  if (!sameSecret(sig, createHmac('sha256', secret).update(v).digest('base64url'))) return null
  const i = v.lastIndexOf('.')
  return Number(v.slice(i + 1)) > now ? v.slice(0, i) : null
}
