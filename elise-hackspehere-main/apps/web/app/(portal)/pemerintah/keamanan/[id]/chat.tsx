'use client'
// "Sesi AI": the scan as a chat. Operator messages to the Main Agent are right-aligned
// bubbles, Main Agent replies are left bubbles, and Planner / Worker (swarm) steps show
// inline as compact, expandable activity rows grouped by agent.
import {
  ArrowDownIcon,
  BotIcon,
  ChevronRightIcon,
  FlagIcon,
  InfoIcon,
  ListTreeIcon,
  Loader2Icon,
  MessageSquareTextIcon,
  RotateCwIcon,
  SendHorizontalIcon,
  WrenchIcon,
} from 'lucide-react'
import { type FormEvent, type KeyboardEvent, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { T } from '@/lib/i18n'
import { useI18n } from '@/lib/i18n/client'
import { rich } from '@/lib/i18n/rich'
import type { ScanActivity } from '@/lib/services'
import { cn } from '@/lib/utils'
import { Markdown } from './markdown'
import { CodeBlock, cleanText, ErrorNote, isNoise, prettyMaybeJson, useScanFormat } from './ui'

type Role = 'mainagent' | 'planner' | 'swarm'
type Filter = 'all' | Role

type Agent = { role: Role; label: string; short: string }
const ROLE_STYLE: Record<Role, { avatar: string; rail: string; name: string }> = {
  mainagent: { avatar: 'bg-primary text-primary-foreground', rail: 'bg-primary/35', name: 'text-primary dark:text-info-foreground' },
  planner: { avatar: 'bg-ok text-ok-foreground ring-1 ring-ok-foreground/25', rail: 'bg-ok-foreground/35', name: 'text-ok-foreground' },
  swarm: {
    avatar: 'bg-warn text-warn-foreground ring-1 ring-warn-foreground/25',
    rail: 'bg-warn-foreground/35',
    name: 'text-warn-foreground',
  },
}

function agentOf(worker: string): Agent {
  if (worker === 'mainagent' || worker === 'main') return { role: 'mainagent', label: 'Main Agent', short: 'MA' }
  if (worker === 'planner') return { role: 'planner', label: 'Planner', short: 'PL' }
  const n = worker.startsWith('work#') ? worker.slice(5) : worker
  return { role: 'swarm', label: `Worker ${n}`, short: `W${n}`.slice(0, 3) }
}

const KIND = {
  round: ListTreeIcon,
  tool_use: WrenchIcon,
  tool_result: WrenchIcon,
  text: MessageSquareTextIcon,
  message: MessageSquareTextIcon,
  result: FlagIcon,
  thinking: MessageSquareTextIcon,
} as const
/** A step kind's label and icon; a kind the engine adds later shows as sent. */
const kindOf = (t: T, k: string) =>
  k in KIND
    ? { label: t(`pemerintah.scan.chat.kind.${k as keyof typeof KIND}`), icon: KIND[k as keyof typeof KIND] }
    : { label: k, icon: MessageSquareTextIcon }

const USER_WORKERS = new Set(['user', 'operator', 'human'])
const USER_KINDS = new Set(['user', 'user_message', 'broadcast'])
const BUBBLE_KINDS = new Set(['text', 'message', 'result'])

type Act = ScanActivity & { tool_use_id?: string; intent_id?: string }
type Step = { key: string; act: Act; agent: Agent; result?: Act }
type LocalMsg = { id: string; text: string; ts: string; state: 'sending' | 'sent' | 'error'; error?: string }
type Atom =
  | { type: 'user'; key: string; ts: string; text: string; local?: LocalMsg }
  | { type: 'assistant'; key: string; ts: string; text: string; agent: Agent }
  | { type: 'step'; key: string; ts: string; step: Step }
type Block = Exclude<Atom, { type: 'step' }> | { type: 'group'; key: string; agent: Agent; steps: Step[] }

/** Turn raw activity rows into chat atoms: drop usage rows, pair tool calls with their results. */
function toAtoms(activity: ScanActivity[]): Atom[] {
  const rows = (activity as Act[]).slice().sort((a, b) => a.seq - b.seq)
  const atoms: Atom[] = []
  const byUse = new Map<string, Step>()
  for (const a of rows) {
    if (a.kind === 'usage') continue
    if (USER_WORKERS.has(a.worker) || USER_KINDS.has(a.kind)) {
      atoms.push({ type: 'user', key: `a${a.seq}`, ts: a.ts, text: a.summary })
      continue
    }
    const agent = agentOf(a.worker)
    if (agent.role === 'mainagent' && BUBBLE_KINDS.has(a.kind) && !isNoise(a.summary)) {
      atoms.push({ type: 'assistant', key: `a${a.seq}`, ts: a.ts, text: a.summary, agent })
      continue
    }
    if (a.kind === 'tool_result' && a.tool_use_id && byUse.has(a.tool_use_id)) {
      const s = byUse.get(a.tool_use_id)
      if (s) s.result = a
      continue
    }
    if (!a.summary && a.kind !== 'tool_use') continue
    const step: Step = { key: `a${a.seq}`, act: a, agent }
    if (a.kind === 'tool_use' && a.tool_use_id) byUse.set(a.tool_use_id, step)
    atoms.push({ type: 'step', key: step.key, ts: a.ts, step })
  }
  return atoms
}

const roleOfAtom = (a: Atom): Role | 'user' => (a.type === 'user' ? 'user' : a.type === 'assistant' ? a.agent.role : a.step.agent.role)

function toBlocks(atoms: Atom[]): Block[] {
  const out: Block[] = []
  for (const a of atoms) {
    if (a.type !== 'step') {
      out.push(a)
      continue
    }
    const last = out[out.length - 1]
    if (last?.type === 'group' && last.agent.label === a.step.agent.label) last.steps.push(a.step)
    else out.push({ type: 'group', key: `g${a.key}`, agent: a.step.agent, steps: [a.step] })
  }
  return out
}

const storeKey = (id: string) => `elise-scan-chat:${id}`
function loadLocal(id: string): LocalMsg[] {
  try {
    const raw = localStorage.getItem(storeKey(id))
    const list = raw ? (JSON.parse(raw) as LocalMsg[]) : []
    // A reload mid-send can't know the outcome; show it as sent rather than spinning forever.
    return Array.isArray(list) ? list.map(m => (m.state === 'sending' ? { ...m, state: 'sent' as const } : m)) : []
  } catch {
    return []
  }
}
function saveLocal(id: string, list: LocalMsg[]) {
  try {
    localStorage.setItem(storeKey(id), JSON.stringify(list.slice(-50)))
  } catch {
    /* storage unavailable: messages just won't survive a reload */
  }
}

const SUGGESTIONS = [
  'pemerintah.scan.chat.suggest.login',
  'pemerintah.scan.chat.suggest.idor',
  'pemerintah.scan.chat.suggest.summary',
] as const

export function SesiChat({
  id,
  activity,
  error,
  terminal,
  live,
  statusLabel,
  onSent,
}: {
  id: string
  activity: ScanActivity[]
  error?: string
  terminal: boolean
  live: boolean
  statusLabel: string
  onSent?: () => void
}) {
  const { t } = useI18n()
  const [filter, setFilter] = useState<Filter>('all')
  const [local, setLocal] = useState<LocalMsg[]>([])
  const [message, setMessage] = useState('')
  const [running, setRunning] = useState<boolean | null>(null)
  const scrollRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLTextAreaElement>(null)
  const atBottomRef = useRef(true)
  const [atBottom, setAtBottom] = useState(true)
  const [unseen, setUnseen] = useState(0)
  const prevCount = useRef<number | null>(null)

  useEffect(() => {
    setLocal(loadLocal(id))
  }, [id])

  // Main Agent status (live, /api/keamanan/[id]/chat-status). Stops quietly if the endpoint is missing.
  useEffect(() => {
    let on = true
    let timer: ReturnType<typeof setInterval> | undefined
    const poll = async () => {
      try {
        const r = await fetch(`/api/keamanan/${id}/chat-status`, { cache: 'no-store' })
        if (!on) return
        if (r.ok) {
          // scanner unreachable: no claim either way, the scan's own state is shown instead
          const j = (await r.json()) as { running?: boolean; available?: boolean }
          setRunning(j.available === false ? null : !!j.running)
        } else if (r.status === 404 && timer) clearInterval(timer)
      } catch {
        /* ignore */
      }
    }
    void poll()
    timer = setInterval(poll, 6000)
    return () => {
      on = false
      clearInterval(timer)
    }
  }, [id])

  const atoms = useMemo(() => {
    const base = toAtoms(activity)
    const seen = new Set(base.filter(a => a.type === 'user').map(a => a.text.trim()))
    const mine: Atom[] = local
      .filter(m => !(m.state === 'sent' && seen.has(m.text.trim())))
      .map(m => ({ type: 'user', key: `l${m.id}`, ts: m.ts, text: m.text, local: m }))
    const time = (s: string) => new Date(s).getTime() || 0
    return [...base, ...mine].sort((a, b) => time(a.ts) - time(b.ts))
  }, [activity, local])

  const counts = useMemo(() => {
    const c = { all: atoms.length, mainagent: 0, planner: 0, swarm: 0 }
    for (const a of atoms) {
      const r = roleOfAtom(a)
      c[r === 'user' ? 'mainagent' : r]++
    }
    return c
  }, [atoms])

  const visible = useMemo(
    () => (filter === 'all' ? atoms : atoms.filter(a => roleOfAtom(a) === filter || (filter === 'mainagent' && a.type === 'user'))),
    [atoms, filter],
  )
  const blocks = useMemo(() => toBlocks(visible), [visible])

  const scrollToEnd = useCallback((smooth = false) => {
    const el = scrollRef.current
    if (!el) return
    el.scrollTo({ top: el.scrollHeight, behavior: smooth ? 'smooth' : 'auto' })
    atBottomRef.current = true
    setAtBottom(true)
    setUnseen(0)
  }, [])

  // New items: follow them when the reader is at the bottom, otherwise count them for the pill.
  useLayoutEffect(() => {
    const n = visible.length
    const prev = prevCount.current
    prevCount.current = n
    if (prev === null || atBottomRef.current) scrollToEnd()
    else if (n > prev) setUnseen(u => u + (n - prev))
  }, [visible.length, scrollToEnd])

  // biome-ignore lint/correctness/useExhaustiveDependencies: jump to the end when the filter changes
  useLayoutEffect(() => {
    scrollToEnd()
  }, [filter])

  const onScroll = () => {
    const el = scrollRef.current
    if (!el) return
    const bottom = el.scrollHeight - el.scrollTop - el.clientHeight < 48
    atBottomRef.current = bottom
    setAtBottom(bottom)
    if (bottom) setUnseen(0)
  }

  const update = (lid: string, patch: Partial<LocalMsg>) =>
    setLocal(list => {
      const next = list.map(m => (m.id === lid ? { ...m, ...patch } : m))
      saveLocal(id, next)
      return next
    })

  const deliver = async (m: LocalMsg) => {
    try {
      const r = await fetch(`/api/keamanan/${id}/broadcast`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ message: m.text }),
      })
      const j = (await r.json().catch(() => ({}))) as { error?: string }
      if (r.ok) {
        update(m.id, { state: 'sent', error: undefined })
        onSent?.()
      } else update(m.id, { state: 'error', error: j.error || t('pemerintah.scan.chat.sendFailed') })
    } catch {
      update(m.id, { state: 'error', error: t('pemerintah.scan.chat.offline') })
    }
  }

  const sending = local.some(m => m.state === 'sending')
  const send = () => {
    const text = message.trim()
    if (!text || sending) return
    const m: LocalMsg = { id: `${Date.now()}`, text, ts: new Date().toISOString(), state: 'sending' }
    setLocal(list => {
      const next = [...list, m]
      saveLocal(id, next)
      return next
    })
    setMessage('')
    if (filter !== 'all' && filter !== 'mainagent') setFilter('all')
    atBottomRef.current = true
    void deliver(m)
  }
  const retry = (m: LocalMsg) => {
    update(m.id, { state: 'sending', error: undefined })
    void deliver({ ...m, state: 'sending' })
  }

  const onKey = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault()
      send()
    }
  }
  const onSubmit = (e: FormEvent) => {
    e.preventDefault()
    send()
  }

  // Auto-grow the composer up to ~6 lines.
  // biome-ignore lint/correctness/useExhaustiveDependencies: resize whenever the text changes
  useLayoutEffect(() => {
    const el = inputRef.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = `${Math.min(el.scrollHeight, 160)}px`
  }, [message])

  const chips: { id: Filter; label: string }[] = [
    { id: 'all', label: t('common.word.all') },
    { id: 'mainagent', label: 'Main Agent' },
    { id: 'planner', label: 'Planner' },
    { id: 'swarm', label: 'Swarm' },
  ]

  return (
    <div className="flex h-full min-h-0 flex-col overflow-hidden rounded-xl bg-card ring-1 ring-foreground/10">
      {/* Filter bar */}
      <div className="flex min-w-0 items-center gap-3 border-b px-3 py-2 sm:px-4">
        <div
          role="toolbar"
          aria-label={t('pemerintah.scan.chat.filterLabel')}
          className="no-scrollbar -my-1 flex min-w-0 flex-1 items-center gap-1.5 overflow-x-auto py-1"
        >
          {chips.map(c => (
            <button
              key={c.id}
              type="button"
              aria-pressed={filter === c.id}
              onClick={() => setFilter(c.id)}
              className={cn(
                'inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full border px-3 text-[13px] font-medium transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring',
                filter === c.id
                  ? 'border-foreground/15 bg-foreground text-background'
                  : 'border-border text-muted-foreground hover:bg-muted hover:text-foreground',
              )}
            >
              {c.id !== 'all' && <span className={cn('size-1.5 rounded-full', ROLE_DOT[c.id])} aria-hidden />}
              {c.label}
              <span className={cn('text-[11px] tabular-nums', filter === c.id ? 'text-background/70' : 'text-muted-foreground')}>
                {counts[c.id]}
              </span>
            </button>
          ))}
        </div>
        <LiveState live={live} terminal={terminal} statusLabel={statusLabel} running={running} />
      </div>

      {/* Stream */}
      <div className="relative min-h-0 flex-1">
        <div
          ref={scrollRef}
          onScroll={onScroll}
          className="h-full overflow-x-hidden overflow-y-auto overscroll-contain px-3 py-5 sm:px-5"
          role="log"
          aria-live="polite"
          aria-relevant="additions"
          aria-label={t('pemerintah.scan.chat.logLabel')}
        >
          {error ? (
            <ErrorNote>{error}</ErrorNote>
          ) : atoms.length === 0 ? (
            <ChatEmpty
              terminal={terminal}
              onPick={text => {
                setMessage(text)
                inputRef.current?.focus()
              }}
            />
          ) : blocks.length === 0 ? (
            <p className="py-16 text-center text-[13px] text-muted-foreground">{t('pemerintah.scan.chat.noSteps')}</p>
          ) : (
            <div className="mx-auto flex max-w-3xl flex-col gap-5">
              {blocks.map((b, i) =>
                b.type === 'user' ? (
                  <UserBubble key={b.key} text={b.text} ts={b.ts} local={b.local} onRetry={retry} />
                ) : b.type === 'assistant' ? (
                  <AssistantBubble
                    key={b.key}
                    agent={b.agent}
                    text={b.text}
                    ts={b.ts}
                    cont={(() => {
                      const prev = blocks[i - 1]
                      return prev?.type === 'assistant' && prev.agent.label === b.agent.label
                    })()}
                  />
                ) : (
                  <StepGroup key={b.key} agent={b.agent} steps={b.steps} terminal={terminal} />
                ),
              )}
            </div>
          )}
        </div>
        {!atBottom && atoms.length > 0 && (
          <button
            type="button"
            onClick={() => scrollToEnd(true)}
            className="absolute bottom-3 left-1/2 inline-flex h-8 -translate-x-1/2 items-center gap-1.5 rounded-full bg-foreground px-3.5 text-[12px] font-medium text-background shadow-lg outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
          >
            {unseen > 0 ? t('pemerintah.scan.chat.newMessages', { count: unseen }) : t('pemerintah.scan.chat.latest')}
            <ArrowDownIcon className="size-3.5" aria-hidden />
          </button>
        )}
      </div>

      {/* Composer */}
      <form onSubmit={onSubmit} className="border-t bg-card px-3 pt-3 pb-3 sm:px-4">
        {terminal && (
          <p className="mb-2 flex items-start gap-1.5 px-1 text-[12px] leading-relaxed text-muted-foreground">
            <InfoIcon className="mt-0.5 size-3.5 shrink-0" aria-hidden />
            <span>{t('pemerintah.scan.chat.stopped')}</span>
          </p>
        )}
        <div className="flex items-end gap-2 rounded-xl border bg-background px-2 py-1.5 shadow-xs transition-colors focus-within:border-ring focus-within:ring-3 focus-within:ring-ring/20">
          <label htmlFor={`chat-${id}`} className="sr-only">
            {t('pemerintah.scan.chat.inputLabel')}
          </label>
          <textarea
            id={`chat-${id}`}
            ref={inputRef}
            value={message}
            onChange={e => setMessage(e.target.value)}
            onKeyDown={onKey}
            rows={1}
            placeholder={t('pemerintah.scan.chat.placeholder')}
            className="max-h-40 min-h-9 flex-1 resize-none bg-transparent px-1.5 py-2 text-[14px] leading-snug outline-none placeholder:text-muted-foreground"
          />
          <button
            type="submit"
            disabled={sending || !message.trim()}
            aria-label={sending ? t('pemerintah.scan.chat.sendingLabel') : t('pemerintah.scan.chat.sendLabel')}
            className="mb-0.5 grid size-9 shrink-0 place-items-center rounded-lg bg-primary text-primary-foreground transition-opacity outline-none hover:bg-primary/85 focus-visible:ring-3 focus-visible:ring-ring/50 disabled:opacity-40"
          >
            {sending ? <Loader2Icon className="size-4 animate-spin" /> : <SendHorizontalIcon className="size-4" />}
          </button>
        </div>
        <p className="mt-1.5 hidden px-1 text-[11px] text-muted-foreground sm:block">
          {rich(t('pemerintah.scan.chat.keys'), { kbd: k => <kbd className="font-sans font-medium">{k}</kbd> })}
        </p>
      </form>
    </div>
  )
}

