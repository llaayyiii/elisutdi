'use client'
import {
  ArrowLeftIcon,
  ChevronDownIcon,
  DownloadIcon,
  FileTextIcon,
  NetworkIcon,
  RotateCcwIcon,
  SearchCheckIcon,
  ServerIcon,
  ShieldCheckIcon,
} from 'lucide-react'
import Link from 'next/link'
import { useCallback, useEffect, useRef, useState } from 'react'
import { CopyButton } from '@/components/copy-button'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import type { T } from '@/lib/i18n'
import { useI18n } from '@/lib/i18n/client'
import { rich } from '@/lib/i18n/rich'
import type { ScanAsset, ScanFinding, ScanFindingDetail, ScanInterceptRow, ScanRemediation, ScanRetest } from '@/lib/services'
import { cn } from '@/lib/utils'
import { AttackMap } from './attack-map'
import { SesiChat } from './chat'
import type { ScanDetailData } from './load'
import { Markdown } from './markdown'
import { findingKey, RemediationSection, RemediationStatusPill } from './remediation'
import { scanStatus, TERMINAL } from './status'
import { SummaryBar, SummaryPanel, type TabId } from './summary'
import {
  CodeBlock,
  EmptyState,
  ErrorNote,
  Panel,
  SEV_ACCENT,
  SEV_RANK,
  SEVERITY,
  SectionLabel,
  sevCount,
  severityCounts,
  sevLabel,
  type Tone,
  useScanFormat,
} from './ui'

/** A label from a small set of known engine values; anything new shows as the engine sent it. */
function known<K extends string>(keys: readonly K[], value: string, label: (k: K) => string): string {
  return (keys as readonly string[]).includes(value) ? label(value as K) : value
}

/** Fill in any missing fields so a partial poll/HMR payload can never crash the render. */
function normalize(d: Partial<ScanDetailData> | null | undefined, id: string): ScanDetailData {
  return {
    id: d?.id ?? id,
    task: d?.task ?? null,
    findings: d?.findings ?? [],
    assets: d?.assets ?? [],
    activity: d?.activity ?? [],
    scope: d?.scope ?? [],
    tokens: d?.tokens ?? [],
    graph: d?.graph ?? { nodes: [], edges: [] },
    intercept: d?.intercept ?? [],
    report: d?.report ?? '',
    remediation: d?.remediation ?? [],
    errors: d?.errors ?? {},
  }
}

const TAB_IDS: TabId[] = ['sesi', 'temuan', 'aset', 'graf', 'intercept', 'retest', 'laporan']
// Tabs that fill the viewport (their content scrolls inside) instead of growing the page.
const FILL: Set<TabId> = new Set(['sesi', 'graf'])

