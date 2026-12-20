// The printed diploma as SVG: an A4 landscape sheet and A4 portrait transcript pages (one unit = 0.1 mm). The same
// markup is shown as a preview, printed, and rasterised for the PDF, so fonts are generic families and the QR is a
// vector path. The values come from lib/diploma-print.ts and the words from the `documents.diploma` catalog in the
// viewer's language, so the faces are rendered inside a client component (they read the language with useI18n).
import type { QrMatrix } from '@/components/ktm-card'
import { type DiplomaSheet, revealedCredits, type TranscriptRow } from '@/lib/diploma-print'
import { useI18n } from '@/lib/i18n/client'

export const SHEET_W = 2970
export const SHEET_H = 2100
const COBALT = '#0647b3'
const INK = '#151515'
const MUTED = '#5e5e5b'
const RULE = '#d3d3cf'
const SANS = 'Helvetica, Arial, sans-serif'
const SERIF = 'Georgia, "Times New Roman", serif'
const MONO = 'Menlo, Consolas, monospace'

/** Font size so `text` fits `width` units (Helvetica averages about 0.56 em per character). */
const fit = (text: string, base: number, width: number, em = 0.56) => Math.min(base, width / Math.max(1, text.length * em))

/** Greedy word wrap by character count. */
function wrap(text: string, perLine: number): string[] {
  const lines: string[] = []
  let line = ''
  for (const w of text.split(/\s+/)) {
    if (line && `${line} ${w}`.length > perLine) {
      lines.push(line)
      line = w
    } else line = line ? `${line} ${w}` : w
  }
  if (line) lines.push(line)
  return lines
}

function Fact({ x, label, value, width }: { x: number; label: string; value: string; width: number }) {
  return (
    <g>
      <text x={x} y={1330} fontFamily={SANS} fontSize="30" letterSpacing="4" fill={MUTED}>
        {label.toUpperCase()}
      </text>
      <text x={x} y={1392} fontFamily={SANS} fontSize={fit(value, 46, width)} fontWeight="700" fill={INK}>
        {value}
      </text>
    </g>
  )
}