const ROLE_DOT: Record<Role, string> = { mainagent: 'bg-primary', planner: 'bg-ok-foreground', swarm: 'bg-warn-foreground' }

function LiveState({
  live,
  terminal,
  statusLabel,
  running,
}: {
  live: boolean
  terminal: boolean
  statusLabel: string
  running: boolean | null
}) {
  const { t } = useI18n()
  if (live && !terminal)
    return (
      <span
        className="flex shrink-0 items-center gap-1.5 text-[12px] text-muted-foreground"
        title={t('pemerintah.scan.header.autoRefreshTitle')}
      >
        <span className="relative flex size-2">
          <span className="absolute inset-0 animate-ping rounded-full bg-ok-foreground/60" />
          <span className="relative size-2 rounded-full bg-ok-foreground" />
        </span>
        <span className="hidden sm:inline">{t('pemerintah.scan.chat.live')}</span>
        {running !== null && (
          <span className="hidden md:inline">
            · {running ? t('pemerintah.scan.chat.mainActive') : t('pemerintah.scan.chat.mainWaiting')}
          </span>
        )}
      </span>
    )
  return (
    <span className="hidden shrink-0 items-center gap-1.5 text-[12px] text-muted-foreground sm:flex">
      <span className={cn('size-2 rounded-full', running ? 'animate-pulse bg-ok-foreground' : 'bg-muted-foreground/40')} />
      {running ? t('pemerintah.scan.chat.mainActive') : statusLabel}
    </span>
  )
}

