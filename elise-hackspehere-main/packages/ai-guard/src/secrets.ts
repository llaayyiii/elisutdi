// Secrets and personal data out of text that came from somewhere else (an HTTP request/response captured by the
// security scanner, a pasted log). Every value is replaced by a fixed placeholder and never comes back: unlike the
// Pseudonymiser, nothing here is revealed again. The originals are returned only so a caller can check, in memory,
// that a model's answer does not contain one of them.

export const SECRET_KINDS = [
  'kunci_privat',
  'jwt',
  'kunci_api',
  'token',
  'cookie',
  'sandi',
  'rahasia',
  'email',
  'telepon',
  'nomor_16',
] as const
export type SecretKind = (typeof SECRET_KINDS)[number]

/** The placeholder each kind becomes. */
export const SECRET_PLACEHOLDER: Record<SecretKind, string> = {
  kunci_privat: '[KUNCI_PRIVAT]',
  jwt: '[JWT]',
  kunci_api: '[KUNCI_API]',
  token: '[TOKEN]',
  cookie: '[COOKIE]',
  sandi: '[SANDI]',
  rahasia: '[RAHASIA]',
  email: '[EMAIL]',
  telepon: '[TELEPON]',
  nomor_16: '[NOMOR_16]',
}

export type MaskedText = {
  text: string
  /** how many values of each kind were replaced (counts only, safe to log or return) */
  counts: Partial<Record<SecretKind, number>>
  /** the replaced values themselves; keep in memory only, for leak checks */
  originals: string[]
}

const PLACEHOLDER_RE = /^\[[A-Z_0-9]+\]$/
const KEY_PREFIXES =
  /\b(?:sk|pk|rk)_(?:live|test)_[A-Za-z0-9]{10,}|\bsk-(?:proj-|ant-)?[A-Za-z0-9_-]{16,}|\bAKIA[0-9A-Z]{16}\b|\bAIza[0-9A-Za-z_-]{35}\b|\bgh[pousr]_[A-Za-z0-9]{30,}\b|\bgithub_pat_[A-Za-z0-9_]{30,}\b|\bglpat-[A-Za-z0-9_-]{20,}\b|\bxox[abprs]-[A-Za-z0-9-]{10,}\b/g
const JWT_RE = /\beyJ[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]{5,}\b/g
const PRIVATE_KEY_RE = /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY-----|$)/g
// Field names that hold a secret. Strong words count with any prefix or suffix (db_password, smtpPassword,
// client_secret, x_access_token); short ones only as the whole name (pass, sid, otp).
const AFFIX = '[A-Za-z0-9_.-]*'
const SECRET_NAMES = `${AFFIX}(?:api[_-]?key|apikey|token|secret|private[_-]?key|session[_-]?id|sessionid|signature)${AFFIX}|sid|otp|csrfmiddlewaretoken`
const PASSWORD_NAMES = `${AFFIX}(?:password|passwd|kata_?sandi)${AFFIX}|pwd|pass|sandi`
const EMAIL_RE = /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/g
// Indonesian mobile numbers (08…, 628…, +62 8…) and other international numbers written with a plus
const PHONE_RE =
  /(?<![\w+])(?:\+62|62|0)8\d{1,3}[\s.-]?\d{3,4}[\s.-]?\d{3,5}(?!\d)|(?<![\w+])\+\d{1,3}[\s.-]?\d{2,4}[\s.-]?\d{3,4}[\s.-]?\d{3,4}(?!\d)/g
// NIK, card numbers: 16 digits together or in groups of four
const SIXTEEN_RE = /(?<!\d)(?:\d{16}|\d{4}[ -]\d{4}[ -]\d{4}[ -]\d{4})(?!\d)/g