/** The diploma itself: one A4 landscape page. */
export function DiplomaFace({ sheet, qr, className }: { sheet: DiplomaSheet; qr: QrMatrix | null; className?: string }) {
  const { t } = useI18n()
  const note = wrap(sheet.howToVerify, 92)
  const facts: [string, string][] = [
    [t('documents.diploma.fact.yudisium'), sheet.yudisium],
    [t('documents.diploma.fact.gpa'), sheet.gpa],
    [t('documents.diploma.fact.credits'), String(sheet.credits)],
    [t('documents.diploma.fact.issued'), sheet.issuedOn],
    [t('documents.diploma.fact.number'), `#${sheet.tokenId}`],
  ]
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox={`0 0 ${SHEET_W} ${SHEET_H}`}
      className={className}
      role="img"
      aria-label={t('documents.diploma.aria', { name: sheet.name, title: sheet.title })}
      data-diploma-face="ijazah"
    >
      <rect width={SHEET_W} height={SHEET_H} fill="#ffffff" />
      <rect x="80" y="80" width={SHEET_W - 160} height={SHEET_H - 160} fill="none" stroke={COBALT} strokeWidth="8" />
      <rect x="112" y="112" width={SHEET_W - 224} height={SHEET_H - 224} fill="none" stroke={COBALT} strokeWidth="2" />

      <text
        x="220"
        y="272"
        fontFamily={SANS}
        fontSize={fit(sheet.campus.toUpperCase(), 44, 1900, 0.7)}
        letterSpacing="6"
        fontWeight="700"
        fill={COBALT}
      >
        {sheet.campus.toUpperCase()}
      </text>
      <text x={SHEET_W - 220} y="272" textAnchor="end" fontFamily={MONO} fontSize="34" letterSpacing="8" fill={COBALT}>
        ELISE
      </text>
      <line x1="220" y1="318" x2={SHEET_W - 220} y2="318" stroke={RULE} strokeWidth="3" />

      <text x={SHEET_W / 2} y="520" textAnchor="middle" fontFamily={SERIF} fontSize="150" letterSpacing="24" fill={INK}>
        {t('documents.diploma.heading')}
      </text>
      <text x={SHEET_W / 2} y="610" textAnchor="middle" fontFamily={SANS} fontSize="38" fill={MUTED}>
        {t('documents.diploma.certify')}
      </text>
      <text
        x={SHEET_W / 2}
        y="790"
        textAnchor="middle"
        fontFamily={SERIF}
        fontSize={fit(sheet.name, 120, 2300, 0.5)}
        fill={INK}
        data-field="nama"
      >
        {sheet.name}
      </text>
      <line x1={SHEET_W / 2 - 900} y1="840" x2={SHEET_W / 2 + 900} y2="840" stroke={RULE} strokeWidth="3" />
      <text x={SHEET_W / 2} y="940" textAnchor="middle" fontFamily={SANS} fontSize="38" fill={MUTED}>
        {t('documents.diploma.completed')}
      </text>
      <text
        x={SHEET_W / 2}
        y="1030"
        textAnchor="middle"
        fontFamily={SANS}
        fontSize={fit(sheet.programme, 62, 2300)}
        fontWeight="700"
        fill={INK}
      >
        {sheet.programme}
      </text>
      <text x={SHEET_W / 2} y="1110" textAnchor="middle" fontFamily={SANS} fontSize="38" fill={MUTED}>
        {t('documents.diploma.awarded', { body: sheet.awardingBody })}
      </text>
      <text x={SHEET_W / 2} y="1200" textAnchor="middle" fontFamily={SERIF} fontSize={fit(sheet.degree, 72, 2300, 0.5)} fill={COBALT}>
        {sheet.degree}
      </text>

      <line x1="220" y1="1262" x2="2040" y2="1262" stroke={RULE} strokeWidth="2" />
      {facts.map(([label, value], i) => (
        <Fact key={label} x={220 + i * 370} label={label} value={value} width={340} />
      ))}
      <line x1="220" y1="1440" x2="2040" y2="1440" stroke={RULE} strokeWidth="2" />

      <text x="220" y="1530" fontFamily={SANS} fontSize="30" letterSpacing="4" fill={MUTED}>
        {t('documents.diploma.issuedBy')}
      </text>
      <text x="220" y="1590" fontFamily={SANS} fontSize={fit(sheet.campus, 44, 1800)} fontWeight="700" fill={INK}>
        {sheet.campus}
      </text>
      <text x="220" y="1640" fontFamily={MONO} fontSize="28" fill={MUTED}>
        {t('documents.diploma.issuerKey', { key: sheet.issuerShort })}
      </text>
      <text x="220" y="1690" fontFamily={SANS} fontSize="28" fill={MUTED}>
        {sheet.revealed.length
          ? t('documents.diploma.qrCourses', { shown: sheet.revealed.length, total: sheet.courseCount })
          : t('documents.diploma.qrNoCourses', { total: sheet.courseCount })}
      </text>
      {note.map((line, i) => (
        <text key={line} x="220" y={1770 + i * 40} fontFamily={SANS} fontSize="28" fill={MUTED}>
          {line}
        </text>
      ))}

      {qr ? (
        <g transform={`translate(2130 1300) scale(${600 / (qr.size + 4)}) translate(2 2)`} data-diploma-qr={qr.size}>
          <rect x="-2" y="-2" width={qr.size + 4} height={qr.size + 4} fill="#ffffff" />
          <path d={qr.path} fill="#000000" shapeRendering="crispEdges" />
        </g>
      ) : (
        <g data-diploma-qr="0">
          <rect x="2130" y="1300" width="600" height="600" fill="#f4f4f2" stroke={RULE} strokeDasharray="12 10" />
          <text x="2430" y="1590" textAnchor="middle" fontFamily={SANS} fontSize="30" fill={MUTED}>
            {t('documents.diploma.qrTooLong')}
          </text>
          <text x="2430" y="1636" textAnchor="middle" fontFamily={SANS} fontSize="26" fill={MUTED}>
            {t('documents.diploma.qrTooLongHint')}
          </text>
        </g>
      )}
      <text
        x="2430"
        y="1950"
        textAnchor="middle"
        fontFamily={MONO}
        fontSize={fit(sheet.shortLink, 24, 620, 0.62)}
        fill={INK}
        data-short-link
      >
        {sheet.shortLink}
      </text>
    </svg>
  )
}

export const PAGE_W = 2100
export const PAGE_H = 2970
const COLS = { semester: 160, code: 520, title: 760, credits: 1560, letter: 1720, score: 1940 }