function Avatar({ agent, className }: { agent: Agent; className?: string }) {
  return (
    <span
      aria-hidden
      className={cn(
        'grid size-8 shrink-0 place-items-center rounded-full font-mono text-[11px] font-semibold',
        ROLE_STYLE[agent.role].avatar,
        className,
      )}
    >
      {agent.role === 'mainagent' ? <BotIcon className="size-4" /> : agent.short}
    </span>
  )
}

function UserBubble({ text, ts, local, onRetry }: { text: string; ts: string; local?: LocalMsg; onRetry: (m: LocalMsg) => void }) {
  const { t } = useI18n()
  const fmt = useScanFormat()
  return (
    <div className="flex flex-col items-end gap-1 pl-10 sm:pl-16">
      <div className="max-w-full rounded-2xl rounded-br-md bg-primary px-4 py-2.5 text-[14px] leading-relaxed break-words whitespace-pre-wrap text-primary-foreground shadow-xs">
        {text}
      </div>
      <div className="flex flex-wrap items-center justify-end gap-x-2 gap-y-0.5 px-1 text-right text-[11px] text-muted-foreground">
        {local?.state === 'sending' ? (
          <span className="inline-flex items-center gap-1">
            <Loader2Icon className="size-3 animate-spin" aria-hidden /> {t('common.action.sending')}
          </span>
        ) : local?.state === 'error' ? (
          <>
            <span className="text-bad-foreground">{local.error}</span>
            <button
              type="button"
              onClick={() => onRetry(local)}
              className="inline-flex items-center gap-1 rounded font-medium whitespace-nowrap text-foreground underline-offset-2 outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring"
            >
              <RotateCwIcon className="size-3" aria-hidden /> {t('common.action.retry')}
            </button>
          </>
        ) : (
          <span>
            {t('pemerintah.scan.chat.you')} · <time dateTime={ts}>{fmt.time(ts)}</time>
            {local && ` · ${t('pemerintah.scan.chat.sent')}`}
          </span>
        )}
      </div>
    </div>
  )
}

