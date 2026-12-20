// One exportable report: what it is, which filters were applied, where the data came from, and its table. The same
// object becomes a CSV (lib/reports/report.ts `reportCsv`) and an A4 PDF (lib/reports/pdf.ts). The builders write its
// words in the viewer's language (lib/reports/builders.ts takes `t`/`f`). Pure, no I/O.
import type { Term } from '@elise/credentials/labels'
import type { Format } from '../i18n/format.ts'
import type { PlainKey, T } from '../i18n/messages/index.ts'

/** The translator and formatter of the language a report is written in. */
export type ReportI18n = { t: T; f: Format }

/**
 * One choice in an export form. A name (program, funder) comes as `label`; any other word as a message key, a glossary
 * term or a semester, so components/export-menu.tsx writes it in the viewer's language.
 */
export type ExportOption = { value: string } & ({ label: string } | { key: PlainKey } | { term: Term } | { semester: number })

export type Value = string | number | null
/** text as is; hash in full in the CSV and shortened in the PDF; int and rupiah as whole numbers in the CSV; date = unix seconds or an ISO string, shown in WIB */
export type ColumnKind = 'text' | 'int' | 'rupiah' | 'date' | 'mono' | 'hash'
export type Column = { key: string; label: string; kind?: ColumnKind /** relative width in the PDF (default 1) */; width?: number }

export type Report = {
  /** file name base, e.g. "payment-audit" ("audit-pembayaran" in Indonesian) */
  slug: string
  title: string
  /** who it is for, e.g. the program or the agency */
  subtitle?: string
  /** [label, value] of each filter, "All" when none */
  filters: [string, string][]
  /** "Read from the ELISE network and the … service" */
  source: string
  generatedAt: Date
  /** a few headline numbers above the table (PDF only) */
  summary?: [string, string][]
  columns: Column[]
  rows: Record<string, Value>[]
  /** printed under the table (PDF only), e.g. the masking rule */
  notes?: string[]
  empty?: string
}

const WIB = 'Asia/Jakarta'
const parts = (d: Date) =>
  Object.fromEntries(
    new Intl.DateTimeFormat('en-GB', {
      timeZone: WIB,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    })
      .formatToParts(d)
      .map(p => [p.type, p.value]),
  ) as Record<string, string>

const toDate = (v: Value): Date | null => {
  if (v === null || v === '' || v === 0) return null
  const d = typeof v === 'number' ? new Date(v * 1000) : new Date(v)
  return Number.isNaN(d.getTime()) ? null : d
}

/** "2026-11-21 10:03" in WIB: sortable in a spreadsheet. */
export function isoWib(d: Date) {
  const p = parts(d)
  return `${p.year}-${p.month}-${p.day} ${p.hour}:${p.minute}`
}

/** A date and time for people, without the zone: "Nov 21, 2026, 10:03 AM" / "21 Nov 2026, 10.03" (always WIB). */
const human = (d: Date, f: Format) => f.dateTime(d).replace(/[\u202f\u00a0]/g, ' ')

/** "Nov 21, 2026, 10:03 AM WIB" / "21 Nov 2026, 10.03 WIB" for people. */
export const humanWib = (d: Date, { t, f }: ReportI18n) => t('documents.report.wib', { time: human(d, f) })

/** A cell as the PDF shows it, in the report's language. */
export function displayValue(v: Value, kind: ColumnKind, f: Format): string {
  if (v === null || v === '') return '-'
  switch (kind) {
    case 'rupiah':
      return typeof v === 'number' ? f.rupiah(Math.round(v)) : String(v)
    case 'int':
      return typeof v === 'number' ? f.number(Math.round(v)) : String(v)
    case 'date': {
      const d = toDate(v)
      return d ? human(d, f) : '-'
    }
    case 'hash': {
      const h = String(v)
      return h.length > 22 ? `${h.slice(0, 10)}…${h.slice(-6)}` : h
    }
    default:
      return String(v)
  }
}

/** A cell as the CSV holds it: numbers stay numbers, dates become "YYYY-MM-DD HH:mm" (WIB), empty stays empty. */
export function csvValue(v: Value, kind: ColumnKind = 'text'): string {
  if (v === null) return ''
  if ((kind === 'int' || kind === 'rupiah') && typeof v === 'number') return String(Math.round(v))
  if (kind === 'date') {
    const d = toDate(v)
    return d ? isoWib(d) : ''
  }
  return String(v)
}

/**
 * One CSV field (RFC 4180): quoted when it holds a comma, quote or line break. A text value starting with = + - @ or a
 * control character gets a leading apostrophe so a spreadsheet never runs it as a formula.
 */
export function csvField(s: string, kind: ColumnKind = 'text') {
  const safe = kind !== 'int' && kind !== 'rupiah' && /^[=+\-@\t\r]/.test(s) ? `'${s}` : s
  return /[",\r\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe
}

export const CSV_BOM = '﻿'

/** The report's table as CSV text: a BOM (so spreadsheets read UTF-8), headers in the report's language, CRLF line ends. */
export function reportCsv(r: Pick<Report, 'columns' | 'rows'>): string {
  const lines = [
    r.columns.map(c => csvField(c.label)).join(','),
    ...r.rows.map(row => r.columns.map(c => csvField(csvValue(row[c.key] ?? null, c.kind), c.kind)).join(',')),
  ]
  return `${CSV_BOM}${lines.join('\r\n')}\r\n`
}

/** "payment-audit-2026-11-21.csv" */
export const reportFileName = (r: Pick<Report, 'slug' | 'generatedAt'>, ext: 'csv' | 'pdf') =>
  `${r.slug}-${isoWib(r.generatedAt).slice(0, 10)}.${ext}`

/** `all` ("All") for an empty filter value, otherwise the label of the chosen option. */
export const filterText = (value: string | null | undefined, all: string, labels: Record<string, string> = {}) =>
  value ? (labels[value] ?? value) : all