export function ScanDetail({ initial }: { initial: ScanDetailData }) {
  const { t } = useI18n()
  const [data, setData] = useState<ScanDetailData>(() => normalize(initial, initial?.id ?? ''))
  const [tab, setTabState] = useState<TabId>('sesi')
  const [live, setLive] = useState(false)
  const busy = useRef(false)

  const terminal = data.task ? TERMINAL.has(data.task.status) : false
  const st = data.task ? scanStatus(data.task.status, t) : null

  const refresh = useCallback(async () => {
    if (busy.current) return
    busy.current = true
    try {
      const r = await fetch(`/api/keamanan/${data.id}`, { cache: 'no-store' })
      if (r.ok) {
        const j = (await r.json()) as Partial<ScanDetailData>
        if (Array.isArray(j?.findings)) setData(normalize(j, data.id))
      }
    } catch {
      /* keep last good data */
    } finally {
      busy.current = false
    }
  }, [data.id])

  useEffect(() => {
    if (terminal) return
    setLive(true)
    const timer = setInterval(refresh, 6000)
    return () => {
      clearInterval(timer)
      setLive(false)
    }
  }, [terminal, refresh])

  // Deep link: #temuan, #laporan, … (kept in the URL so a refresh stays on the same tab).
  useEffect(() => {
    const read = () => {
      const h = window.location.hash.slice(1) as TabId
      if (TAB_IDS.includes(h)) setTabState(h)
    }
    read()
    window.addEventListener('hashchange', read)
    return () => window.removeEventListener('hashchange', read)
  }, [])
  const setTab = useCallback((next: TabId) => {
    setTabState(next)
    try {
      window.history.replaceState(window.history.state, '', `#${next}`)
    } catch {
      /* ignore */
    }
  }, [])

  const findings = data.findings.slice().sort((a, b) => SEV_RANK[a.severity] - SEV_RANK[b.severity])
  // one finding's remediation changed (an officer's action): put it in place until the next poll brings the same
  const onRemediation = useCallback((s: ScanRemediation) => {
    setData(d => ({
      ...d,
      remediation: d.remediation.some(r => r.findingId === s.findingId)
        ? d.remediation.map(r => (r.findingId === s.findingId ? s : r))
        : [...d.remediation, s],
    }))
  }, [])
  const remediationOf = (f: ScanFinding) => data.remediation.find(r => r.findingId === findingKey(f))
  const tabs: { id: TabId; count?: number }[] = [
    { id: 'sesi' },
    { id: 'temuan', count: findings.length },
    { id: 'aset', count: data.assets.length },
    { id: 'graf', count: data.graph.nodes.length },
    { id: 'intercept', count: data.intercept.length },
    { id: 'retest' },
    { id: 'laporan' },
  ]
  const fill = FILL.has(tab)

  return (
    <div
      className={cn(
        '-mx-4 -my-8 flex min-w-0 flex-col md:-mx-8',
        fill ? 'h-[calc(100dvh-3.5rem)] min-h-[600px]' : 'min-h-[calc(100dvh-3.5rem)]',
      )}
    >
      <ScanHeader data={data} st={st} live={live && !terminal} />

      <div className="border-b px-4 lg:px-6">
        <div role="tablist" aria-label={t('pemerintah.scan.tabsLabel')} className="no-scrollbar -mb-px flex gap-1 overflow-x-auto">
          {tabs.map(x => (
            <button
              key={x.id}
              id={`tab-${x.id}`}
              type="button"
              role="tab"
              data-tab={x.id}
              aria-selected={tab === x.id}
              aria-controls={`panel-${x.id}`}
              onClick={() => setTab(x.id)}
              className={cn(
                'relative flex h-11 shrink-0 items-center gap-2 rounded-t-md px-3 text-[14px] font-medium whitespace-nowrap transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset',
                tab === x.id
                  ? 'text-foreground after:absolute after:inset-x-2 after:bottom-0 after:h-0.5 after:rounded-full after:bg-primary dark:after:bg-info-foreground'
                  : 'text-muted-foreground hover:text-foreground',
              )}
            >
              {t(`pemerintah.scan.tab.${x.id}`)}
              {x.count !== undefined && (
                <span
                  className={cn(
                    'min-w-5 rounded-full px-1.5 py-px text-center text-[11px] tabular-nums',
                    tab === x.id ? 'bg-foreground text-background' : 'bg-muted text-muted-foreground',
                  )}
                >
                  {x.count}
                </span>
              )}
            </button>
          ))}
        </div>
      </div>

      <div
        id={`panel-${tab}`}
        role="tabpanel"
        aria-labelledby={`tab-${tab}`}
        className={cn('min-w-0 flex-1 px-4 py-4 lg:px-6 lg:py-5', fill && 'flex min-h-0 flex-col')}
      >
        {tab === 'sesi' && (
          // Container query: the side panel appears once the content area (not the viewport) is wide enough.
          <div className="@container flex min-h-0 flex-1 flex-col">
            <div className="flex min-h-0 flex-1 flex-col gap-3 @4xl:flex-row @4xl:gap-5">
              <div className="@4xl:hidden">
                <SummaryBar data={data} onOpen={setTab} />
              </div>
              <div className="flex min-h-[360px] min-w-0 flex-1 flex-col">
                <SesiChat
                  id={data.id}
                  activity={data.activity}
                  error={data.errors.activity}
                  terminal={terminal}
                  live={live}
                  statusLabel={st?.label ?? t('pemerintah.scan.status.unknown')}
                  onSent={() => void refresh()}
                />
              </div>
              <aside aria-label={t('pemerintah.scan.summary.title')} className="hidden min-h-0 w-80 shrink-0 flex-col @4xl:flex">
                <Panel className="min-h-0 overflow-y-auto overscroll-contain p-5">
                  <SummaryPanel data={data} onOpen={setTab} />
                </Panel>
              </aside>
            </div>
          </div>
        )}
        {tab === 'temuan' && (
          <Temuan
            id={data.id}
            findings={findings}
            error={data.errors.findings}
            terminal={terminal}
            remediationOf={remediationOf}
            remediationError={data.errors.remediation}
            onRemediation={onRemediation}
          />
        )}
        {tab === 'aset' && <Aset assets={data.assets} error={data.errors.assets} />}
        {tab === 'graf' &&
          (data.errors.graph ? (
            <ErrorNote>{data.errors.graph}</ErrorNote>
          ) : data.graph.nodes.length === 0 ? (
            <EmptyState icon={<NetworkIcon />} title={t('pemerintah.scan.graph.emptyTitle')}>
              {t('pemerintah.scan.graph.emptyBody')}
            </EmptyState>
          ) : (
            <AttackMap nodes={data.graph.nodes} edges={data.graph.edges} />
          ))}
        {tab === 'intercept' && <Intercept rows={data.intercept} error={data.errors.intercept} />}
        {tab === 'retest' && <RetestTab id={data.id} findings={findings} remediationOf={remediationOf} onRemediation={onRemediation} />}
        {tab === 'laporan' && <Laporan id={data.id} report={data.report} error={data.errors.report} />}
      </div>
    </div>
  )
}