function AssistantBubble({ agent, text, ts, cont = false }: { agent: Agent; text: string; ts: string; cont?: boolean }) {
  const fmt = useScanFormat()
  return (
    <div className={cn('group/msg flex items-start gap-3 pr-6 sm:pr-16', cont && '-mt-3')}>
      {cont ? <span className="w-8 shrink-0" aria-hidden /> : <Avatar agent={agent} />}
      <div className="min-w-0 flex-1">
        {!cont && (
          <div className="mb-1 flex items-baseline gap-2 text-[12px]">
            <span className={cn('font-semibold', ROLE_STYLE[agent.role].name)}>{agent.label}</span>
            <time dateTime={ts} className="text-muted-foreground" title={fmt.dateTime(ts)}>
              {fmt.time(ts)}
            </time>
          </div>
        )}
        <div
          className="inline-block max-w-full rounded-2xl rounded-tl-md bg-muted/70 px-4 py-2.5 text-foreground"
          title={cont ? `${agent.label} · ${fmt.dateTime(ts)}` : undefined}
        >
          <Markdown text={cleanText(text)} compact />
        </div>
      </div>
    </div>
  )
}

function StepGroup({ agent, steps, terminal }: { agent: Agent; steps: Step[]; terminal: boolean }) {
  const { t } = useI18n()
  const fmt = useScanFormat()
  const errors = steps.filter(s => s.act.is_error || s.result?.is_error).length
  const first = steps[0]?.act.ts
  return (
    <div className="flex items-start gap-3">
      <Avatar agent={agent} className="mt-0.5 size-7 text-[10px]" />
      <div className="min-w-0 flex-1">
        <div className="mb-1.5 flex flex-wrap items-baseline gap-x-2 text-[12px]">
          <span className={cn('font-semibold', ROLE_STYLE[agent.role].name)}>{agent.label}</span>
          <span className="text-muted-foreground">
            {t('pemerintah.scan.chat.steps', { count: steps.length })}
            {errors > 0 && <span className="text-bad-foreground"> · {t('pemerintah.scan.chat.stepsFailed', { count: errors })}</span>}
          </span>
          {first && (
            <time dateTime={first} className="text-muted-foreground" title={fmt.dateTime(first)}>
              · {fmt.time(first)}
            </time>
          )}
        </div>
        <div className="relative space-y-1">
          <span aria-hidden className={cn('absolute top-3 bottom-1 -left-[27px] w-0.5 rounded-full', ROLE_STYLE[agent.role].rail)} />
          {steps.map(s => (
            <StepRow key={s.key} step={s} terminal={terminal} />
          ))}
        </div>
      </div>
    </div>
  )
}