/** One A4 portrait page listing only the courses the holder revealed. */
export function TranscriptFace({
  sheet,
  rows,
  page,
  pages,
  className,
}: {
  sheet: DiplomaSheet
  rows: TranscriptRow[]
  page: number
  pages: number
  className?: string
}) {
  const { t } = useI18n()
  const top = 760
  const step = 76
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox={`0 0 ${PAGE_W} ${PAGE_H}`}
      className={className}
      role="img"
      aria-label={t('documents.diploma.transcript.aria', { page, pages })}
      data-diploma-face="transkrip"
    >
      <rect width={PAGE_W} height={PAGE_H} fill="#ffffff" />
      <rect width={PAGE_W} height="24" fill={COBALT} />
      <text
        x="160"
        y="220"
        fontFamily={SANS}
        fontSize={fit(sheet.campus.toUpperCase(), 36, 1500, 0.7)}
        letterSpacing="5"
        fontWeight="700"
        fill={COBALT}
      >
        {sheet.campus.toUpperCase()}
      </text>
      <text x={PAGE_W - 160} y="220" textAnchor="end" fontFamily={MONO} fontSize="30" letterSpacing="6" fill={COBALT}>
        ELISE
      </text>
      <text x="160" y="340" fontFamily={SERIF} fontSize="74" fill={INK}>
        {t('documents.diploma.transcript.title')}
      </text>
      <text x="160" y="420" fontFamily={SANS} fontSize={fit(`${sheet.name} · ${sheet.title}`, 38, 1780)} fill={INK}>
        {`${sheet.name} · ${sheet.title}`}
      </text>
      <text x="160" y="480" fontFamily={SANS} fontSize="30" fill={MUTED}>
        {t('documents.diploma.transcript.summary', {
          number: String(sheet.tokenId),
          yudisium: sheet.yudisium,
          gpa: sheet.gpa,
          credits: sheet.credits,
        })}
      </text>
      {wrap(t('documents.diploma.transcript.note', { shown: sheet.revealed.length, total: sheet.courseCount }), 110).map((line, i) => (
        <text key={line} x="160" y={560 + i * 42} fontFamily={SANS} fontSize="28" fill={MUTED}>
          {line}
        </text>
      ))}

      <g fontFamily={SANS} fontSize="26" letterSpacing="3" fill={MUTED}>
        <text x={COLS.semester} y={top - 40}>
          {t('documents.diploma.transcript.col.semester')}
        </text>
        <text x={COLS.code} y={top - 40}>
          {t('documents.diploma.transcript.col.code')}
        </text>
        <text x={COLS.title} y={top - 40}>
          {t('documents.diploma.transcript.col.course')}
        </text>
        <text x={COLS.credits + 80} y={top - 40} textAnchor="end">
          {t('documents.diploma.transcript.col.credits')}
        </text>
        <text x={COLS.letter + 60} y={top - 40} textAnchor="end">
          {t('documents.diploma.transcript.col.grade')}
        </text>
        <text x={COLS.score} y={top - 40} textAnchor="end">
          {t('documents.diploma.transcript.col.score')}
        </text>
      </g>
      <line x1="160" y1={top - 16} x2={PAGE_W - 160} y2={top - 16} stroke={INK} strokeWidth="3" />
      {rows.map((r, i) => {
        const y = top + 44 + i * step
        return (
          <g key={`${r.semester}:${r.code}`} fontFamily={SANS} fill={INK} data-transcript-row={r.code}>
            <text x={COLS.semester} y={y} fontSize="28">
              {r.semester}
            </text>
            <text x={COLS.code} y={y} fontFamily={MONO} fontSize="28">
              {r.code}
            </text>
            <text x={COLS.title} y={y} fontSize={fit(r.title, 30, 760)}>
              {r.title}
            </text>
            <text x={COLS.credits + 80} y={y} fontSize="30" textAnchor="end">
              {r.credits}
            </text>
            <text x={COLS.letter + 60} y={y} fontSize="30" fontWeight="700" textAnchor="end">
              {r.letter}
            </text>
            <text x={COLS.score} y={y} fontSize="30" textAnchor="end">
              {r.score}
            </text>
            <line x1="160" y1={y + 28} x2={PAGE_W - 160} y2={y + 28} stroke={RULE} strokeWidth="2" />
          </g>
        )
      })}
      {page === pages && (
        <text x="160" y={top + 44 + rows.length * step + 40} fontFamily={SANS} fontSize="28" fill={MUTED}>
          {t('documents.diploma.transcript.total', { credits: revealedCredits(sheet) })}
        </text>
      )}
      <line x1="160" y1={PAGE_H - 200} x2={PAGE_W - 160} y2={PAGE_H - 200} stroke={RULE} strokeWidth="2" />
      <text x="160" y={PAGE_H - 140} fontFamily={MONO} fontSize="24" fill={MUTED}>
        {sheet.shortLink}
      </text>
      <text x={PAGE_W - 160} y={PAGE_H - 140} textAnchor="end" fontFamily={SANS} fontSize="26" fill={MUTED}>
        {t('documents.diploma.transcript.page', { page, pages })}
      </text>
    </svg>
  )
}
