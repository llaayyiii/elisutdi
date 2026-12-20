'use client'
// Remediation of one finding, inside its card on the Findings tab: where it stands (pill + stepper), who fixes it and
// by when, the fix steps (AI draft or standard template), notes, history, and the status moves people may make. Only a
// retest verdict from the engine marks a finding fixed or still vulnerable; the scanner refuses anything else.
import { ExternalLinkIcon, RotateCcwIcon, SparklesIcon } from 'lucide-react'
import { useEffect, useState } from 'react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { useI18n } from '@/lib/i18n/client'
import type { RemediationHistoryEntry, RemediationStatus, ScanFinding, ScanRemediation } from '@/lib/services'
import { cn } from '@/lib/utils'
import { CodeBlock, ErrorNote, SectionLabel, type Tone } from './ui'

export const REMEDIATION_TONE: Record<RemediationStatus, Tone> = {
  open: 'outline',
  in_progress: 'info',
  ready_for_retest: 'warn',
  verified_fixed: 'ok',
  still_vulnerable: 'bad',
}

const STEP_OF: Record<RemediationStatus, number> = { open: 0, in_progress: 1, ready_for_retest: 2, verified_fixed: 3, still_vulnerable: 3 }
const VERDICTS = ['fixed', 'reproduced', 'inconclusive'] as const

/** The status moves offered for each status (the scanner allows the same ones). */
const MOVES: Record<
  RemediationStatus,
  { to: RemediationStatus; label: 'start' | 'ready' | 'backToOpen' | 'backToFixing' | 'fixAgain' | 'reopen'; primary?: boolean }[]
> = {
  open: [{ to: 'in_progress', label: 'start', primary: true }],
  in_progress: [
    { to: 'ready_for_retest', label: 'ready', primary: true },
    { to: 'open', label: 'backToOpen' },
  ],
  ready_for_retest: [{ to: 'in_progress', label: 'backToFixing' }],
  still_vulnerable: [
    { to: 'in_progress', label: 'fixAgain', primary: true },
    { to: 'ready_for_retest', label: 'ready' },
  ],
  verified_fixed: [{ to: 'in_progress', label: 'reopen' }],
}

export const findingKey = (f: Pick<ScanFinding, 'id' | 'finding_id'>) => String(f.finding_id ?? f.id)

/** Counts for the summary panel: verified fixed, overdue, awaiting retest. */
export function remediationCounts(list: ScanRemediation[]) {
  return {
    fixed: list.filter(r => r.status === 'verified_fixed').length,
    overdue: list.filter(r => r.overdue).length,
    awaiting: list.filter(r => r.status === 'ready_for_retest').length,
  }
}

async function send<T>(
  url: string,
  method: 'GET' | 'POST' | 'PATCH',
  body?: unknown,
): Promise<{ ok: true; data: T } | { ok: false; error?: string }> {
  try {
    const r = await fetch(url, {
      method,
      cache: 'no-store',
      ...(body === undefined ? {} : { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }),
    })
    const j = (await r.json().catch(() => ({}))) as T & { error?: string }
    return r.ok ? { ok: true, data: j } : { ok: false, error: j.error }
  } catch {
    return { ok: false }
  }
}

export function RemediationStatusPill({ status }: { status: RemediationStatus }) {
  const { t } = useI18n()
  return (
    <Badge tone={REMEDIATION_TONE[status]} data-remediation-status={status}>
      {t(`pemerintah.remediation.status.${status}`)}
    </Badge>
  )
}

function Stepper({ status }: { status: RemediationStatus }) {
  const { t } = useI18n()
  const at = STEP_OF[status]
  const steps = [
    t('pemerintah.remediation.step.open'),
    t('pemerintah.remediation.step.in_progress'),
    t('pemerintah.remediation.step.ready_for_retest'),
    at === 3 ? t(`pemerintah.remediation.status.${status}`) : t('pemerintah.remediation.step.result'),
  ]
  const last = status === 'still_vulnerable' ? 'bg-bad-foreground' : 'bg-ok-foreground'
  return (
    <ol aria-label={t('pemerintah.remediation.stepper')} className="grid grid-cols-4 gap-1.5">
      {steps.map((label, i) => (
        <li key={label} aria-current={i === at ? 'step' : undefined} className="min-w-0 space-y-1">
          <span
            className={cn(
              'block h-1 rounded-full',
              i < at
                ? 'bg-primary/60 dark:bg-info-foreground/60'
                : i === at
                  ? at === 3
                    ? last
                    : 'bg-primary dark:bg-info-foreground'
                  : 'bg-muted',
            )}
          />
          <span className={cn('block truncate text-[11px]', i === at ? 'font-medium text-foreground' : 'text-muted-foreground')}>
            {label}
          </span>
        </li>
      ))}
    </ol>
  )
}