/** `text` with secrets and personal data replaced by placeholders. Never throws; linear-time patterns only. */
export function maskSecrets(text: string): MaskedText {
  const counts: Partial<Record<SecretKind, number>> = {}
  const originals: string[] = []
  const note = (kind: SecretKind, value: string) => {
    const v = value.trim()
    if (!v || PLACEHOLDER_RE.test(v)) return false
    counts[kind] = (counts[kind] ?? 0) + 1
    if (v.length >= 6) originals.push(v)
    return true
  }
  const swap = (kind: SecretKind) => (m: string) => (note(kind, m) ? SECRET_PLACEHOLDER[kind] : m)
  let out = text

  out = out.replace(PRIVATE_KEY_RE, swap('kunci_privat'))
  out = out.replace(JWT_RE, swap('jwt'))
  out = out.replace(KEY_PREFIXES, swap('kunci_api'))
  // Authorization / Proxy-Authorization headers: keep the scheme, drop the credential
  out = out.replace(
    /^((?:proxy-)?authorization\s*:\s*)(?:(bearer|basic|digest|token|negotiate|ntlm|apikey)\s+)?([^\r\n]+)$/gim,
    (_m, head: string, scheme: string | undefined, cred: string) =>
      `${head}${scheme ? `${scheme} ` : ''}${note('token', cred) ? SECRET_PLACEHOLDER.token : cred}`,
  )
  out = out.replace(/\b(bearer\s+)([A-Za-z0-9._~+/=-]{8,})/gi, (m, head: string, v: string) =>
    note('token', v) ? `${head}${SECRET_PLACEHOLDER.token}` : m,
  )
  // Cookie: every value. Set-Cookie: only the value, the attributes (HttpOnly, Secure, SameSite) are what a fix is about
  out = out.replace(/^(cookie\s*:\s*)([^\r\n]*)$/gim, (_m, head: string, list: string) => {
    const masked = list.replace(/([^=;\s]+)=([^;]*)/g, (p, name: string, v: string) =>
      note('cookie', v) ? `${name}=${SECRET_PLACEHOLDER.cookie}` : p,
    )
    return `${head}${masked}`
  })
  out = out.replace(/^(set-cookie\s*:\s*[^=;\s]+=)([^;\r\n]*)/gim, (m, head: string, v: string) =>
    note('cookie', v) ? `${head}${SECRET_PLACEHOLDER.cookie}` : m,
  )
  // headers named like a secret: X-Api-Key: …, X-Auth-Token: …, X-CSRF-Token: …
  out = out.replace(/^(x-[\w-]*(?:key|token|secret|signature|session)[\w-]*\s*:\s*)([^\r\n]+)$/gim, (m, head: string, v: string) =>
    note('rahasia', v) ? `${head}${SECRET_PLACEHOLDER.rahasia}` : m,
  )
  // passwords and secrets in JSON ("password": "…"), forms and query strings (password=…), and YAML/env (PASSWORD: …)
  const field = (names: string, kind: SecretKind) => {
    const json = new RegExp(`("(?:${names})"\\s*:\\s*")((?:[^"\\\\]|\\\\.)*)(")`, 'gi')
    const pair = new RegExp(`((?:^|[?&;\\s,{(])(?:${names})\\s*[=:]\\s*)("?)([^&\\s"',;}<)]+)`, 'gim')
    out = out.replace(json, (m, a: string, v: string, b: string) => (note(kind, v) ? `${a}${SECRET_PLACEHOLDER[kind]}${b}` : m))
    out = out.replace(pair, (m, a: string, q: string, v: string) => (note(kind, v) ? `${a}${q}${SECRET_PLACEHOLDER[kind]}` : m))
  }
  field(PASSWORD_NAMES, 'sandi')
  field(SECRET_NAMES, 'rahasia')
  out = out.replace(EMAIL_RE, swap('email'))
  out = out.replace(SIXTEEN_RE, swap('nomor_16'))
  out = out.replace(PHONE_RE, swap('telepon'))
  return { text: out, counts, originals: [...new Set(originals)] }
}

const EXAMPLE_EMAIL = /@(?:[\w-]+\.)*example\.(?:com|org|net)$/i

/**
 * Secrets a model wrote: key-shaped strings, JWTs, private keys, a literal credential after `Bearer`, a hard-coded
 * password, a personal e-mail, phone or 16-digit number, or any of `originals` (values masked out of its input).
 * Placeholders such as [TOKEN] and variables such as `${token}` are fine.
 */
export function secretLeaks(text: string, originals: readonly string[] = []): string[] {
  const found: string[] = []
  const short = (s: string) => `${s.slice(0, 6)}…`
  for (const m of text.matchAll(PRIVATE_KEY_RE)) found.push(`kunci privat ${short(m[0])}`)
  for (const m of text.matchAll(JWT_RE)) found.push(`JWT ${short(m[0])}`)
  for (const m of text.matchAll(KEY_PREFIXES)) found.push(`kunci API ${short(m[0])}`)
  for (const m of text.matchAll(/\bbearer\s+([A-Za-z0-9._~+/=-]{20,})/gi)) {
    const v = m[1] as string
    if (/\d/.test(v) && /[A-Za-z]/.test(v)) found.push(`token ${short(v)}`)
  }
  for (const m of text.matchAll(new RegExp(`(?<![A-Za-z0-9_])(?:${PASSWORD_NAMES})["']?\\s*[:=]\\s*["']([^"'\\s]{6,})["']`, 'gi')))
    if (!PLACEHOLDER_RE.test(m[1] as string)) found.push('kata sandi tertulis di kode')
  for (const m of text.matchAll(EMAIL_RE)) if (!EXAMPLE_EMAIL.test(m[0])) found.push(`email ${m[0]}`)
  for (const m of text.matchAll(SIXTEEN_RE)) found.push(`nomor 16 digit ${m[0].slice(0, 4)}…`)
  for (const m of text.matchAll(PHONE_RE)) found.push(`telepon ${m[0].slice(0, 5)}…`)
  for (const o of originals) if (o.length >= 6 && text.includes(o)) found.push(`nilai rahasia dari bukti ${short(o)}`)
  return found
}