function stripTool(summary: string, tool?: string) {
  if (tool && summary.startsWith(`${tool} `)) return summary.slice(tool.length + 1)
  return summary
}

function StepRow({ step, terminal }: { step: Step; terminal: boolean }) {
  const { t } = useI18n()
  const fmt = useScanFormat()
  const [open, setOpen] = useState(false)
  const a = step.act
  const r = step.result
  const err = !!(a.is_error || r?.is_error)
  const k = kindOf(t, a.kind)
  const Icon = k.icon
  const isTool = a.kind === 'tool_use' || a.kind === 'tool_result'
  const args = isTool ? stripTool(a.summary, a.tool) : ''
  const noise = !isTool && isNoise(a.summary)
  const line = isTool
    ? r
      ? cleanText(r.is_error ? r.summary : args) || t('pemerintah.scan.chat.noArgs')
      : cleanText(args) || t('pemerintah.scan.chat.noArgs')
    : noise
      ? t('pemerintah.scan.chat.unreadable')
      : cleanText(a.summary)

  return (
    <div
      className={cn(
        'rounded-lg border transition-colors',
        err ? 'border-bad-foreground/25 bg-bad/60' : open ? 'border-border bg-background' : 'border-transparent hover:bg-muted/50',
      )}
    >
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen(o => !o)}
        className="group/step flex w-full min-w-0 items-center gap-2.5 rounded-lg px-2.5 py-2 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <ChevronRightIcon className={cn('size-3.5 shrink-0 text-muted-foreground transition-transform', open && 'rotate-90')} aria-hidden />
        <Icon className={cn('size-3.5 shrink-0', err ? 'text-bad-foreground' : 'text-muted-foreground')} aria-hidden />
        {a.tool ? (
          <span
            className={cn(
              'max-w-[45%] shrink-0 truncate rounded-md px-1.5 py-0.5 font-mono text-[11px] sm:max-w-none',
              err ? 'bg-bad text-bad-foreground' : 'bg-muted text-foreground/80',
            )}
          >
            {a.tool}
          </span>
        ) : (
          <span className="shrink-0 text-[12px] font-medium text-foreground/80">{k.label}</span>
        )}
        <span
          className={cn(
            'min-w-0 flex-1 truncate text-[13px]',
            noise ? 'text-muted-foreground italic' : err ? 'text-bad-foreground' : 'text-muted-foreground',
          )}
        >
          {line}
        </span>
        {err && (
          <span className="shrink-0 rounded-full bg-bad px-2 py-0.5 text-[11px] font-medium text-bad-foreground">
            {t('pemerintah.scan.chat.failed')}
          </span>
        )}
        {isTool && !r && !err && !terminal && (
          <Loader2Icon
            className="size-3.5 shrink-0 animate-spin text-muted-foreground"
            aria-label={t('pemerintah.scan.chat.waitingLabel')}
          />
        )}
        <time
          dateTime={a.ts}
          title={fmt.dateTime(a.ts)}
          className="hidden shrink-0 text-[11px] text-muted-foreground tabular-nums opacity-0 transition-opacity group-hover/step:opacity-100 group-focus-visible/step:opacity-100 sm:block"
        >
          {fmt.time(a.ts, true)}
        </time>
      </button>
      {open && (
        <div className="space-y-3 px-3 pt-1 pb-3 sm:pl-[52px]">
          {isTool ? (
            <>
              <CodeBlock label={t('pemerintah.scan.chat.args')} maxHeight="max-h-60">
                {prettyMaybeJson(cleanText(args)) || '—'}
              </CodeBlock>
              {r ? (
                <CodeBlock
                  label={r.is_error ? t('pemerintah.scan.chat.resultFailed') : t('pemerintah.scan.chat.result')}
                  maxHeight="max-h-72"
                  className={r.is_error ? 'border-bad-foreground/30' : undefined}
                >
                  {prettyMaybeJson(cleanText(r.summary)) || '—'}
                </CodeBlock>
              ) : (
                <p className="text-[12px] text-muted-foreground">
                  {terminal ? t('pemerintah.scan.chat.noResult') : t('pemerintah.scan.chat.waiting')}
                </p>
              )}
            </>
          ) : noise ? (
            <p className="text-[13px] text-muted-foreground">{t('pemerintah.scan.chat.noise')}</p>
          ) : (
            <div className="text-[13px] leading-relaxed break-words whitespace-pre-wrap text-foreground/85">{cleanText(a.summary)}</div>
          )}
          <p className="flex flex-wrap gap-x-3 gap-y-1 text-[11px] text-muted-foreground">
            <span>{t('pemerintah.scan.chat.stepN', { n: a.seq })}</span>
            {a.intent_id && <span>{t('pemerintah.scan.chat.planN', { n: a.intent_id })}</span>}
            <span>{fmt.dateTime(a.ts)}</span>
            {(a.summary.endsWith('…') || r?.summary.endsWith('…')) && <span>{t('pemerintah.scan.chat.truncated')}</span>}
          </p>
        </div>
      )}
    </div>
  )
}

function ChatEmpty({ terminal, onPick }: { terminal: boolean; onPick: (text: string) => void }) {
  const { t } = useI18n()
  return (
    <div className="mx-auto flex h-full max-w-md flex-col items-center justify-center gap-3 py-10 text-center">
      <span className="grid size-12 place-items-center rounded-full bg-primary/10 text-primary dark:text-info-foreground">
        <BotIcon className="size-6" aria-hidden />
      </span>
      <p className="text-[15px] font-medium">
        {terminal ? t('pemerintah.scan.chat.empty.doneTitle') : t('pemerintah.scan.chat.empty.waitingTitle')}
      </p>
      <p className="text-[13px] leading-relaxed text-muted-foreground">
        {terminal ? t('pemerintah.scan.chat.empty.doneBody') : t('pemerintah.scan.chat.empty.waitingBody')}
      </p>
      <div className="mt-1 flex flex-wrap justify-center gap-2">
        {SUGGESTIONS.map(key => t(key)).map(s => (
          <button
            key={s}
            type="button"
            onClick={() => onPick(s)}
            className="rounded-full border px-3 py-1.5 text-[12px] text-muted-foreground transition-colors outline-none hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
          >
            {s}
          </button>
        ))}
      </div>
    </div>
  )
}
