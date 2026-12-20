'use client'
// "Download diploma (PDF)" and "Print" for one diploma package, with the courses currently chosen in the share box. The
// sheet is built from lib/diploma-print.ts and drawn by components/diploma-sheet.tsx; the PDF is made in this browser
// (each page rasterised at 300 dpi, then lib/pdf.ts), and printing uses a copy portalled to <body> (see globals.css).
import type { DiplomaPackage } from '@elise/credentials'
import { FileDownIcon, PrinterIcon } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { createPortal } from 'react-dom'
import { DiplomaFace, PAGE_H, PAGE_W, SHEET_H, SHEET_W, TranscriptFace } from '@/components/diploma-sheet'
import { qrMatrix } from '@/components/ktm-card'
import { Button } from '@/components/ui/button'
import { diplomaFileName, diplomaSheet, transcriptPages } from '@/lib/diploma-print'
import { useI18n } from '@/lib/i18n/client'
import { imagesPdf, type PdfImage } from '@/lib/pdf'

/** 300 dpi on A4: the QR modules stay a few pixels wide even for a long link. */
const DPI = 300
const px = (units: number) => Math.round((units / 254) * DPI)

function download(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = name
  document.body.append(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

/** One <svg> page as a JPEG at 300 dpi on white. */
async function pageJpeg(svg: SVGSVGElement, w: number, h: number): Promise<PdfImage> {
  const xml = new XMLSerializer().serializeToString(svg)
  const img = new Image()
  img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(xml)}`
  await img.decode()
  const canvas = document.createElement('canvas')
  canvas.width = px(w)
  canvas.height = px(h)
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('canvas unavailable')
  ctx.fillStyle = '#ffffff'
  ctx.fillRect(0, 0, canvas.width, canvas.height)
  ctx.drawImage(img, 0, 0, canvas.width, canvas.height)
  const blob = await new Promise<Blob>((resolve, reject) =>
    canvas.toBlob(b => (b ? resolve(b) : reject(new Error('image could not be made'))), 'image/jpeg', 0.92),
  )
  return { jpeg: new Uint8Array(await blob.arrayBuffer()), width: canvas.width, height: canvas.height, widthMm: w / 10, heightMm: h / 10 }
}

export function DiplomaPrint({ pkg, keep, verifierUrl }: { pkg: DiplomaPackage; keep: number[]; verifierUrl: string }) {
  const [transcript, setTranscript] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [mounted, setMounted] = useState(false)
  useEffect(() => setMounted(true), [])
  const { t, f } = useI18n()

  const sheet = useMemo(() => diplomaSheet(pkg, keep, verifierUrl, { t, f }), [pkg, keep, verifierUrl, t, f])
  const qr = useMemo(() => qrMatrix(sheet.link), [sheet.link])
  const pages = transcript ? transcriptPages(sheet) : []

  async function exportPdf() {
    const svgs = document.querySelectorAll<SVGSVGElement>('[data-diploma-print] > svg[data-diploma-face]')
    if (!svgs.length) return
    setBusy(true)
    setError(null)
    try {
      const images: PdfImage[] = []
      for (const svg of svgs) {
        const landscape = svg.dataset.diplomaFace === 'ijazah'
        images.push(await pageJpeg(svg, landscape ? SHEET_W : PAGE_W, landscape ? SHEET_H : PAGE_H))
      }
      download(new Blob([imagesPdf(images, 297, 210) as BlobPart], { type: 'application/pdf' }), diplomaFileName(sheet, t))
    } catch (e) {
      setError(t('documents.diploma.print.failed', { error: (e as Error).message }))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="grid gap-4 sm:grid-cols-[minmax(0,18rem)_minmax(0,1fr)]" data-diploma-cetak>
      <DiplomaFace sheet={sheet} qr={qr} className="h-auto w-full rounded-md border shadow-sm" />
      <div className="grid content-start gap-3 text-sm">
        <p className="text-muted-foreground">
          {t('documents.diploma.print.lead')}{' '}
          {sheet.revealed.length
            ? t('documents.diploma.print.qrCourses', { count: sheet.revealed.length })
            : t('documents.diploma.print.qrNone')}
        </p>
        <label className="flex items-center gap-2">
          <input
            type="checkbox"
            className="size-4 accent-[var(--primary)]"
            checked={transcript && sheet.revealed.length > 0}
            disabled={sheet.revealed.length === 0}
            onChange={e => setTranscript(e.target.checked)}
            data-diploma-transcript
          />
          {t('documents.diploma.print.transcript')}
          {sheet.revealed.length > 0 && (
            <span className="text-muted-foreground">{t('documents.diploma.print.pages', { count: pages.length || 1 })}</span>
          )}
        </label>
        <div className="flex flex-wrap gap-2">
          <Button size="sm" onClick={exportPdf} disabled={busy} data-diploma-export="pdf">
            <FileDownIcon /> {busy ? t('documents.diploma.print.preparing') : t('documents.diploma.print.download')}
          </Button>
          <Button size="sm" variant="outline" onClick={() => window.print()} data-diploma-export="print">
            <PrinterIcon /> {t('common.action.print')}
          </Button>
        </div>
        {error && (
          <p role="alert" className="rounded-lg bg-bad px-3 py-2 text-sm text-bad-foreground">
            {error}
          </p>
        )}
      </div>
      {mounted &&
        createPortal(
          <div data-diploma-print data-link={sheet.link} data-pages={1 + pages.length} aria-hidden>
            <DiplomaFace sheet={sheet} qr={qr} />
            {pages.map((rows, i) => (
              <TranscriptFace key={rows[0]?.code ?? i} sheet={sheet} rows={rows} page={i + 1} pages={pages.length} />
            ))}
          </div>,
          document.body,
        )}
    </div>
  )
}
