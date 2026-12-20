// The two faces of a digital KTM as SVG at ID-1 proportions (85.6 × 54 mm; one unit = 0.1 mm). The same markup is shown
// on screen, printed at card size, and rasterised for PNG/PDF, so fonts are generic (no web font inside an SVG image)
// and every image is a data: URL. The words come from the `documents.card` catalog in the viewer's language, so the faces
// are rendered inside a client component (they read the language with useI18n).
import type { CardField, CardStatus } from '@elise/credentials'
import QRCode from 'qrcode'
import { useI18n } from '@/lib/i18n/client'

export const CARD_W = 856
export const CARD_H = 540
const COBALT = '#0647b3'
const INK = '#151515'
const MUTED = '#5e5e5b'
const FONT = 'Helvetica, Arial, sans-serif'
const MONO = 'Menlo, Consolas, monospace'

export type QrMatrix = { size: number; path: string }

/** QR modules of `text` as one SVG path (crisp at any print size), or null when it doesn't fit a QR code. */
export function qrMatrix(text: string): QrMatrix | null {
  try {
    const { size, data } = QRCode.create(text, { errorCorrectionLevel: 'L' }).modules
    let path = ''
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) if (data[y * size + x]) path += `M${x} ${y}h1v1h-1z`
    return { size, path }
  } catch {
    return null
  }
}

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

const initialsOf = (campus: string) =>
  campus
    .replace(/^(universitas|institut|politeknik|sekolah tinggi)\s+/i, '')
    .split(/\s+/)
    .filter(w => /^[A-Za-z]/.test(w))
    .map(w => w[0]?.toUpperCase())
    .join('')
    .slice(0, 3) || 'K'

export type KtmFaceData = {
  cardId: number
  campus: string
  values: Record<CardField, string>
  photo: string
  status: CardStatus
  validUntil: number
  holder: string
}

function Label({ x, y, children }: { x: number; y: number; children: string }) {
  return (
    <text x={x} y={y} fontFamily={FONT} fontSize="17" letterSpacing="2" fill={MUTED}>
      {children.toUpperCase()}
    </text>
  )
}

function Value({
  x,
  y,
  size = 26,
  width,
  mono,
  bold,
  children,
}: {
  x: number
  y: number
  size?: number
  width: number
  mono?: boolean
  bold?: boolean
  children: string
}) {
  return (
    <text
      x={x}
      y={y}
      fontFamily={mono ? MONO : FONT}
      fontSize={fit(children, size, width, mono ? 0.62 : 0.56)}
      fontWeight={bold ? 700 : 400}
      fill={INK}
    >
      {children}
    </text>
  )
}

/** `uid` keeps clip-path ids unique when the same card is on the page twice (screen and print copies). */
export function KtmFront({ data, className, uid = '' }: { data: KtmFaceData; className?: string; uid?: string }) {
  const { t, f } = useI18n()
  const v = data.values
  const clip = `ktm-front-${data.cardId}${uid}`
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox={`0 0 ${CARD_W} ${CARD_H}`}
      className={className}
      role="img"
      aria-label={t('documents.card.frontAria', { name: v.nama, nim: v.nim })}
      data-ktm-face="depan"
    >
      <defs>
        <clipPath id={`${clip}-card`}>
          <rect width={CARD_W} height={CARD_H} rx="32" />
        </clipPath>
        <clipPath id={`${clip}-photo`}>
          <rect x="40" y="160" width="186" height="248" rx="12" />
        </clipPath>
      </defs>
      <g clipPath={`url(#${clip}-card)`}>
        <rect width={CARD_W} height={CARD_H} fill="#ffffff" />
        <rect width={CARD_W} height="128" fill={COBALT} />
        <rect x="40" y="24" width="80" height="80" rx="16" fill="#ffffff" />
        <text
          x="80"
          y="76"
          textAnchor="middle"
          fontFamily={FONT}
          fontSize={fit(initialsOf(data.campus), 30, 64, 0.7)}
          fontWeight="700"
          fill={COBALT}
        >
          {initialsOf(data.campus)}
        </text>
        <text x="140" y="64" fontFamily={FONT} fontSize={fit(data.campus, 34, 520)} fontWeight="700" fill="#ffffff">
          {data.campus}
        </text>
        <text x="140" y="100" fontFamily={FONT} fontSize="20" letterSpacing="3" fill="#ffffff" fillOpacity="0.85">
          {t('documents.card.heading')}
        </text>
        <text x="816" y="60" textAnchor="end" fontFamily={MONO} fontSize="20" letterSpacing="4" fill="#ffffff">
          ELISE
        </text>
        <text x="816" y="92" textAnchor="end" fontFamily={FONT} fontSize="16" letterSpacing="2" fill="#ffffff" fillOpacity="0.8">
          {t('documents.card.digital')}
        </text>

        <rect x="39" y="159" width="188" height="250" rx="13" fill="#ececea" />
        <image
          href={data.photo}
          x="40"
          y="160"
          width="186"
          height="248"
          preserveAspectRatio="xMidYMid slice"
          clipPath={`url(#${clip}-photo)`}
        />

        <Label x={256} y={186}>
          {t('documents.card.name')}
        </Label>
        <Value x={256} y={224} size={36} width={560} bold>
          {v.nama}
        </Value>
        <Label x={256} y={264}>
          {t('documents.card.nim')}
        </Label>
        <Value x={256} y={298} size={30} width={300} mono>
          {v.nim}
        </Value>
        <Label x={620} y={264}>
          {t('documents.card.cohort')}
        </Label>
        <Value x={620} y={298} size={30} width={196}>
          {v.angkatan}
        </Value>
        <Label x={256} y={338}>
          {t('documents.card.program')}
        </Label>
        <Value x={256} y={370} width={560}>
          {`${v.jenjang} ${v.prodi}`}
        </Value>
        <Label x={256} y={408}>
          {t('documents.card.faculty')}
        </Label>
        <Value x={256} y={440} width={560}>
          {v.fakultas}
        </Value>

        <rect y="472" width={CARD_W} height="68" fill="#f4f4f2" />
        <text x="40" y="514" fontFamily={FONT} fontSize="22" fill={INK}>
          {t('documents.card.validUntil')} <tspan fontWeight="700">{f.longDate(data.validUntil)}</tspan>
        </text>
        <rect x="676" y="487" width="140" height="38" rx="19" fill={data.status === 'aktif' ? '#d9f2e1' : '#fbefd5'} />
        <text
          x="746"
          y="513"
          textAnchor="middle"
          fontFamily={FONT}
          fontSize="20"
          fontWeight="700"
          letterSpacing="2"
          fill={data.status === 'aktif' ? '#14632f' : '#7a4b00'}
        >
          {t(`documents.card.status.${data.status}`)}
        </text>
      </g>
      <rect x="1" y="1" width={CARD_W - 2} height={CARD_H - 2} rx="31" fill="none" stroke="#d3d3cf" strokeWidth="2" />
    </svg>
  )
}

