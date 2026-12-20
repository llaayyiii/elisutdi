'use client'
// The ELISE pieces that carry their own words, re-exported from elise.tsx. Client components so they read the locale
// from the provider wherever they are rendered.
import { REPORT_STATUS, termLabel } from '@elise/credentials/labels'
import type { ReactNode } from 'react'
import { Badge } from '@/components/ui/badge'
import { useI18n } from '@/lib/i18n/client'
import type { ReportRow, Status } from '@/lib/services'
import { cn } from '@/lib/utils'

const STATUS_TONE: Record<Status, string> = {
  SELARAS: 'bg-ok text-ok-foreground',
  SELISIH: 'bg-bad text-bad-foreground',
  MENUNGGU: 'bg-warn text-warn-foreground',
}

/** Report status as a pill with a dot, in the glossary's words; `data-status` carries the raw value, the tooltip the
 * contract's code. */
export function StatusBadge({ status }: { status: Status | null | undefined }) {
  const { t, locale } = useI18n()
  const s = status ?? 'MENUNGGU'
  return (
    <span
      data-status={s}
      title={t('common.contractStatus', { code: REPORT_STATUS[s].code })}
      className={cn(
        'inline-flex h-6 w-fit shrink-0 items-center gap-1.5 rounded-full px-2.5 text-xs font-medium whitespace-nowrap',
        STATUS_TONE[s],
      )}
    >
      <span className="size-1.5 rounded-full bg-current" aria-hidden />
      {termLabel(REPORT_STATUS[s], locale)}
    </span>
  )
}

const REPORT_TONE: Record<ReportRow['state'], 'ok' | 'warn' | 'bad' | 'neutral' | 'info'> = {
  sealing: 'info',
  committed: 'warn',
  revealed: 'ok',
  superseded: 'neutral',
  failed: 'bad',
}

export function ReportStateBadge({ state }: { state: ReportRow['state'] }) {
  const t = useI18n().t
  return (
    <Badge tone={REPORT_TONE[state]} data-report-state={state}>
      {t(`common.reportState.${state}`)}
    </Badge>
  )
}

/** Hashes, roots and transactions: out of the main flow, one click away for auditors. */
export function TechDetails({ rows, className }: { rows: [string, ReactNode][]; className?: string }) {
  const t = useI18n().t
  return (
    <details className={cn('group text-sm', className)}>
      <summary className="inline-flex cursor-pointer list-none items-center gap-1 font-mono text-[11px] tracking-wider text-muted-foreground uppercase hover:text-foreground">
        <span className="transition-transform group-open:rotate-90">›</span> {t('common.techDetails')}
      </summary>
      <dl className="mt-3 grid grid-cols-[auto_minmax(0,1fr)] gap-x-6 gap-y-2 rounded-lg border bg-background/50 p-4 text-xs">
        {rows.map(([k, v]) => (
          <div key={k} className="contents">
            <dt className="text-muted-foreground">{k}</dt>
            <dd className="min-w-0 font-mono break-all">{v}</dd>
          </div>
        ))}
      </dl>
    </details>
  )
}
