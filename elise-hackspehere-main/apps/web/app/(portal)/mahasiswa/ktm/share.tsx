'use client'
// The student's KTM: both faces, which fields the shared link and QR reveal, and the exports (PNG, PDF at ID-1 size,
// print). Everything happens in this browser: the salts never leave it except inside the link the student shares.
import { CARD_FIELDS, type CardField, DEFAULT_REVEALED, shareCard } from '@elise/credentials'
import { DownloadIcon, ExternalLinkIcon, FileDownIcon, ImageDownIcon, PrinterIcon } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { CopyButton } from '@/components/copy-button'
import { MonoLabel } from '@/components/elise'
import { CARD_H, CARD_W, KtmBack, type KtmFaceData, KtmFront, qrMatrix } from '@/components/ktm-card'
import { Button, buttonVariants } from '@/components/ui/button'
import { Textarea } from '@/components/ui/input'
import { demoVerifyLink } from '@/lib/demo-verify'
import { useI18n } from '@/lib/i18n/client'
import { ktmLink } from '@/lib/links'
import { imagesPdf } from '@/lib/pdf'
import type { CardDetail } from '@/lib/services'
import { cn } from '@/lib/utils'

/** 300 dpi at 85.6 mm. */
const PX_W = 1011
const PX_H = Math.round((PX_W * CARD_H) / CARD_W)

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