export function KtmBack({ data, qr, className, uid = '' }: { data: KtmFaceData; qr: QrMatrix | null; className?: string; uid?: string }) {
  const { t } = useI18n()
  const v = data.values
  const clip = `ktm-back-${data.cardId}${uid}`
  const note = wrap(t('documents.card.howTo'), 46)
  const heading = t('documents.card.backHeading', { campus: data.campus.toUpperCase() })
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox={`0 0 ${CARD_W} ${CARD_H}`}
      className={className}
      role="img"
      aria-label={t('documents.card.backAria', { name: v.nama })}
      data-ktm-face="belakang"
    >
      <defs>
        <clipPath id={`${clip}-card`}>
          <rect width={CARD_W} height={CARD_H} rx="32" />
        </clipPath>
      </defs>
      <g clipPath={`url(#${clip}-card)`}>
        <rect width={CARD_W} height={CARD_H} fill="#ffffff" />
        <rect width={CARD_W} height="56" fill={COBALT} />
        <text x="40" y="37" fontFamily={FONT} fontSize={fit(heading, 20, 600)} letterSpacing="2" fill="#ffffff">
          {heading}
        </text>
        <text x="816" y="37" textAnchor="end" fontFamily={MONO} fontSize="18" fill="#ffffff" fillOpacity="0.85">
          {t('documents.card.number', { number: String(data.cardId) })}
        </text>

        <Label x={40} y={108}>
          {t('documents.card.email')}
        </Label>
        <Value x={40} y={140} size={24} width={430}>
          {v.email}
        </Value>
        <Label x={40} y={184}>
          {t('documents.card.statusLabel')}
        </Label>
        <Value x={40} y={220} size={32} width={430} bold>
          {t(`documents.card.statusValue.${data.status}`)}
        </Value>
        <Label x={40} y={264}>
          {t('documents.card.holder')}
        </Label>
        <Value x={40} y={294} size={20} width={430} mono>
          {`${data.holder.slice(0, 12)}…${data.holder.slice(-10)}`}
        </Value>
        {note.map((line, i) => (
          <text key={line} x="40" y={352 + i * 26} fontFamily={FONT} fontSize="18" fill={MUTED}>
            {line}
          </text>
        ))}

        {qr ? (
          <g transform={`translate(516 84) scale(${300 / (qr.size + 4)}) translate(2 2)`} data-ktm-qr={qr.size}>
            <rect x="-2" y="-2" width={qr.size + 4} height={qr.size + 4} fill="#ffffff" />
            <path d={qr.path} fill="#000000" shapeRendering="crispEdges" />
          </g>
        ) : (
          <g>
            <rect x="516" y="84" width="300" height="300" rx="12" fill="#f4f4f2" stroke="#d3d3cf" strokeDasharray="8 6" />
            <text x="666" y="230" textAnchor="middle" fontFamily={FONT} fontSize="18" fill={MUTED}>
              {t('documents.card.qrTooLong')}
            </text>
          </g>
        )}
        <text x="666" y="420" textAnchor="middle" fontFamily={FONT} fontSize="20" fontWeight="700" fill={INK}>
          {t('documents.card.scan')}
        </text>
        <text x="666" y="446" textAnchor="middle" fontFamily={FONT} fontSize="16" fill={MUTED}>
          {t('documents.card.scanHint')}
        </text>
        <rect y="492" width={CARD_W} height="48" fill="#f4f4f2" />
        <text x="40" y="523" fontFamily={FONT} fontSize="17" fill={MUTED}>
          {t('documents.card.lost')}
        </text>
      </g>
      <rect x="1" y="1" width={CARD_W - 2} height={CARD_H - 2} rx="31" fill="none" stroke="#d3d3cf" strokeWidth="2" />
    </svg>
  )
}
