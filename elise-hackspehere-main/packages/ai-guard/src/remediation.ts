// Shared contract of POST /remediation/draft (services/ai-assistant): what the scanner service or the portal sends
// for one security finding, and the draft it gets back. Types and fixed tables only, no model code, so the scanner and
// the portal can import it (`@elise/ai-guard/remediation`) without pulling in a provider.

export const SEVERITIES = ['critical', 'high', 'medium', 'low'] as const
export type Severity = (typeof SEVERITIES)[number]

export const TARGET_KINDS = ['web', 'api', 'siakad'] as const
export type TargetKind = (typeof TARGET_KINDS)[number]
export const TARGET_LABEL: Record<TargetKind, string> = { web: 'aplikasi web', api: 'API', siakad: 'SIAKAD' }
export const TARGET_LABEL_EN: Record<TargetKind, string> = { web: 'web application', api: 'API', siakad: 'SIAKAD' }

/** The reader's language. Every draft is written in it; English when the request names none. */
export const REMEDIATION_LOCALES = ['en', 'id'] as const
export type RemediationLocale = (typeof REMEDIATION_LOCALES)[number]

/** Priority and deadline come from the severity, by code; the model never sets them. */
export const PRIORITY: Record<Severity, 'Kritis' | 'Tinggi' | 'Sedang' | 'Rendah'> = {
  critical: 'Kritis',
  high: 'Tinggi',
  medium: 'Sedang',
  low: 'Rendah',
}
export const PRIORITY_EN: Record<Severity, 'Critical' | 'High' | 'Medium' | 'Low'> = {
  critical: 'Critical',
  high: 'High',
  medium: 'Medium',
  low: 'Low',
}
export const priorityLabel = (s: Severity, locale: RemediationLocale) => (locale === 'id' ? PRIORITY[s] : PRIORITY_EN[s])
export const DEADLINE_DAYS: Record<Severity, number> = { critical: 3, high: 7, medium: 30, low: 90 }

/** Vulnerability families with a fixed template (the fallback when AI is off or its draft fails a check). */
export const VULN_FAMILIES = ['sqli', 'xss', 'akses', 'csrf', 'redirect', 'autentikasi', 'konfigurasi', 'umum'] as const
export type VulnFamily = (typeof VULN_FAMILIES)[number]
export const FAMILY_LABEL: Record<VulnFamily, string> = {
  sqli: 'Injeksi SQL',
  xss: 'Cross-site scripting (XSS)',
  akses: 'Kontrol akses rusak / IDOR',
  csrf: 'Cross-site request forgery (CSRF)',
  redirect: 'Open redirect',
  autentikasi: 'Autentikasi lemah / enumerasi pengguna',
  konfigurasi: 'Salah konfigurasi keamanan',
  umum: 'Temuan keamanan umum',
}
export const FAMILY_LABEL_EN: Record<VulnFamily, string> = {
  sqli: 'SQL injection',
  xss: 'Cross-site scripting (XSS)',
  akses: 'Broken access control / IDOR',
  csrf: 'Cross-site request forgery (CSRF)',
  redirect: 'Open redirect',
  autentikasi: 'Weak authentication / user enumeration',
  konfigurasi: 'Security misconfiguration',
  umum: 'General security finding',
}
export const familyLabel = (f: VulnFamily, locale: RemediationLocale) => (locale === 'id' ? FAMILY_LABEL[f] : FAMILY_LABEL_EN[f])

/** Hosts a reference may point to (https only; PortSwigger only under /web-security). */
export const REFERENCE_HOSTS = [
  'cwe.mitre.org',
  'owasp.org',
  'cheatsheetseries.owasp.org',
  'developer.mozilla.org',
  'portswigger.net',
] as const

/** True when `url` is an https link to an allowed reference site. */
export function isAllowedReference(url: string): boolean {
  let u: URL
  try {
    u = new URL(url)
  } catch {
    return false
  }
  if (u.protocol !== 'https:' || u.username || u.password || u.port) return false
  const host = u.hostname.toLowerCase().replace(/^www\.owasp\.org$/, 'owasp.org')
  if (!(REFERENCE_HOSTS as readonly string[]).includes(host)) return false
  if (host === 'portswigger.net') return u.pathname === '/web-security' || u.pathname.startsWith('/web-security/')
  return true
}

/** Languages a step's example may be tagged with. */
export const EXAMPLE_LANGUAGES = [
  'php',
  'javascript',
  'typescript',
  'python',
  'java',
  'go',
  'csharp',
  'ruby',
  'sql',
  'html',
  'nginx',
  'apache',
  'http',
  'json',
  'yaml',
  'shell',
  'text',
] as const
export type ExampleLanguage = (typeof EXAMPLE_LANGUAGES)[number]

/** One finding as the scan engine reports it; extra engine fields (id, status, ts) are accepted and ignored. */
export type RemediationFinding = {
  vulnclass: string
  name?: string
  severity: Severity
  summary: string
  /** the HTTP request/response text; untrusted (it comes from the scanned target), masked and cut before any model */
  evidence: string
  id?: string
  finding_id?: string
  status?: string
  ts?: string
}

export type RemediationRequest = {
  finding: RemediationFinding
  targetKind: TargetKind
  /** e.g. ["PHP", "Laravel", "nginx"]; at most 8 */
  techHints?: string[]
  /** the engine's report markdown for the scan (optional) */
  report?: string
  /** the reader's language; English when absent */
  locale?: RemediationLocale
  /** true asks for a new draft even when one is cached (a "Regenerate" by an officer) */
  fresh?: boolean
}

export type RemediationStep = {
  order: number
  /** imperative, plain words in the draft's language */
  action: string
  detail: string
  example: { language: ExampleLanguage; code: string } | null
}

export type RemediationReference = { label: string; url: string }

export const REMEDIATION_AI_LABEL = 'Draf AI — tinjau sebelum dipakai'
export const REMEDIATION_TEMPLATE_LABEL = 'Templat perbaikan baku — sesuaikan dengan sistem Anda'
/** The label every draft carries, in its language: an AI draft must be reviewed, a template adapted. */
export const REMEDIATION_LABEL: Record<RemediationLocale, { ai: string; template: string }> = {
  en: { ai: 'AI draft — review before use', template: 'Standard fix template — adapt it to your system' },
  id: { ai: REMEDIATION_AI_LABEL, template: REMEDIATION_TEMPLATE_LABEL },
}

export type RemediationDraft = {
  title: string
  /** 2–3 plain sentences in the draft's language */
  risk: string
  /** 3–8 steps */
  steps: RemediationStep[]
  /** how to confirm the fix, including what the ELISE retest checks */
  verify: string
  /** what the ELISE retest checks for this family (fixed text, by code) */
  retest: string
  /** only links that pass `isAllowedReference` */
  references: RemediationReference[]
  severity: Severity
  /** "High" / "Tinggi": from the severity, in the draft's language */
  priority: string
  deadlineDays: number
  family: VulnFamily
  source: 'ai' | 'template'
  /** REMEDIATION_LABEL[locale].ai or .template */
  label: string
  locale: RemediationLocale
  /** why the template was used (AI off, check failed), or what was dropped from an AI draft; null otherwise */
  note: string | null
  /** sha256 of the masked finding: the cache key */
  fingerprint: string
  cached: boolean
  /** how many values of each kind were masked in the evidence before anything else saw it */
  masked: Partial<Record<string, number>>
  /** true when the evidence was longer than what was sent and was cut */
  truncated: boolean
}
