// Numbers, money, dates and durations per locale: en-US notation for English, id-ID for Indonesian. Money is always
// rupiah ("Rp 4,800,000" / "Rp 4.800.000"); times are always Asia/Jakarta. Isomorphic, like core.ts.
import type { Locale } from './core.ts'

const TZ = 'Asia/Jakarta'
const INTL: Record<Locale, string> = { en: 'en-US', id: 'id-ID' }

const toDate = (v: string | number | Date | null | undefined): Date | null => {
  if (v === null || v === undefined || v === '') return null
  const d = v instanceof Date ? v : typeof v === 'number' ? new Date(v * 1000) : new Date(v)
  return Number.isNaN(d.getTime()) ? null : d
}

const DURATION = {
  en: { d: 'd', h: 'h', m: 'min', s: 's' },
  id: { d: 'hari', h: 'jam', m: 'mnt', s: 'dtk' },
}
const TERM = {
  en: { 1: 'Odd', 2: 'Even', 3: 'Short term', n: (n: number) => `Term ${n}` },
  id: { 1: 'Ganjil', 2: 'Genap', 3: 'Pendek', n: (n: number) => `ke-${n}` },
}

export type Format = ReturnType<typeof makeFormat>

export function makeFormat(locale: Locale) {
  const tag = INTL[locale]
  const int = new Intl.NumberFormat(tag)
  const two = new Intl.NumberFormat(tag, { minimumFractionDigits: 2, maximumFractionDigits: 2 })
  const dateTime = new Intl.DateTimeFormat(tag, { dateStyle: 'medium', timeStyle: 'short', timeZone: TZ })
  const dateOnly = new Intl.DateTimeFormat(tag, { dateStyle: 'medium', timeZone: TZ })
  const longDate = new Intl.DateTimeFormat(tag, { dateStyle: 'long', timeZone: TZ })
  const list = new Intl.ListFormat(tag, { type: 'conjunction' })
  const decimal = (value: number | string) => {
    const n = typeof value === 'number' ? value : Number(value)
    return Number.isFinite(n) && !(typeof value === 'string' && value.trim() === '') ? two.format(n) : String(value)
  }
  const dash = (v: unknown) => v === null || v === undefined || v === ''
  return {
    locale,
    /** 1234 → "1,234" / "1.234". */
    number: (n: number) => int.format(n),
    /** Scores and GPA, two decimals: 3.2 → "3.20" / "3,20"; non-numbers come back as given. */
    decimal,
    score: (score: string | number) => decimal(score),
    gpa: (gpa: string | number | null | undefined) => (dash(gpa) ? '-' : decimal(gpa as string | number)),
    /** On-chain scores are ×100 integers: 7600 → "76.00" / "76,00". */
    scoreX100: (x100: number) => decimal(x100 / 100),
    /** 4800000 → "Rp 4,800,000" / "Rp 4.800.000"; null → "-". */
    rupiah: (n: number | null | undefined) => (n === null || n === undefined ? '-' : `${n < 0 ? '-' : ''}Rp ${int.format(Math.abs(n))}`),
    percent: (ratio: number) => new Intl.NumberFormat(tag, { style: 'percent', maximumFractionDigits: 1 }).format(ratio),
    /** Date and time (seconds since epoch, ISO text or Date); "-" when empty or invalid. */
    dateTime: (v: string | number | Date | null | undefined) => {
      const d = toDate(v)
      return d ? dateTime.format(d) : '-'
    },
    date: (v: string | number | Date | null | undefined) => {
      const d = toDate(v)
      return d ? dateOnly.format(d) : '-'
    },
    /** "November 21, 2026" / "21 November 2026" (printed documents). */
    longDate: (v: string | number | Date | null | undefined) => {
      const d = toDate(v)
      return d ? longDate.format(d) : '-'
    },
    /** "6 d 23 h", "1 min 20 s" / "6 hari 23 jam", "1 mnt 20 dtk". */
    duration: (sec: number) => {
      const u = DURATION[locale]
      const s = Math.max(0, Math.round(sec))
      const d = Math.floor(s / 86_400)
      const h = Math.floor((s % 86_400) / 3600)
      const m = Math.floor((s % 3600) / 60)
      if (d) return `${d} ${u.d}${h ? ` ${h} ${u.h}` : ''}`
      if (h) return `${h} ${u.h}${m ? ` ${m} ${u.m}` : ''}`
      if (m) return `${m} ${u.m}${s % 60 ? ` ${s % 60} ${u.s}` : ''}`
      return `${s % 60} ${u.s}`
    },
    /** 20251 → "Odd 2025/2026" / "Ganjil 2025/2026"; 20242 → "Even 2024/2025". */
    semester: (semester: number) => {
      const year = Math.floor(semester / 10)
      const term = semester % 10
      const names = TERM[locale]
      const name = term === 1 || term === 2 || term === 3 ? names[term] : names.n(term)
      return `${name} ${year}/${year + 1}`
    },
    /** ["a", "b", "c"] → "a, b, and c" / "a, b, dan c". */
    list: (items: string[]) => list.format(items),
  }
}
