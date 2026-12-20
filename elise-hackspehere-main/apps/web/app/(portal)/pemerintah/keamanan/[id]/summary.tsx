'use client'
// Compact scan summary: a side panel next to the chat on lg+, a bar + sheet on small screens.
import { ChevronRightIcon, PanelRightOpenIcon } from 'lucide-react'
import { useState } from 'react'
import { Badge } from '@/components/ui/badge'
import { Sheet, SheetContent, SheetDescription, SheetTitle } from '@/components/ui/sheet'
import { useI18n } from '@/lib/i18n/client'
import { rich } from '@/lib/i18n/rich'
import { cn } from '@/lib/utils'
import type { ScanDetailData } from './load'
import { remediationCounts } from './remediation'
import { scanStatus } from './status'
import { SEV_ORDER, SEVERITY, SectionLabel, sevCount, severityCounts, sevLabel, useScanFormat } from './ui'

export type TabId = 'sesi' | 'temuan' | 'aset' | 'graf' | 'intercept' | 'retest' | 'laporan'

function targets(data: ScanDetailData) {
  return data.scope.map(s => s.raw || s.net || s.domain || s.value).filter((x): x is string => !!x)
}

export function SummaryPanel({ data, onOpen, className }: { data: ScanDetailData; onOpen: (t: TabId) => void; className?: string }) {
  const { t } = useI18n()
  const fmt = useScanFormat()
  const task = data.task
  const st = task ? scanStatus(task.status, t) : null
  const c = severityCounts(data.findings)
  const total = data.findings.length
  const max = Math.max(1, ...SEV_ORDER.map(k => c[k]))
  const tok = data.tokens
  const tokIn = tok.reduce((n, m) => n + (m.input_tokens || 0), 0) || task?.tokens?.input_tokens || 0
  const tokOut = tok.reduce((n, m) => n + (m.output_tokens || 0), 0) || task?.tokens?.output_tokens || 0
  const calls = tok.reduce((n, m) => n + (m.calls || 0), 0)
  const scope = targets(data)
  const rem = remediationCounts(data.remediation)

  return (
    <div className={cn('flex min-w-0 flex-col divide-y', className)}>
      <section className="space-y-3 pb-5">
        <SectionLabel>{t('common.word.status')}</SectionLabel>
        <div className="flex flex-wrap items-center gap-2">
          {st ? (
            <Badge tone={st.tone}>
              <span className={cn('size-1.5 rounded-full', st.dot)} aria-hidden />
              {st.label}
            </Badge>
          ) : (
            <span className="text-[13px] text-muted-foreground">{t('pemerintah.scan.status.unknown')}</span>
          )}
        </div>
        <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1.5 text-[13px]">
          <dt className="text-muted-foreground">{t('pemerintah.scan.summary.created')}</dt>
          <dd className="text-right">{fmt.dateTime(task?.created_at)}</dd>
        </dl>
        {task?.description && (
          <div className="space-y-0.5 text-[13px]">
            <div className="text-muted-foreground">{t('pemerintah.scan.summary.description')}</div>
            <p className="break-words">{task.description}</p>
          </div>
        )}
      </section>

      <section className="space-y-3 py-5">
        <div className="flex items-baseline justify-between gap-2">
          <SectionLabel>{t('pemerintah.scan.summary.findings')}</SectionLabel>
          <span className="text-2xl font-semibold tabular-nums">{total}</span>
        </div>
        <ul className="space-y-2">
          {SEV_ORDER.map(k => (
            <li key={k} className="grid grid-cols-[4.5rem_minmax(0,1fr)_1.5rem] items-center gap-3 text-[13px]">
              <span className={c[k] > 0 ? SEVERITY[k].text : 'text-muted-foreground'}>{sevLabel(t, k)}</span>
              <span className="h-1.5 overflow-hidden rounded-full bg-muted">
                <span className={cn('block h-full rounded-full', SEVERITY[k].bar)} style={{ width: `${(c[k] / max) * 100}%` }} />
              </span>
              <span className={cn('text-right tabular-nums', c[k] > 0 ? 'font-medium' : 'text-muted-foreground')}>{c[k]}</span>
            </li>
          ))}
        </ul>
        {total > 0 && (
          <button
            type="button"
            onClick={() => onOpen('temuan')}
            className="inline-flex items-center gap-1 rounded text-[13px] font-medium text-primary outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring dark:text-info-foreground"
          >
            {t('pemerintah.scan.summary.viewFindings', { count: total })} <ChevronRightIcon className="size-3.5" aria-hidden />
          </button>
        )}
      </section>

      {total > 0 && !data.errors.remediation && (
        <section className="space-y-3 py-5" data-section="remediation-summary">
          <SectionLabel>{t('pemerintah.remediation.summary.title')}</SectionLabel>
          <div className="grid grid-cols-3 gap-2">
            {(
              [
                ['fixed', rem.fixed, 'text-ok-foreground'],
                ['overdue', rem.overdue, 'text-bad-foreground'],
                ['awaiting', rem.awaiting, 'text-warn-foreground'],
              ] as const
            ).map(([k, n, tone]) => (
              <button
                key={k}
                type="button"
                onClick={() => onOpen('temuan')}
                data-remediation-count={k}
                className="rounded-lg bg-muted/60 px-2.5 py-2 text-left outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring"
              >
                <div className="text-[11px] leading-tight text-muted-foreground">{t(`pemerintah.remediation.summary.${k}`)}</div>
                <div className={cn('text-[16px] font-semibold tabular-nums', n > 0 ? tone : 'text-muted-foreground')} data-count>
                  {fmt.num(n)}
                </div>
              </button>
            ))}
          </div>
        </section>
      )}

      <section className="space-y-3 py-5">
        <SectionLabel>{t('pemerintah.scan.summary.target')}</SectionLabel>
        {scope.length ? (
          <div className="flex flex-wrap gap-1.5">
            {scope.map(x => (
              <code key={x} className="max-w-full rounded-md bg-muted px-2 py-1 font-mono text-[12px] break-all">
                {x}
              </code>
            ))}
          </div>
        ) : (
          <p className="text-[13px] text-muted-foreground">{t('pemerintah.scan.summary.noScope')}</p>
        )}
      </section>

      <section className="space-y-3 py-5">
        <SectionLabel>{t('pemerintah.scan.summary.tokens')}</SectionLabel>
        <div className="grid grid-cols-2 gap-2">
          <div className="rounded-lg bg-muted/60 px-3 py-2">
            <div className="text-[11px] text-muted-foreground">{t('pemerintah.scan.summary.tokensIn')}</div>
            <div className="text-[14px] font-medium tabular-nums">{fmt.num(tokIn)}</div>
          </div>
          <div className="rounded-lg bg-muted/60 px-3 py-2">
            <div className="text-[11px] text-muted-foreground">{t('pemerintah.scan.summary.tokensOut')}</div>
            <div className="text-[14px] font-medium tabular-nums">{fmt.num(tokOut)}</div>
          </div>
        </div>
        {tok.length > 0 && (
          <ul className="space-y-1.5">
            {tok.map(m => (
              <li key={m.model} className="text-[12px]">
                <div className="truncate font-mono text-foreground/80" title={m.model}>
                  {m.model}
                </div>
                <div className="text-muted-foreground tabular-nums">
                  {t('pemerintah.scan.summary.modelLine', {
                    calls: fmt.num(m.calls),
                    input: fmt.num(m.input_tokens),
                    output: fmt.num(m.output_tokens),
                  })}
                </div>
              </li>
            ))}
          </ul>
        )}
        {calls === 0 && tok.length === 0 && <p className="text-[12px] text-muted-foreground">{t('pemerintah.scan.summary.noCalls')}</p>}
      </section>

      <nav aria-label={t('pemerintah.scan.summary.otherSections')} className="pt-3">
        {(
          [
            ['aset', t('pemerintah.scan.summary.nav.aset'), data.assets.length],
            ['graf', t('pemerintah.scan.summary.nav.graf'), data.graph.nodes.length],
            ['intercept', t('pemerintah.scan.summary.nav.intercept'), data.intercept.length],
            ['laporan', t('pemerintah.scan.tab.laporan'), null],
          ] as [TabId, string, number | null][]
        ).map(([id, label, n]) => (
          <button
            key={id}
            type="button"
            onClick={() => onOpen(id)}
            className="flex w-full items-center gap-2 rounded-md px-2 py-2 text-left text-[13px] outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring"
          >
            <span className="flex-1">{label}</span>
            {n !== null && <span className="text-muted-foreground tabular-nums">{n}</span>}
            <ChevronRightIcon className="size-3.5 text-muted-foreground" aria-hidden />
          </button>
        ))}
      </nav>
    </div>
  )
}