/** Rasterises one face (an <svg> on the page) at 300 dpi on white. */
async function faceCanvas(svg: SVGSVGElement): Promise<HTMLCanvasElement> {
  const xml = new XMLSerializer().serializeToString(svg)
  const img = new Image()
  img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(xml)}`
  await img.decode()
  const canvas = document.createElement('canvas')
  canvas.width = PX_W
  canvas.height = PX_H
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('canvas unavailable')
  ctx.fillStyle = '#ffffff'
  ctx.fillRect(0, 0, PX_W, PX_H)
  ctx.drawImage(img, 0, 0, PX_W, PX_H)
  return canvas
}

const toBlob = (c: HTMLCanvasElement, type: string, quality?: number) =>
  new Promise<Blob>((resolve, reject) => c.toBlob(b => (b ? resolve(b) : reject(new Error('image could not be made'))), type, quality))

export function KtmShare({
  detail,
  campus,
  verifierUrl,
  demoOrigin,
}: {
  detail: CardDetail
  campus: string
  verifierUrl: string
  demoOrigin?: string
}) {
  const { t, locale } = useI18n()
  const [reveal, setReveal] = useState<CardField[]>([...DEFAULT_REVEALED])
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [mounted, setMounted] = useState(false)
  const faces = useRef<HTMLDivElement>(null)
  useEffect(() => setMounted(true), [])

  const pkg = detail.package
  const values = useMemo(
    () => Object.fromEntries(pkg.disclosures.map(d => [d.field, d.value])) as Record<CardField, string>,
    [pkg.disclosures],
  )
  const link = useMemo(
    () =>
      demoOrigin ? demoVerifyLink(demoOrigin, 'ktm', detail.cardId, { fields: reveal }) : ktmLink(verifierUrl, shareCard(pkg, reveal)),
    [pkg, reveal, verifierUrl, demoOrigin, detail.cardId],
  )
  const qr = useMemo(() => qrMatrix(link), [link])
  const data: KtmFaceData = {
    cardId: detail.cardId,
    campus,
    values,
    photo: detail.photo,
    status: detail.status,
    validUntil: detail.validUntil,
    holder: detail.holder,
  }
  const toggle = (field: CardField) =>
    setReveal(r => (r.includes(field) ? r.filter(x => x !== field) : CARD_FIELDS.filter(x => x === field || r.includes(x))))

  async function exportAs(kind: 'png' | 'pdf') {
    const svgs = faces.current?.querySelectorAll<SVGSVGElement>('svg[data-ktm-face]')
    if (!svgs || svgs.length < 2) return
    setBusy(kind)
    setError(null)
    try {
      const [front, back] = await Promise.all([faceCanvas(svgs[0] as SVGSVGElement), faceCanvas(svgs[1] as SVGSVGElement)])
      const name = `KTM-${values.nim}`
      if (kind === 'png') {
        const gap = 48
        const sheet = document.createElement('canvas')
        sheet.width = PX_W * 2 + gap
        sheet.height = PX_H
        const ctx = sheet.getContext('2d') as CanvasRenderingContext2D
        ctx.fillStyle = '#ffffff'
        ctx.fillRect(0, 0, sheet.width, sheet.height)
        ctx.drawImage(front, 0, 0)
        ctx.drawImage(back, PX_W + gap, 0)
        download(await toBlob(sheet, 'image/png'), `${name}.png`)
      } else {
        const pages = await Promise.all(
          [front, back].map(async c => ({
            jpeg: new Uint8Array(await (await toBlob(c, 'image/jpeg', 0.92)).arrayBuffer()),
            width: PX_W,
            height: PX_H,
          })),
        )
        download(new Blob([imagesPdf(pages, 85.6, 54) as BlobPart], { type: 'application/pdf' }), `${name}.pdf`)
      }
    } catch (e) {
      setError(t('mahasiswa.card.exportFailed', { message: (e as Error).message }))
    } finally {
      setBusy(null)
    }
  }

  async function downloadPhoto() {
    const blob = await (await fetch(detail.photo)).blob()
    download(blob, `foto-${values.nim}.${blob.type.includes('svg') ? 'svg' : blob.type.includes('png') ? 'png' : 'jpg'}`)
  }

  return (
    <div className="grid grid-cols-1 items-start gap-6 xl:grid-cols-[minmax(0,1fr)_24rem]">
      <div ref={faces} className="grid min-w-0 grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-1 2xl:grid-cols-2" data-ktm-cards>
        <figure className="grid min-w-0 gap-2">
          <KtmFront data={data} className="h-auto w-full drop-shadow-sm" />
          <figcaption className="font-mono text-[11px] tracking-wider text-muted-foreground uppercase">
            {t('mahasiswa.card.front')}
          </figcaption>
        </figure>
        <figure className="grid min-w-0 gap-2">
          <KtmBack data={data} qr={qr} className="h-auto w-full drop-shadow-sm" />
          <figcaption className="font-mono text-[11px] tracking-wider text-muted-foreground uppercase">
            {t('mahasiswa.card.back', { count: reveal.length, total: CARD_FIELDS.length })}
          </figcaption>
        </figure>
      </div>

      <div className="grid min-w-0 grid-cols-1 content-start gap-5">
        <fieldset className="grid min-w-0 grid-cols-1 gap-2" data-ktm-fields>
          <legend className="mb-2 text-sm font-medium">{t('mahasiswa.card.reveal')}</legend>
          <p className="-mt-1 mb-1 text-xs text-muted-foreground">{t('mahasiswa.card.revealHint')}</p>
          <ul className="divide-y rounded-lg border">
            {CARD_FIELDS.map(field => (
              <li key={field}>
                <label className="flex cursor-pointer items-center gap-3 px-3 py-2 text-sm hover:bg-muted/60">
                  <input
                    type="checkbox"
                    className="size-4 accent-[var(--primary)]"
                    checked={reveal.includes(field)}
                    onChange={() => toggle(field)}
                    data-field={field}
                  />
                  <span className="w-28 shrink-0">{t(`mahasiswa.card.field.${field}`)}</span>
                  <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground">
                    {field === 'foto' ? t('mahasiswa.card.photoFingerprint') : values[field]}
                  </span>
                </label>
              </li>
            ))}
          </ul>
        </fieldset>

        <div className="grid grid-cols-1 gap-2">
          <MonoLabel className="text-muted-foreground">{t('mahasiswa.card.share')}</MonoLabel>
          <Textarea
            readOnly
            value={link}
            className="h-20 font-mono text-[11px] break-all md:text-[11px]"
            aria-label={t('mahasiswa.card.linkLabel')}
          />
          <div className="flex flex-wrap gap-2">
            <CopyButton value={link} label={t('mahasiswa.card.copy')} variant="default" />
            <a
              href={link}
              target="_blank"
              rel="noreferrer"
              data-ktm-link
              className={cn(buttonVariants({ variant: 'outline', size: 'sm' }))}
            >
              {t('mahasiswa.card.openVerify')} <ExternalLinkIcon />
            </a>
          </div>
          <p className="text-xs text-muted-foreground">
            {demoOrigin
              ? locale === 'id'
                ? 'Mode simulasi demo: QR pendek ini langsung bisa dipindai kamera HP dan membuka pratinjau simulasi di portal ini.'
                : 'Demo simulation mode: this short QR scans cleanly on any phone camera and opens the simulated preview page on this portal.'
              : `${qr ? t('mahasiswa.card.qrSame', { length: link.length }) : t('mahasiswa.card.qrTooLong')} ${t('mahasiswa.card.fragment')}`}
          </p>
        </div>

        <div className="grid grid-cols-1 gap-2">
          <MonoLabel className="text-muted-foreground">{t('mahasiswa.card.save')}</MonoLabel>
          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant="outline" onClick={() => exportAs('png')} disabled={!!busy} data-ktm-export="png">
              <ImageDownIcon /> {busy === 'png' ? t('mahasiswa.card.preparing') : t('mahasiswa.card.png')}
            </Button>
            <Button size="sm" variant="outline" onClick={() => exportAs('pdf')} disabled={!!busy} data-ktm-export="pdf">
              <FileDownIcon /> {busy === 'pdf' ? t('mahasiswa.card.preparing') : t('mahasiswa.card.pdf')}
            </Button>
            <Button size="sm" variant="outline" onClick={() => window.print()} data-ktm-export="print">
              <PrinterIcon /> {t('mahasiswa.card.print')}
            </Button>
            <Button size="sm" variant="ghost" onClick={downloadPhoto} data-ktm-export="foto">
              <DownloadIcon /> {t('mahasiswa.card.downloadPhoto')}
            </Button>
          </div>
          <p className="text-xs text-muted-foreground">{t('mahasiswa.card.exportHint')}</p>
          {error && (
            <p role="alert" className="rounded-lg bg-bad px-3 py-2 text-sm text-bad-foreground">
              {error}
            </p>
          )}
        </div>
      </div>

      {mounted &&
        createPortal(
          <div data-ktm-print aria-hidden>
            <KtmFront data={data} uid="-cetak" />
            <KtmBack data={data} qr={qr} uid="-cetak" />
          </div>,
          document.body,
        )}
    </div>
  )
}