// ---------------------------------------------------------------- Header

function ScanHeader({ data, st, live }: { data: ScanDetailData; st: ReturnType<typeof scanStatus> | null; live: boolean }) {
  const { t } = useI18n()
  const task = data.task
  const [more, setMore] = useState(false)
  const title = task?.name || t('pemerintah.scan.untitled', { id: data.id })
  const goal = task?.goal?.trim() ?? ''
  const long = goal.length > 180
  return (
    <header className="flex min-w-0 flex-col gap-2 px-4 pt-4 pb-3 lg:px-6 lg:pt-5">
      <div className="flex min-w-0 items-center gap-2.5">
        <Link
          href="/pemerintah/keamanan"
          aria-label={t('pemerintah.scan.header.back')}
          className="-ml-1.5 grid size-9 shrink-0 place-items-center rounded-lg text-muted-foreground transition-colors outline-none hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
        >
          <ArrowLeftIcon className="size-4" />
        </Link>
        <h1 className="min-w-0 truncate text-lg font-semibold tracking-tight sm:text-xl" title={title}>
          {title}
        </h1>
        {st && (
          <Badge tone={st.tone} className="shrink-0">
            <span className={cn('size-1.5 rounded-full', st.dot)} aria-hidden />
            {st.label}
          </Badge>
        )}
        <code className="hidden shrink-0 rounded-md border px-1.5 py-0.5 font-mono text-[11px] text-muted-foreground sm:inline">
          {t('pemerintah.scan.header.task', { id: data.id })}
        </code>
        {live && (
          <span
            className="ml-auto hidden shrink-0 items-center gap-1.5 text-[12px] text-muted-foreground md:flex"
            title={t('pemerintah.scan.header.autoRefreshTitle')}
          >
            <span className="size-2 animate-pulse rounded-full bg-ok-foreground" aria-hidden />
            {t('pemerintah.scan.header.autoRefresh')}
          </span>
        )}
      </div>
      {goal && (
        <div className="max-w-[110ch] pl-0 sm:pl-[34px]">
          <p className={cn('text-[13px] leading-relaxed break-words text-muted-foreground', !more && 'line-clamp-2')}>
            <span className="font-medium text-foreground/80">{t('pemerintah.scan.header.goal')} </span>
            {goal}
          </p>
          {long && (
            <button
              type="button"
              aria-expanded={more}
              onClick={() => setMore(m => !m)}
              className="mt-0.5 rounded text-[12px] font-medium text-primary outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring dark:text-info-foreground"
            >
              {more ? t('pemerintah.scan.header.less') : t('pemerintah.scan.header.more')}
            </button>
          )}
        </div>
      )}
    </header>
  )
}

// ---------------------------------------------------------------- Temuan

const FINDING_STATUS = ['pending', 'confirmed', 'verified', 'dismissed', 'fixed', 'open'] as const
const findingStatus = (t: T, s: string) => known(FINDING_STATUS, s, k => t(`pemerintah.scan.findings.status.${k}`))