/** Small screens: one-line summary with a button that opens the full panel in a sheet. */
export function SummaryBar({ data, onOpen }: { data: ScanDetailData; onOpen: (t: TabId) => void }) {
  const { t } = useI18n()
  const [open, setOpen] = useState(false)
  const st = data.task ? scanStatus(data.task.status, t) : null
  const c = severityCounts(data.findings)
  const total = data.findings.length
  return (
    <>
      <div className="flex min-w-0 items-center gap-3 rounded-xl bg-card px-3 py-2 ring-1 ring-foreground/10">
        <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-3 gap-y-1 text-[13px]">
          {st && (
            <span className="flex items-center gap-1.5">
              <span className={cn('size-2 rounded-full', st.dot)} aria-hidden />
              {st.label}
            </span>
          )}
          <button
            type="button"
            onClick={() => onOpen('temuan')}
            className="flex items-center gap-1.5 rounded outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <span>
              {rich(t('pemerintah.scan.summary.findingsCount', { count: total }), {
                b: x => <span className="font-medium tabular-nums">{x}</span>,
              })}
            </span>
            {SEV_ORDER.filter(k => c[k] > 0).map(k => (
              <span key={k} className={cn('text-[12px]', SEVERITY[k].text)}>
                · {sevCount(t, k, c[k])}
              </span>
            ))}
          </button>
        </div>
        <button
          type="button"
          onClick={() => setOpen(true)}
          aria-label={t('pemerintah.scan.summary.open')}
          className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-lg border px-2.5 text-[12px] font-medium outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring"
        >
          <PanelRightOpenIcon className="size-3.5" aria-hidden />
          {t('pemerintah.scan.summary.button')}
        </button>
      </div>
      <Sheet open={open} onOpenChange={setOpen}>
        <SheetContent side="right" className="w-[88vw] overflow-y-auto p-5 sm:max-w-sm">
          <SheetTitle className="pr-8">{t('pemerintah.scan.summary.title')}</SheetTitle>
          <SheetDescription className="mb-4 text-[13px]">
            {data.task?.name || t('pemerintah.scan.untitled', { id: data.id })}
          </SheetDescription>
          <SummaryPanel
            data={data}
            onOpen={tab => {
              setOpen(false)
              onOpen(tab)
            }}
          />
        </SheetContent>
      </Sheet>
    </>
  )
}
