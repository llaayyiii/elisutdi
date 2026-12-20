// Display helpers per locale: en-US notation for English, id-ID for Indonesian; dates in Asia/Jakarta.
import { createT, type Locale } from './i18n.ts'

const INTL: Record<Locale, string> = { en: 'en-US', id: 'id-ID' }
const TZ = 'Asia/Jakarta'

/** PDDikti semester code YYYYS: 1 odd, 2 even, 3 short term. 20251 → "Odd 2025/2026" / "Ganjil 2025/2026". */
export function semesterLabel(code: number, locale: Locale = 'en'): string {
  const t = createT(locale)
  const year = Math.floor(code / 10)
  const term = code % 10
  if ((term === 1 || term === 2 || term === 3) && year > 1900) return `${t(`format.term.${term}`)} ${year}/${year + 1}`
  return t('format.semester', { code: String(code) })
}

const dateFormats = new Map<string, Intl.DateTimeFormat>()
function dateFormat(locale: Locale, withTime: boolean) {
  const key = `${locale}|${withTime}`
  let f = dateFormats.get(key)
  if (!f) {
    f = new Intl.DateTimeFormat(INTL[locale], {
      day: 'numeric',
      month: 'long',
      year: 'numeric',
      timeZone: TZ,
      ...(withTime ? { hour: '2-digit', minute: '2-digit', timeZoneName: 'short' } : {}),
    })
    dateFormats.set(key, f)
  }
  return f
}

/** ISO string or unix seconds. */
export function dateLabel(v: string | number, withTime = false, locale: Locale = 'en'): string {
  const d = typeof v === 'number' ? new Date(v * 1000) : new Date(v)
  if (Number.isNaN(d.getTime())) return '-'
  return dateFormat(locale, withTime).format(d)
}

/** Two decimals: 3.41 → "3.41" / "3,41"; anything that is not a number comes back as given. */
export function decimalLabel(value: number | string, locale: Locale = 'en'): string {
  const n = typeof value === 'number' ? value : Number(value)
  if (!Number.isFinite(n) || (typeof value === 'string' && value.trim() === '')) return String(value)
  return new Intl.NumberFormat(INTL[locale], { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(n)
}

/** On-chain scores are ×100 integers: 7600 → "76.00" / "76,00". */
export const scoreLabel = (x100: number, locale: Locale = 'en') => decimalLabel(x100 / 100, locale)

/** "3.41" → "3.41" / "3,41". */
export const gpaLabel = (gpa: string, locale: Locale = 'en') => decimalLabel(gpa, locale)

/** 4800000 → "Rp 4,800,000" / "Rp 4.800.000". */
export const rupiahLabel = (n: number, locale: Locale = 'en') => `Rp ${new Intl.NumberFormat(INTL[locale]).format(n)}`

export function sizeLabel(bytes: number, locale: Locale = 'en'): string {
  const one = (n: number) => n.toLocaleString(INTL[locale], { maximumFractionDigits: 1 })
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${one(bytes / 1024)} KB`
  return `${one(bytes / 1024 / 1024)} MB`
}

export const shortHex = (h: string, head = 10, tail = 6) => (h.length > head + tail + 1 ? `${h.slice(0, head)}…${h.slice(-tail)}` : h)

/** Where the proof's anchor sits on the public chain, as one line with an optional explorer link. */
export function anchorNote(
  cfg: { publicName: string | null; publicExplorer: string | null; anchorRegistry: string },
  a: { consortiumBlock: bigint | number; anchoredAt: number; txHash: string | null; publicBlock: number | null },
  locale: Locale = 'en',
): { text: string; detail: string; href: string | null; linkText: string } {
  const t = createT(locale)
  const name = cfg.publicName ?? t('anchor.publicChain')
  const detail = t('anchor.detail', { block: String(a.consortiumBlock), date: dateLabel(a.anchoredAt, true, locale) })
  if (a.txHash && a.publicBlock !== null)
    return {
      text: t('anchor.atBlock', { name, block: String(a.publicBlock) }),
      detail,
      href: cfg.publicExplorer ? `${cfg.publicExplorer}/tx/${a.txHash}` : null,
      linkText: t('anchor.viewTx'),
    }
  return {
    text: t('anchor.recorded', { name }),
    detail,
    href: cfg.publicExplorer ? `${cfg.publicExplorer}/address/${cfg.anchorRegistry}#events` : null,
    linkText: t('anchor.viewRegistry'),
  }
}