/** Engine evidence is often a JSON string {by, poc}; show the PoC and who found it. */
function parseEvidence(ev: unknown): { text: string; by?: string } {
  if (!ev) return { text: '' }
  let v: unknown = ev
  if (typeof ev === 'string') {
    try {
      v = JSON.parse(ev)
    } catch {
      return { text: ev }
    }
  }
  if (v && typeof v === 'object' && !Array.isArray(v)) {
    const o = v as { poc?: unknown; by?: unknown }
    if (typeof o.poc === 'string') {
      const by = typeof o.by === 'string' ? o.by.replace(/^work#/, 'Worker ') : undefined
      return { text: o.poc, by }
    }
  }
  return { text: typeof v === 'string' ? v : JSON.stringify(v, null, 2) }
}

function Temuan({
  id,
  findings,
  error,
  terminal,
  remediationOf,
  remediationError,
  onRemediation,
}: {
  id: string
  findings: ScanFinding[]
  error?: string
  terminal: boolean
  remediationOf: (f: ScanFinding) => ScanRemediation | undefined
  remediationError?: string
  onRemediation: (s: ScanRemediation) => void
}) {
  const { t } = useI18n()
  const fmt = useScanFormat()
  const [open, setOpen] = useState<string | null>(null)
  const [detail, setDetail] = useState<Record<string, { loading: boolean; data?: ScanFindingDetail; error?: string }>>({})

  const toggle = async (f: ScanFinding) => {
    if (open === f.id) {
      setOpen(null)
      return
    }
    setOpen(f.id)
    // The detail endpoint keys on the standalone finding_id, not the exploration node id.
    const fid = f.finding_id ?? f.id
    if (!detail[f.id]) {
      setDetail(d => ({ ...d, [f.id]: { loading: true } }))
      try {
        const r = await fetch(`/api/keamanan/${id}/temuan/${encodeURIComponent(fid)}`, { cache: 'no-store' })
        const j = (await r.json()) as ScanFindingDetail & { error?: string }
        setDetail(d => ({ ...d, [f.id]: { loading: false, data: r.ok ? j : undefined, error: r.ok ? undefined : j.error } }))
      } catch {
        setDetail(d => ({ ...d, [f.id]: { loading: false, error: t('pemerintah.scan.findings.loadFailed') } }))
      }
    }
  }

  if (error) return <ErrorNote>{error}</ErrorNote>
  if (findings.length === 0)
    return (
      <EmptyState icon={<SearchCheckIcon />} title={t('pemerintah.scan.findings.emptyTitle')}>
        {terminal ? t('pemerintah.scan.findings.emptyDone') : t('pemerintah.scan.findings.emptyRunning')}
      </EmptyState>
    )
  const c = severityCounts(findings)
  return (
    <div className="mx-auto max-w-5xl space-y-4">
      <div className="flex flex-wrap items-center gap-2 text-[13px] text-muted-foreground">
        <span className="font-medium text-foreground">{t('pemerintah.scan.findings.confirmed', { count: findings.length })}</span>
        {(['critical', 'high', 'medium', 'low'] as const)
          .filter(k => c[k] > 0)
          .map(k => (
            <Badge key={k} tone={SEVERITY[k].tone}>
              {sevCount(t, k, c[k])}
            </Badge>
          ))}
        <span className="basis-full text-[12px] sm:ml-auto sm:basis-auto">{t('pemerintah.scan.findings.sortHint')}</span>
      </div>
      <div className="flex flex-wrap items-center gap-2 text-[13px]" data-export="remediation-plan">
        <span className="font-medium">{t('pemerintah.remediation.export.label')}</span>
        {(['csv', 'pdf'] as const).map(format => (
          <Button key={format} asChild size="sm" variant="outline">
            <a href={`/pemerintah/keamanan/${encodeURIComponent(id)}/ekspor?format=${format}`} data-export-format={format}>
              <DownloadIcon />
              {t(`pemerintah.remediation.export.${format}`)}
            </a>
          </Button>
        ))}
      </div>
      {remediationError && <ErrorNote>{remediationError}</ErrorNote>}
      <ul className="space-y-3">
        {findings.map(f => {
          const sev = SEVERITY[f.severity]
          const d = detail[f.id]
          const isOpen = open === f.id
          const ev = parseEvidence(d?.data?.evidence ?? f.evidence)
          return (
            <li
              key={f.id}
              className={cn(
                'relative overflow-hidden rounded-xl bg-card ring-1 ring-foreground/10 before:absolute before:inset-y-0 before:left-0 before:w-1',
                SEV_ACCENT[f.severity],
              )}
            >
              <button
                type="button"
                data-finding-toggle
                aria-expanded={isOpen}
                onClick={() => toggle(f)}
                className="flex w-full items-start gap-4 px-5 py-4 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset sm:py-5"
              >
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <Badge tone={sev.tone}>{sevLabel(t, f.severity)}</Badge>
                    <h3 className="min-w-0 text-[15px] font-semibold break-words">{f.name || f.vulnclass}</h3>
                  </div>
                  {f.summary && <p className="mt-2 max-w-[80ch] text-[13px] leading-relaxed text-muted-foreground">{f.summary}</p>}
                  <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1.5 text-[12px] text-muted-foreground">
                    {remediationOf(f) && <RemediationStatusPill status={(remediationOf(f) as ScanRemediation).status} />}
                    <span className="rounded-md bg-muted px-1.5 py-0.5 font-mono text-foreground/80">{f.vulnclass}</span>
                    <span>{findingStatus(t, f.status)}</span>
                    {f.ts && <span>{t('pemerintah.scan.findings.foundAt', { time: fmt.dateTime(f.ts) })}</span>}
                    <span>{t('pemerintah.scan.findings.id', { id: String(f.finding_id ?? f.id) })}</span>
                  </div>
                </div>
                <ChevronDownIcon
                  className={cn('mt-1 size-4 shrink-0 text-muted-foreground transition-transform', isOpen && 'rotate-180')}
                  aria-hidden
                />
              </button>
              {isOpen && (
                <div className="space-y-5 border-t px-5 py-5">
                  {!remediationError && <RemediationSection scanId={id} finding={f} state={remediationOf(f)} onState={onRemediation} />}
                  {ev.text.trim() ? (
                    <div className="space-y-2">
                      <div className="flex flex-wrap items-baseline justify-between gap-2">
                        <SectionLabel>{t('pemerintah.scan.findings.evidence')}</SectionLabel>
                        {ev.by && (
                          <span className="text-[12px] text-muted-foreground">
                            {t('pemerintah.scan.findings.confirmedBy', { agent: ev.by })}
                          </span>
                        )}
                      </div>
                      <CodeBlock maxHeight="max-h-96">{ev.text}</CodeBlock>
                    </div>
                  ) : null}
                  <div className="space-y-2">
                    <SectionLabel>{t('pemerintah.scan.findings.reportFix')}</SectionLabel>
                    {d?.loading && <p className="text-[13px] text-muted-foreground">{t('pemerintah.scan.findings.loadingReport')}</p>}
                    {d?.error && <ErrorNote>{d.error}</ErrorNote>}
                    {d &&
                      !d.loading &&
                      !d.error &&
                      (d.data?.report?.trim() ? (
                        <div className="max-w-[75ch]">
                          <Markdown text={d.data.report} compact />
                        </div>
                      ) : (
                        <p className="text-[13px] text-muted-foreground">{t('pemerintah.scan.findings.noReport')}</p>
                      ))}
                  </div>
                </div>
              )}
            </li>
          )
        })}
      </ul>
    </div>
  )
}

// ---------------------------------------------------------------- Aset

// The engine sends a few more fields than the shared type lists.
type AssetRow = ScanAsset & { url?: string; method?: string; last_seen?: string; task_source_summary?: string }
const ASSET_TYPE = ['endpoint', 'ip', 'root_domain', 'domain', 'subdomain', 'port', 'app', 'dns'] as const

function Aset({ assets, error }: { assets: ScanAsset[]; error?: string }) {
  const { t } = useI18n()
  if (error) return <ErrorNote>{error}</ErrorNote>
  if (assets.length === 0)
    return (
      <EmptyState icon={<ServerIcon />} title={t('pemerintah.scan.assets.emptyTitle')}>
        {t('pemerintah.scan.assets.emptyBody')}
      </EmptyState>
    )
  const rows = assets as AssetRow[]
  const val = (a: AssetRow) =>
    a.url || a.domain || a.ip || a.app_name || (Array.isArray(a.record_value) ? a.record_value.join(', ') : a.record_value) || '—'
  return (
    <Panel className="mx-auto max-w-5xl overflow-hidden">
      <div className="flex flex-wrap items-baseline justify-between gap-2 border-b px-5 py-4">
        <h2 className="text-[15px] font-semibold">{t('pemerintah.scan.assets.count', { count: assets.length })}</h2>
        <p className="text-[12px] text-muted-foreground">{t('pemerintah.scan.assets.lead')}</p>
      </div>
      <Table className="table-fixed">
        <TableHeader>
          <TableRow className="hover:bg-transparent">
            <TableHead className="w-28 pl-5 sm:w-36">{t('pemerintah.scan.assets.col.type')}</TableHead>
            <TableHead>{t('pemerintah.scan.assets.col.value')}</TableHead>
            <TableHead className="hidden w-20 sm:table-cell">{t('pemerintah.scan.assets.col.port')}</TableHead>
            <TableHead className="hidden w-64 pr-5 lg:table-cell">{t('pemerintah.scan.assets.col.source')}</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map(a => (
            <TableRow key={a.id}>
              <TableCell className="py-3 pl-5 align-top">
                <Badge tone="outline">{known(ASSET_TYPE, a.type, k => t(`pemerintah.scan.assets.type.${k}`))}</Badge>
              </TableCell>
              <TableCell className="py-3 align-top whitespace-normal">
                <div className="flex flex-wrap items-center gap-1.5">
                  {a.method && <span className="rounded bg-muted px-1.5 py-0.5 font-mono text-[11px] font-medium">{a.method}</span>}
                  <span className="min-w-0 font-mono text-[12px] break-all">{val(a)}</span>
                </div>
                {a.port != null && (
                  <div className="mt-1 text-[12px] text-muted-foreground sm:hidden">
                    {t('pemerintah.scan.assets.port', { port: String(a.port) })}
                  </div>
                )}
              </TableCell>
              <TableCell className="hidden py-3 align-top text-[13px] text-muted-foreground tabular-nums sm:table-cell">
                {a.port ?? '—'}
              </TableCell>
              <TableCell className="hidden py-3 pr-5 align-top text-[12px] whitespace-normal text-muted-foreground lg:table-cell">
                {a.task_source_summary || '—'}
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </Panel>
  )
}

// ---------------------------------------------------------------- Intercept (guard)

const DECISION = { allowed: 'ok', denied: 'bad', timeout: 'warn', pending: 'warn' } as const satisfies Record<string, Tone>
const DECISIONS = Object.keys(DECISION) as (keyof typeof DECISION)[]

function Intercept({ rows, error }: { rows: ScanInterceptRow[]; error?: string }) {
  const { t } = useI18n()
  const fmt = useScanFormat()
  if (error) return <ErrorNote>{error}</ErrorNote>
  if (rows.length === 0)
    return (
      <EmptyState icon={<ShieldCheckIcon />} title={t('pemerintah.scan.guard.emptyTitle')}>
        {t('pemerintah.scan.guard.emptyBody')}
      </EmptyState>
    )
  return (
    <Panel className="mx-auto max-w-5xl overflow-hidden">
      <div className="border-b px-5 py-4">
        <h2 className="text-[15px] font-semibold">{t('pemerintah.scan.guard.title')}</h2>
        <p className="mt-1 text-[13px] text-muted-foreground">{t('pemerintah.scan.guard.lead')}</p>
      </div>
      <ul className="divide-y">
        {rows.map(r => {
          const d = {
            label: known(DECISIONS, r.status, k => t(`pemerintah.scan.guard.decision.${k}`)),
            tone: (DECISION as Record<string, Tone>)[r.status] ?? 'outline',
          }
          return (
            <li key={r.id} className="flex flex-col gap-2 px-5 py-3.5 sm:flex-row sm:items-start sm:gap-4">
              <Badge tone={d.tone} className="w-fit sm:mt-0.5 sm:w-24">
                {d.label}
              </Badge>
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
                  <span className="font-mono text-[13px] font-medium break-all">{r.tool_name}</span>
                  <span className="text-[12px] text-muted-foreground">
                    {r.agent_name}
                    {r.decision_source && ` · ${r.decision_source}`}
                  </span>
                </div>
                {r.reason && <p className="mt-1 text-[13px] leading-relaxed break-words text-muted-foreground">{r.reason}</p>}
              </div>
              {r.ts && <time className="shrink-0 text-[12px] text-muted-foreground tabular-nums">{fmt.dateTime(r.ts)}</time>}
            </li>
          )
        })}
      </ul>
    </Panel>
  )
}

// ---------------------------------------------------------------- Uji ulang (retest)

const VERDICT = { fixed: 'ok', reproduced: 'bad', inconclusive: 'warn' } as const satisfies Record<string, Tone>
const RETEST_STATUS = ['pending', 'running', 'completed', 'failed', 'stopped'] as const

function RetestTab({
  id,
  findings,
  remediationOf,
  onRemediation,
}: {
  id: string
  findings: ScanFinding[]
  remediationOf: (f: ScanFinding) => ScanRemediation | undefined
  onRemediation: (s: ScanRemediation) => void
}) {
  const { t } = useI18n()
  if (findings.length === 0)
    return (
      <EmptyState icon={<RotateCcwIcon />} title={t('pemerintah.scan.retest.emptyTitle')}>
        {t('pemerintah.scan.retest.emptyBody')}
      </EmptyState>
    )
  return (
    <div className="mx-auto max-w-5xl space-y-4">
      <div className="rounded-xl bg-info/60 px-5 py-4 text-[13px] leading-relaxed ring-1 ring-info-foreground/15">
        <p className="font-medium text-foreground">{t('pemerintah.scan.retest.introTitle')}</p>
        <p className="mt-1 text-muted-foreground">
          {rich(t('pemerintah.scan.retest.introBody'), {
            ok: c => <span className="font-medium text-ok-foreground">{c}</span>,
            bad: c => <span className="font-medium text-bad-foreground">{c}</span>,
            warn: c => <span className="font-medium text-warn-foreground">{c}</span>,
          })}
        </p>
      </div>
      <ul className="space-y-3">
        {findings.map(f => (
          <RetestItem key={f.id} id={id} finding={f} remediation={remediationOf(f)} onRemediation={onRemediation} />
        ))}
      </ul>
    </div>
  )
}

function RetestItem({
  id,
  finding,
  remediation,
  onRemediation,
}: {
  id: string
  finding: ScanFinding
  remediation: ScanRemediation | undefined
  onRemediation: (s: ScanRemediation) => void
}) {
  const { t } = useI18n()
  const fmt = useScanFormat()
  const fid = String(finding.finding_id ?? finding.id)
  const [list, setList] = useState<ScanRetest[] | null>(null)
  const [notes, setNotes] = useState('')
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)

  const load = useCallback(async () => {
    try {
      const r = await fetch(`/api/keamanan/${id}/temuan/${encodeURIComponent(fid)}/retest`, { cache: 'no-store' })
      if (r.ok) setList((await r.json()) as ScanRetest[])
      else setList([])
      // reading the retests applies new verdicts to the remediation status: show the result
      const s = await fetch(`/api/keamanan/${id}/temuan/${encodeURIComponent(fid)}/remediation`, { cache: 'no-store' })
      if (s.ok) onRemediation((await s.json()) as ScanRemediation)
    } catch {
      setList(l => l ?? [])
    }
  }, [id, fid, onRemediation])

  useEffect(() => {
    void load()
  }, [load])

  const start = async () => {
    setBusy(true)
    setMsg(null)
    try {
      const r = await fetch(`/api/keamanan/${id}/temuan/${encodeURIComponent(fid)}/retest`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ notes }),
      })
      const j = (await r.json()) as { error?: string }
      if (r.ok) {
        setNotes('')
        setMsg({ ok: true, text: t('pemerintah.scan.retest.started') })
        void load()
      } else {
        setMsg({ ok: false, text: j.error || t('pemerintah.scan.retest.startFailed') })
      }
    } catch {
      setMsg({ ok: false, text: t('pemerintah.scan.retest.startFailed') })
    } finally {
      setBusy(false)
    }
  }

  const sev = SEVERITY[finding.severity]
  const inputId = `retest-${fid}`
  return (
    <li
      className={cn(
        'relative overflow-hidden rounded-xl bg-card ring-1 ring-foreground/10 before:absolute before:inset-y-0 before:left-0 before:w-1',
        SEV_ACCENT[finding.severity],
      )}
    >
      <div className="grid gap-5 px-5 py-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,22rem)] lg:gap-8">
        <div className="min-w-0 space-y-4">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <Badge tone={sev.tone}>{sevLabel(t, finding.severity)}</Badge>
              <h3 className="min-w-0 text-[15px] font-semibold break-words">{finding.name || finding.vulnclass}</h3>
            </div>
            <p className="mt-1.5 font-mono text-[12px] text-muted-foreground">{finding.vulnclass}</p>
            {remediation && (
              <p
                className="mt-2 flex flex-wrap items-center gap-2 text-[12px] text-muted-foreground"
                data-retest-remediation={remediation.status}
              >
                {t('pemerintah.remediation.retestLink')}
                <RemediationStatusPill status={remediation.status} />
              </p>
            )}
          </div>
          <div className="space-y-2">
            <SectionLabel>{t('pemerintah.scan.retest.history')}</SectionLabel>
            {list === null ? (
              <p className="text-[13px] text-muted-foreground">{t('pemerintah.scan.retest.loading')}</p>
            ) : list.length === 0 ? (
              <p className="text-[13px] text-muted-foreground">{t('pemerintah.scan.retest.never')}</p>
            ) : (
              <ul className="space-y-2">
                {list.map(rt => {
                  const v = rt.verdict in VERDICT ? (rt.verdict as keyof typeof VERDICT) : null
                  return (
                    <li key={rt.id} className="rounded-lg border bg-background/60 px-3 py-2.5">
                      <div className="flex flex-wrap items-center gap-2 text-[12px]">
                        {v ? (
                          <Badge tone={VERDICT[v]}>{t(`pemerintah.scan.retest.verdict.${v}`)}</Badge>
                        ) : (
                          <Badge tone="outline">{known(RETEST_STATUS, rt.status, k => t(`pemerintah.scan.retest.status.${k}`))}</Badge>
                        )}
                        <span className="text-muted-foreground">{fmt.dateTime(rt.created_at)}</span>
                      </div>
                      {rt.notes && <p className="mt-1.5 text-[13px] break-words">{rt.notes}</p>}
                      {rt.summary && <p className="mt-1 text-[12px] leading-relaxed break-words text-muted-foreground">{rt.summary}</p>}
                      {rt.error && <p className="mt-1 text-[12px] break-words text-bad-foreground">{rt.error}</p>}
                    </li>
                  )
                })}
              </ul>
            )}
          </div>
        </div>
        <div className="space-y-2.5">
          <label htmlFor={inputId} className="block text-[13px] font-medium">
            {t('pemerintah.scan.retest.notesLabel')}{' '}
            <span className="font-normal text-muted-foreground">({t('common.word.optional')})</span>
          </label>
          <textarea
            id={inputId}
            value={notes}
            onChange={e => setNotes(e.target.value)}
            placeholder={t('pemerintah.scan.retest.notesPlaceholder')}
            rows={3}
            className="w-full resize-y rounded-lg border bg-background px-3 py-2 text-[13px] leading-relaxed outline-none placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/30"
          />
          <div className="flex flex-wrap items-center gap-3">
            <Button onClick={start} disabled={busy}>
              <RotateCcwIcon className={cn(busy && 'animate-spin')} />
              {busy ? t('pemerintah.scan.retest.starting') : t('pemerintah.scan.retest.start')}
            </Button>
          </div>
          {msg && (
            <p role="status" className={cn('text-[12px] leading-relaxed', msg.ok ? 'text-ok-foreground' : 'text-bad-foreground')}>
              {msg.text}
            </p>
          )}
        </div>
      </div>
    </li>
  )
}