export function RemediationSection({
  scanId,
  finding,
  state,
  onState,
}: {
  scanId: string
  finding: ScanFinding
  state: ScanRemediation | undefined
  onState: (s: ScanRemediation) => void
}) {
  const { t, f } = useI18n()
  const fid = findingKey(finding)
  const base = `/api/keamanan/${encodeURIComponent(scanId)}/temuan/${encodeURIComponent(fid)}`
  const [busy, setBusy] = useState<string | null>(null)
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)
  const [offer, setOffer] = useState(false)
  const [confirm, setConfirm] = useState(false)
  const [owner, setOwner] = useState(state?.owner ?? '')
  const [deadline, setDeadline] = useState(state?.deadline ?? '')
  const [notes, setNotes] = useState(state?.notes ?? '')

  // keep the form in step when the saved values change (another officer, a poll)
  useEffect(() => {
    setOwner(state?.owner ?? '')
    setDeadline(state?.deadline ?? '')
    setNotes(state?.notes ?? '')
  }, [state?.owner, state?.deadline, state?.notes])

  if (!state) return <ErrorNote>{t('pemerintah.remediation.unavailable')}</ErrorNote>

  const patch = async (change: Record<string, unknown>, key: string) => {
    setBusy(key)
    setMsg(null)
    const r = await send<ScanRemediation>(`${base}/remediation`, 'PATCH', change)
    setBusy(null)
    if (r.ok) onState(r.data)
    else setMsg({ ok: false, text: r.error || t('pemerintah.remediation.failed') })
    return r.ok
  }

  const move = async (to: RemediationStatus) => {
    const ok = await patch({ status: to }, `move-${to}`)
    setOffer(ok && to === 'ready_for_retest')
  }

  const retest = async () => {
    setBusy('retest')
    setMsg(null)
    const r = await send(`${base}/retest`, 'POST', { notes: state.notes.slice(0, 500) })
    if (r.ok) {
      const s = await send<ScanRemediation>(`${base}/remediation`, 'GET')
      if (s.ok) onState(s.data)
      setOffer(false)
      setMsg({ ok: true, text: t('pemerintah.remediation.action.retestStarted') })
    } else setMsg({ ok: false, text: r.error || t('pemerintah.remediation.action.retestFailed') })
    setBusy(null)
  }

  const generate = async (regenerate: boolean) => {
    setBusy('draft')
    setConfirm(false)
    setMsg(null)
    const r = await send<{ state: ScanRemediation }>(`${base}/remediation/draft`, 'POST', { regenerate })
    setBusy(null)
    if (r.ok) onState(r.data.state)
    else setMsg({ ok: false, text: r.error || t('pemerintah.remediation.steps.failed') })
  }

  const save = () => {
    const change: Record<string, unknown> = {}
    if (owner.trim() !== state.owner) change.owner = owner
    if (deadline && deadline !== state.deadline) change.deadline = deadline
    if (notes.trim() !== state.notes) change.notes = notes
    if (!Object.keys(change).length) return
    void patch(change, 'save').then(ok => ok && setMsg({ ok: true, text: t('pemerintah.remediation.saved') }))
  }

  const draft = state.draft
  const verdict =
    state.lastRetest && (VERDICTS as readonly string[]).includes(state.lastRetest.verdict)
      ? (state.lastRetest.verdict as (typeof VERDICTS)[number])
      : null
  const days = Math.round((Date.parse(`${state.deadline}T00:00:00Z`) - Date.parse(state.firstSeen.slice(0, 10))) / 86_400_000)

  return (
    <section
      data-remediation={fid}
      data-remediation-state={state.status}
      data-overdue={state.overdue ? '1' : '0'}
      aria-label={t('pemerintah.remediation.title')}
      className="space-y-5 rounded-lg border bg-background/60 p-4"
    >
      <div className="space-y-3">
        <div className="flex flex-wrap items-center gap-2">
          <SectionLabel>{t('pemerintah.remediation.title')}</SectionLabel>
          <RemediationStatusPill status={state.status} />
          {state.overdue && (
            <Badge tone="bad" data-overdue-badge>
              {t('pemerintah.remediation.deadline.overdue')}
            </Badge>
          )}
        </div>
        <Stepper status={state.status} />
        {verdict && state.lastRetest && (
          <p className="text-[12px] text-muted-foreground">
            {t('pemerintah.remediation.lastRetest', {
              date: f.dateTime(state.lastRetest.at),
              verdict: t(`pemerintah.scan.retest.verdict.${verdict}`),
            })}
          </p>
        )}
        {state.status === 'ready_for_retest' && verdict === 'inconclusive' && (
          <p className="text-[12px] text-warn-foreground">{t('pemerintah.remediation.inconclusive')}</p>
        )}
        <div className="flex flex-wrap items-center gap-2">
          {MOVES[state.status].map(m => (
            <Button
              key={m.to}
              size="sm"
              variant={m.primary ? 'default' : 'outline'}
              data-action={m.label}
              disabled={busy !== null}
              onClick={() => void move(m.to)}
            >
              {t(`pemerintah.remediation.action.${m.label}`)}
            </Button>
          ))}
          {(state.status === 'ready_for_retest' || state.status === 'still_vulnerable') && !offer && (
            <Button size="sm" variant="outline" data-action="retest" disabled={busy !== null} onClick={() => void retest()}>
              <RotateCcwIcon className={cn(busy === 'retest' && 'animate-spin')} />
              {t('pemerintah.remediation.action.retestNow')}
            </Button>
          )}
        </div>
        {state.status !== 'verified_fixed' && <p className="text-[12px] text-muted-foreground">{t('pemerintah.remediation.onlyRetest')}</p>}
        {offer && (
          <div
            role="status"
            data-retest-offer
            className="flex flex-wrap items-center gap-2 rounded-lg bg-info/60 px-3 py-2.5 text-[13px] ring-1 ring-info-foreground/15"
          >
            <span className="min-w-0 flex-1">{t('pemerintah.remediation.action.retestOffer')}</span>
            <Button size="sm" data-action="retest-offer" disabled={busy !== null} onClick={() => void retest()}>
              <RotateCcwIcon className={cn(busy === 'retest' && 'animate-spin')} />
              {t('pemerintah.remediation.action.retestNow')}
            </Button>
            <Button size="sm" variant="ghost" onClick={() => setOffer(false)}>
              {t('pemerintah.remediation.action.later')}
            </Button>
          </div>
        )}
        {msg && (
          <p
            role="status"
            data-remediation-msg={msg.ok ? 'ok' : 'error'}
            className={cn('text-[12px]', msg.ok ? 'text-ok-foreground' : 'text-bad-foreground')}
          >
            {msg.text}
          </p>
        )}
      </div>

      <form
        data-form={`remediation-${fid}`}
        onSubmit={e => {
          e.preventDefault()
          save()
        }}
        className="grid gap-3 sm:grid-cols-2"
      >
        <label className="space-y-1 text-[13px]">
          <span className="font-medium">{t('pemerintah.remediation.owner.label')}</span>
          <input
            name="owner"
            value={owner}
            maxLength={120}
            onChange={e => setOwner(e.target.value)}
            placeholder={t('pemerintah.remediation.owner.placeholder')}
            className="h-9 w-full rounded-lg border bg-background px-3 text-[13px] outline-none placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/30"
          />
        </label>
        <label className="space-y-1 text-[13px]">
          <span className="font-medium">{t('pemerintah.remediation.deadline.label')}</span>
          <input
            name="deadline"
            type="date"
            value={deadline}
            onChange={e => setDeadline(e.target.value)}
            aria-invalid={state.overdue || undefined}
            className={cn(
              'h-9 w-full rounded-lg border bg-background px-3 text-[13px] outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/30',
              state.overdue && 'border-bad-foreground text-bad-foreground',
            )}
          />
          <span className="block text-[12px] text-muted-foreground">
            {state.deadlineSetBy === 'severity'
              ? t('pemerintah.remediation.deadline.fromSeverity', { count: days })
              : t('pemerintah.remediation.deadline.byOfficer')}
            {state.deadlineSetBy === 'officer' && (
              <>
                {' · '}
                <button
                  type="button"
                  disabled={busy !== null}
                  onClick={() => void patch({ deadline: null }, 'deadline')}
                  className="rounded font-medium text-primary outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring dark:text-info-foreground"
                >
                  {t('pemerintah.remediation.deadline.reset')}
                </button>
              </>
            )}
          </span>
        </label>
        <label className="space-y-1 text-[13px] sm:col-span-2">
          <span className="font-medium">{t('pemerintah.remediation.notes.label')}</span>
          <textarea
            name="notes"
            value={notes}
            rows={2}
            maxLength={4000}
            onChange={e => setNotes(e.target.value)}
            placeholder={t('pemerintah.remediation.notes.placeholder')}
            className="w-full resize-y rounded-lg border bg-background px-3 py-2 text-[13px] leading-relaxed outline-none placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/30"
          />
        </label>
        <div className="sm:col-span-2">
          <Button type="submit" size="sm" variant="outline" disabled={busy !== null}>
            {busy === 'save' ? t('pemerintah.remediation.saving') : t('pemerintah.remediation.save')}
          </Button>
        </div>
      </form>

      <div className="space-y-3" data-steps={draft ? draft.source : 'none'}>
        <div className="flex flex-wrap items-center gap-2">
          <SectionLabel>{t('pemerintah.remediation.steps.title')}</SectionLabel>
          {draft && (
            <Badge tone={draft.source === 'ai' ? 'warn' : 'outline'} data-draft-label={draft.source}>
              {draft.source === 'ai' && <SparklesIcon aria-hidden />}
              {draft.source === 'ai' ? t('pemerintah.remediation.steps.aiLabel') : t('pemerintah.remediation.steps.templateLabel')}
            </Badge>
          )}
          {draft && !confirm && (
            <Button
              size="sm"
              variant="ghost"
              className="ml-auto"
              data-action="regenerate"
              disabled={busy !== null}
              onClick={() => setConfirm(true)}
            >
              <RotateCcwIcon />
              {t('pemerintah.remediation.steps.regenerate')}
            </Button>
          )}
        </div>
        {confirm && (
          <div
            role="alertdialog"
            aria-label={t('pemerintah.remediation.steps.regenerateConfirm')}
            className="flex flex-wrap items-center gap-2 rounded-lg bg-warn/60 px-3 py-2.5 text-[13px] ring-1 ring-warn-foreground/15"
          >
            <span className="min-w-0 flex-1">{t('pemerintah.remediation.steps.regenerateConfirm')}</span>
            <Button size="sm" data-action="regenerate-confirm" onClick={() => void generate(true)}>
              {t('pemerintah.remediation.steps.regenerateYes')}
            </Button>
            <Button size="sm" variant="ghost" onClick={() => setConfirm(false)}>
              {t('pemerintah.remediation.steps.cancel')}
            </Button>
          </div>
        )}
        {busy === 'draft' && <p className="text-[13px] text-muted-foreground">{t('pemerintah.remediation.steps.generating')}</p>}
        {!draft && busy !== 'draft' && (
          <div className="flex flex-wrap items-center gap-3">
            <p className="min-w-0 flex-1 text-[13px] text-muted-foreground">{t('pemerintah.remediation.steps.none')}</p>
            <Button size="sm" data-action="generate" disabled={busy !== null} onClick={() => void generate(false)}>
              <SparklesIcon />
              {t('pemerintah.remediation.steps.generate')}
            </Button>
          </div>
        )}
        {draft && busy !== 'draft' && (
          <div className="max-w-[80ch] space-y-4 text-[13px] leading-relaxed">
            <div>
              <h4 className="font-semibold">{draft.title}</h4>
              <p className="text-[12px] text-muted-foreground">
                {t('pemerintah.remediation.steps.priority', { priority: draft.priority })}
              </p>
            </div>
            <div className="space-y-1">
              <div className="text-[12px] font-medium text-muted-foreground">{t('pemerintah.remediation.steps.risk')}</div>
              <p>{draft.risk}</p>
            </div>
            <div className="space-y-1">
              <div className="text-[12px] font-medium text-muted-foreground">{t('pemerintah.remediation.steps.list')}</div>
              <ol className="space-y-3">
                {draft.steps.map(s => (
                  <li key={s.order} data-step={s.order} className="grid grid-cols-[1.5rem_minmax(0,1fr)] gap-2">
                    <span className="grid size-6 place-items-center rounded-full bg-muted text-[11px] font-semibold tabular-nums">
                      {s.order}
                    </span>
                    <div className="min-w-0 space-y-1.5">
                      <p className="font-medium">{s.action}</p>
                      <p className="text-muted-foreground">{s.detail}</p>
                      {s.example && <CodeBlock label={s.example.language}>{s.example.code}</CodeBlock>}
                    </div>
                  </li>
                ))}
              </ol>
            </div>
            <div className="space-y-1">
              <div className="text-[12px] font-medium text-muted-foreground">{t('pemerintah.remediation.steps.verify')}</div>
              <p>{draft.verify}</p>
            </div>
            <div className="space-y-1">
              <div className="text-[12px] font-medium text-muted-foreground">{t('pemerintah.remediation.steps.retest')}</div>
              <p className="text-muted-foreground">{draft.retest}</p>
            </div>
            {draft.references.length > 0 && (
              <div className="space-y-1">
                <div className="text-[12px] font-medium text-muted-foreground">{t('pemerintah.remediation.steps.references')}</div>
                <ul className="space-y-1">
                  {draft.references.map(r => (
                    <li key={r.url}>
                      <a
                        href={r.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 text-primary underline-offset-4 hover:underline dark:text-info-foreground"
                      >
                        {r.label}
                        <ExternalLinkIcon className="size-3" aria-hidden />
                      </a>
                    </li>
                  ))}
                </ul>
              </div>
            )}
            {draft.note && (
              <p className="text-[12px] text-muted-foreground">{t('pemerintah.remediation.steps.note', { note: draft.note })}</p>
            )}
          </div>
        )}
      </div>

      <details className="group text-[13px]" data-history>
        <summary className="cursor-pointer rounded font-medium text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring">
          {t('pemerintah.remediation.history.title')} ({state.history.length})
        </summary>
        <ul className="mt-2 space-y-1.5 border-l pl-3">
          {state.history
            .map((h, i) => ({ h, n: i }))
            .reverse()
            .map(({ h, n }) => (
              <li key={`${h.at}-${h.action}-${n}`} className="text-[12px]">
                <span className="text-muted-foreground tabular-nums">{f.dateTime(h.at)}</span> · <HistoryLine h={h} />
              </li>
            ))}
        </ul>
      </details>
    </section>
  )
}

