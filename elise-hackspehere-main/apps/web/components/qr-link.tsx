'use client'
// A verifier link with its QR code when the link fits one, otherwise a plain note and the link (same rule as the
// diploma share box). The QR is drawn in the browser from the link itself.
import { ExternalLinkIcon, PrinterIcon, QrCodeIcon } from 'lucide-react'
import QRCode from 'qrcode'
import { useEffect, useState } from 'react'
import { CopyButton } from '@/components/copy-button'
import { Button, buttonVariants } from '@/components/ui/button'
import { useI18n } from '@/lib/i18n/client'
import { cn } from '@/lib/utils'

/** Bytes one QR code holds at the lowest error correction (version 40-L, byte mode). */
const QR_CAPACITY = 2953

/** `label` names what the link checks ("this receipt"), as in "to check {label}". */
export function QrLink({ link, label, size = 168 }: { link: string; label: string; size?: number }) {
  const { t, f } = useI18n()
  const fits = link.length <= QR_CAPACITY
  const [qr, setQr] = useState<{ link: string; src: string } | { link: string; error: string } | null>(null)
  useEffect(() => {
    if (!fits) return
    let live = true
    QRCode.toDataURL(link, { errorCorrectionLevel: 'L', margin: 1, width: size * 2 }).then(
      src => live && setQr({ link, src }),
      (e: unknown) => live && setQr({ link, error: (e as Error).message }),
    )
    return () => {
      live = false
    }
  }, [link, fits, size])
  const current = qr?.link === link ? qr : null
  return (
    <div className="flex flex-wrap items-start gap-4">
      {!fits || (current && 'error' in current) ? (
        <div
          className="grid max-w-64 gap-1 rounded-lg border border-dashed p-3 text-xs text-muted-foreground"
          role="status"
          data-qr-error=""
        >
          <QrCodeIcon className="size-4" />
          {fits && current && 'error' in current
            ? t('documents.qr.failed', { error: current.error })
            : t('documents.qr.tooLong', { length: f.number(link.length) })}
        </div>
      ) : (
        <div className="grid place-items-center rounded-md border bg-white p-1.5" style={{ width: size, height: size }}>
          {current && 'src' in current ? (
            // biome-ignore lint/performance/noImgElement: the QR is a data: URL generated in the browser; next/image cannot optimise it
            <img data-qr src={current.src} alt={t('documents.qr.alt', { what: label })} className="size-full" />
          ) : (
            <span className="text-[10px] text-neutral-600">{t('documents.qr.preparing')}</span>
          )}
        </div>
      )}
      <div className="grid min-w-0 flex-1 content-start gap-2 text-xs">
        <p className="text-muted-foreground">{t('documents.qr.hint', { what: label })}</p>
        {/* 12px keeps Fragment Mono's i, l and 1 apart on screen and on paper */}
        <p className="font-mono text-xs leading-relaxed break-all text-foreground/80 print:text-black" data-verifier-link>
          {link.length > 160 ? `${link.slice(0, 160)}…` : link}
        </p>
        <div className="flex flex-wrap gap-2" data-print-hide>
          <CopyButton value={link} label={t('documents.qr.copy')} copiedLabel={t('common.action.copied')} />
          <a
            href={link}
            target="_blank"
            rel="noreferrer"
            data-kwitansi-link
            className={cn(buttonVariants({ variant: 'outline', size: 'sm' }))}
          >
            {t('documents.qr.open')} <ExternalLinkIcon />
          </a>
        </div>
      </div>
    </div>
  )
}

export function PrintButton() {
  const { t } = useI18n()
  return (
    <Button size="sm" onClick={() => window.print()} data-print-hide>
      <PrinterIcon /> {t('documents.print.savePdf')}
    </Button>
  )
}