// ---------------------------------------------------------------- Laporan

function Laporan({ id, report, error }: { id: string; report: string; error?: string }) {
  const { t } = useI18n()
  if (error) return <ErrorNote>{error}</ErrorNote>
  if (!report.trim())
    return (
      <EmptyState icon={<FileTextIcon />} title={t('pemerintah.scan.report.emptyTitle')}>
        {t('pemerintah.scan.report.emptyBody')}
      </EmptyState>
    )
  const download = () => {
    const url = URL.createObjectURL(new Blob([report], { type: 'text/markdown;charset=utf-8' }))
    const a = document.createElement('a')
    a.href = url
    a.download = t('pemerintah.scan.report.fileName', { id })
    a.click()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
  }
  return (
    <Panel className="mx-auto max-w-5xl overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b px-5 py-3.5">
        <div className="flex items-center gap-2 text-[13px] text-muted-foreground">
          <FileTextIcon className="size-4" aria-hidden />
          {t('pemerintah.scan.report.label')}
        </div>
        <div className="flex items-center gap-2">
          <CopyButton value={report} />
          <Button size="sm" variant="outline" onClick={download}>
            <DownloadIcon />
            {t('pemerintah.scan.report.download')}
          </Button>
        </div>
      </div>
      <article className="mx-auto max-w-[75ch] px-5 py-6 sm:px-8 sm:py-8">
        <Markdown text={report} />
      </article>
    </Panel>
  )
}