function HistoryLine({ h }: { h: RemediationHistoryEntry }) {
  const { t, f } = useI18n()
  const actor = h.actor === 'engine' ? t('pemerintah.remediation.history.engine') : h.actor
  const status = (s?: string) =>
    s && (['open', 'in_progress', 'ready_for_retest', 'verified_fixed', 'still_vulnerable'] as const).includes(s as RemediationStatus)
      ? t(`pemerintah.remediation.status.${s as RemediationStatus}`)
      : (s ?? '-')
  const date = (s?: string) => (s ? f.date(`${s}T00:00:00+07:00`) : '-')
  switch (h.action) {
    case 'created':
      return <>{t('pemerintah.remediation.history.created')}</>
    case 'status':
      return <>{t('pemerintah.remediation.history.status', { actor, from: status(h.from), to: status(h.to) })}</>
    case 'owner':
      return h.to ? (
        <>{t('pemerintah.remediation.history.owner', { actor, to: h.to })}</>
      ) : (
        <>{t('pemerintah.remediation.history.ownerCleared', { actor })}</>
      )
    case 'deadline':
      return <>{t('pemerintah.remediation.history.deadline', { actor, from: date(h.from), to: date(h.to) })}</>
    case 'notes':
      return <>{t('pemerintah.remediation.history.notes', { actor })}</>
    case 'draft':
      return <>{t(h.to === 'ai' ? 'pemerintah.remediation.history.draftAi' : 'pemerintah.remediation.history.draftTemplate', { actor })}</>
    case 'retest_started':
      return <>{t('pemerintah.remediation.history.retestStarted', { actor })}</>
    case 'retest_verdict': {
      const v = /: (fixed|reproduced|inconclusive)\b/.exec(h.note ?? '')?.[1] as (typeof VERDICTS)[number] | undefined
      return (
        <>{t('pemerintah.remediation.history.retestVerdict', { verdict: v ? t(`pemerintah.scan.retest.verdict.${v}`) : status(h.to) })}</>
      )
    }
    default:
      return <>{h.action}</>
  }
}
