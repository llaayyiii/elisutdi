'use client'
import { type DiplomaPackage, selectDisclosures } from '@elise/credentials'
import { ExternalLinkIcon, QrCodeIcon } from 'lucide-react'
import QRCode from 'qrcode'
import { useEffect, useMemo, useState } from 'react'
import { CopyButton } from '@/components/copy-button'
import { DiplomaPrint } from '@/components/diploma-print'
import { MonoLabel } from '@/components/elise'
import { buttonVariants } from '@/components/ui/button'
import { Textarea } from '@/components/ui/input'
import { demoVerifyLink } from '@/lib/demo-verify'
import { useI18n } from '@/lib/i18n/client'
import { diplomaLink } from '@/lib/links'
import { cn } from '@/lib/utils'

/** Bytes one QR code holds at the lowest error correction (version 40-L, byte mode). The link is plain ASCII. */
const QR_CAPACITY = 2953

type Qr = { link: string; src: string } | { link: string; error: string }

/** Choose which courses to reveal; the link and QR carry only those, everything else stays a salted digest. */
export function DiplomaShareBox({ pkg, verifierUrl, demoOrigin }: { pkg: DiplomaPackage; verifierUrl: string; demoOrigin?: string }) {
  const { t, f, locale } = useI18n()
  const [keep, setKeep] = useState<number[]>([])
  const [qr, setQr] = useState<Qr | null>(null)
  const link = useMemo(() => {
    if (demoOrigin) {
      const courses = keep.map(i => pkg.disclosures[i]?.record.courseCode).filter((c): c is string => !!c)
      return demoVerifyLink(demoOrigin, 'ijazah', pkg.tokenId, { courses })
    }
    return diplomaLink(verifierUrl, selectDisclosures(pkg, keep))
  }, [pkg, keep, verifierUrl, demoOrigin])
  const fits = link.length <= QR_CAPACITY

  useEffect(() => {
    if (!fits) return
    let live = true
    QRCode.toDataURL(link, {
      errorCorrectionLevel: demoOrigin ? 'M' : 'L',
      margin: demoOrigin ? 4 : 1,
      width: 384,
      color: { dark: '#000000', light: '#ffffff' },
    }).then(
      src => live && setQr({ link, src }),
      (e: unknown) => live && setQr({ link, error: t('mahasiswa.share.qrFailed', { message: (e as Error).message }) }),
    )
    return () => {
      live = false
    }
  }, [link, fits, t, demoOrigin])

  const current = qr?.link === link ? qr : null
  const tooLong = t('mahasiswa.share.tooLong', { length: link.length, capacity: QR_CAPACITY })
  const qrError = !fits ? tooLong : current && 'error' in current ? current.error : null

  const toggle = (i: number) => setKeep(k => (k.includes(i) ? k.filter(x => x !== i) : [...k, i].sort((a, b) => a - b)))
  const bySemester = [...new Set(pkg.disclosures.map(d => d.semesterId))].sort((a, b) => a - b)

  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_20rem]">
      <div className="grid content-start gap-4">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <p className="text-sm font-medium">{t('mahasiswa.share.revealed', { count: keep.length, total: pkg.disclosures.length })}</p>
          <div className="flex gap-3 text-xs">
            <button type="button" className="text-primary hover:underline" onClick={() => setKeep(pkg.disclosures.map((_, i) => i))}>
              {t('mahasiswa.share.showAll')}
            </button>
            <button type="button" className="text-primary hover:underline" onClick={() => setKeep([])}>
              {t('mahasiswa.share.hideAll')}
            </button>
          </div>
        </div>
        <p className="-mt-2 text-xs text-muted-foreground">{t('mahasiswa.share.always')}</p>
        {bySemester.map(s => (
          <fieldset key={s} className="grid gap-2">
            <legend className="mb-2 font-mono text-[11px] tracking-wider text-muted-foreground uppercase">{f.semester(s)}</legend>
            <ul className="divide-y rounded-lg border">
              {pkg.disclosures.map((d, i) =>
                d.semesterId !== s ? null : (
                  <li key={`${d.semesterId}:${d.record.courseCode}`}>
                    <label className="flex cursor-pointer items-center gap-3 px-3 py-2.5 text-sm hover:bg-muted/60">
                      <input
                        type="checkbox"
                        className="size-4 accent-[var(--primary)]"
                        checked={keep.includes(i)}
                        onChange={() => toggle(i)}
                        data-course={d.record.courseCode}
                      />
                      <span className="font-mono text-xs text-muted-foreground">{d.record.courseCode}</span>
                      <span className="min-w-0 flex-1">{d.title}</span>
                      <span className="font-mono text-xs">{d.record.letterGrade}</span>
                      <span className="w-12 text-right text-xs text-muted-foreground tabular-nums">{f.scoreX100(d.record.scoreX100)}</span>
                    </label>
                  </li>
                ),
              )}
            </ul>
          </fieldset>
        ))}
      </div>

      <div className="grid content-start gap-3">
        <MonoLabel className="text-muted-foreground">{t('mahasiswa.share.share')}</MonoLabel>
        {qrError ? (
          <div className="grid gap-2 rounded-lg border border-dashed bg-muted/40 p-4 text-sm" role="status" data-qr-error="">
            <span className="grid size-9 place-items-center rounded-full bg-warn text-warn-foreground">
              <QrCodeIcon className="size-4" />
            </span>
            <p className="font-medium">{t('mahasiswa.share.tooLongTitle')}</p>
            <p className="text-xs text-muted-foreground">{qrError}</p>
          </div>
        ) : (
          <div className="grid aspect-square place-items-center rounded-lg border bg-white p-3">
            {current && 'src' in current ? (
              // biome-ignore lint/performance/noImgElement: the QR is a data: URL generated in the browser; next/image cannot optimise it
              <img data-qr src={current.src} alt={t('mahasiswa.share.qrAlt')} className="size-full" />
            ) : (
              <p className="p-4 text-center text-xs text-neutral-600" role="status">
                {t('mahasiswa.share.qrPreparing')}
              </p>
            )}
          </div>
        )}
        <Textarea
          readOnly
          value={link}
          className="h-24 font-mono text-[11px] break-all md:text-[11px]"
          aria-label={t('mahasiswa.share.linkLabel')}
        />
        <div className="flex flex-wrap gap-2">
          <CopyButton value={link} label={t('mahasiswa.share.copy')} variant="default" />
          <a
            href={link}
            target="_blank"
            rel="noreferrer"
            data-diploma-link
            className={cn(buttonVariants({ variant: 'outline', size: 'sm' }))}
          >
            {t('mahasiswa.share.openVerify')} <ExternalLinkIcon />
          </a>
        </div>
        <p className="text-xs text-muted-foreground">
          {demoOrigin
            ? locale === 'id'
              ? 'Mode simulasi demo: QR pendek ini langsung bisa dipindai kamera HP dan membuka halaman pratinjau simulasi di portal ini.'
              : 'Demo simulation mode: this short QR scans cleanly on any phone camera and opens the simulated preview page on this portal.'
            : t('mahasiswa.share.fragment')}
        </p>
      </div>

      <div className="grid gap-3 border-t pt-6 lg:col-span-2">
        <MonoLabel className="text-muted-foreground">{t('mahasiswa.share.print')}</MonoLabel>
        <DiplomaPrint pkg={pkg} keep={keep} verifierUrl={verifierUrl} />
      </div>
    </div>
  )
}
