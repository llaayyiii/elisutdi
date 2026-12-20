'use client'
// Small presentational pieces shared by every tab of the scan detail page.
import { AlertTriangleIcon, CheckIcon, CopyIcon } from 'lucide-react'
import { type ReactNode, useState } from 'react'
import type { T } from '@/lib/i18n'
import { useI18n } from '@/lib/i18n/client'
import type { ScanFinding } from '@/lib/services'
import { cn } from '@/lib/utils'

export type Tone = 'bad' | 'warn' | 'info' | 'outline' | 'ok' | 'neutral'

export const SEVERITY: Record<ScanFinding['severity'], { tone: Tone; bar: string; text: string }> = {
  critical: { tone: 'bad', bar: 'bg-bad-foreground', text: 'text-bad-foreground' },
  high: { tone: 'bad', bar: 'bg-bad-foreground/75', text: 'text-bad-foreground' },
  medium: { tone: 'warn', bar: 'bg-warn-foreground', text: 'text-warn-foreground' },
  low: { tone: 'info', bar: 'bg-info-foreground', text: 'text-info-foreground' },
}
/** "Critical" / "Kritis". */
export const sevLabel = (t: T, k: ScanFinding['severity']) => t(`pemerintah.scan.severity.${k}`)
/** "2 critical" / "2 kritis". */
export const sevCount = (t: T, k: ScanFinding['severity'], count: number) =>
  t('pemerintah.scan.severityCount', { count, severity: sevLabel(t, k).toLocaleLowerCase() })
export const SEV_ORDER: ScanFinding['severity'][] = ['critical', 'high', 'medium', 'low']
export const SEV_RANK: Record<ScanFinding['severity'], number> = { critical: 0, high: 1, medium: 2, low: 3 }
export const SEV_ACCENT: Record<ScanFinding['severity'], string> = {
  critical: 'before:bg-bad-foreground',
  high: 'before:bg-bad-foreground/75',
  medium: 'before:bg-warn-foreground',
  low: 'before:bg-info-foreground',
}

export function severityCounts(findings: ScanFinding[]) {
  const c = { critical: 0, high: 0, medium: 0, low: 0 }
  for (const f of findings) if (f.severity in c) c[f.severity]++
  return c
}

/** Numbers, date-times and clock times in the reader's language (Asia/Jakarta, like the rest of the portal). */
export function useScanFormat() {
  const { f, locale } = useI18n()
  const tag = locale === 'id' ? 'id-ID' : 'en-US'
  return {
    num: (n: number | undefined | null) => (typeof n === 'number' && Number.isFinite(n) ? f.number(n) : '—'),
    dateTime: (ts?: string | null) => (ts ? f.dateTime(ts) : '—'),
    time: (ts?: string | null, seconds = false) => {
      if (!ts) return ''
      const d = new Date(ts)
      if (Number.isNaN(d.getTime())) return ''
      return d.toLocaleTimeString(tag, {
        hour: '2-digit',
        minute: '2-digit',
        timeZone: 'Asia/Jakarta',
        ...(seconds ? { second: '2-digit' } : {}),
      })
    },
  }
}

/** Collapse degenerate model output ("!!!!!!…") so a broken step doesn't flood the screen. */
export function cleanText(s: string | undefined | null): string {
  if (!s) return ''
  return s.replace(/(.)\1{11,}/g, '$1$1$1…').trim()
}
/** True when a text is only noise after cleaning (e.g. a run of "!"). */
export function isNoise(s: string): boolean {
  const t = cleanText(s).replace(/…/g, '')
  return t.replace(/[^\p{L}\p{N}]/gu, '').length < 2
}

/** Pretty-print JSON when the text is JSON; otherwise return it as-is. */
export function prettyMaybeJson(s: string): string {
  const t = s.trim()
  if (!(t.startsWith('{') || t.startsWith('['))) return s
  try {
    return JSON.stringify(JSON.parse(t), null, 2)
  } catch {
    return s
  }
}

export function SectionLabel({ children, className }: { children: ReactNode; className?: string }) {
  return <h3 className={cn('text-[12px] font-medium tracking-wide text-muted-foreground uppercase', className)}>{children}</h3>
}

export function ErrorNote({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <div
      role="alert"
      className={cn(
        'flex items-start gap-2.5 rounded-lg border border-bad-foreground/25 bg-bad px-3.5 py-3 text-[13px] text-bad-foreground',
        className,
      )}
    >
      <AlertTriangleIcon className="mt-0.5 size-4 shrink-0" aria-hidden />
      <div className="min-w-0 break-words">{children}</div>
    </div>
  )
}

export function EmptyState({
  icon,
  title,
  children,
  action,
}: {
  icon?: ReactNode
  title: string
  children?: ReactNode
  action?: ReactNode
}) {
  return (
    <div className="grid place-items-center gap-2 rounded-xl border border-dashed bg-card/40 px-6 py-14 text-center">
      {icon && (
        <div className="mb-1 grid size-10 place-items-center rounded-full bg-muted text-muted-foreground [&_svg]:size-5">{icon}</div>
      )}
      <p className="text-sm font-medium">{title}</p>
      {children && <div className="max-w-md text-[13px] leading-relaxed text-muted-foreground">{children}</div>}
      {action && <div className="mt-2">{action}</div>}
    </div>
  )
}

/** Panel = the page's card surface (16–20px padding, soft ring). */
export function Panel({ className, children, ...p }: React.ComponentProps<'section'>) {
  return (
    <section className={cn('min-w-0 rounded-xl bg-card text-card-foreground ring-1 ring-foreground/10', className)} {...p}>
      {children}
    </section>
  )
}

export function CopyIconButton({ value, label }: { value: string; label?: string }) {
  const { t } = useI18n()
  const [done, setDone] = useState(false)
  const name = done ? t('common.action.copied') : (label ?? t('common.action.copy'))
  return (
    <button
      type="button"
      aria-label={name}
      title={name}
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(value)
        } catch {
          /* clipboard blocked: nothing else to do */
        }
        setDone(true)
        setTimeout(() => setDone(false), 1600)
      }}
      className="grid size-7 place-items-center rounded-md text-muted-foreground transition-colors outline-none hover:bg-background hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring [&_svg]:size-3.5"
    >
      {done ? <CheckIcon /> : <CopyIcon />}
    </button>
  )
}

/** Monospace block with a copy button; wraps long lines so the page never scrolls sideways. */
export function CodeBlock({
  children,
  className,
  label,
  maxHeight = 'max-h-80',
}: {
  children: string
  className?: string
  label?: string
  maxHeight?: string
}) {
  return (
    <div className={cn('group/code relative min-w-0 overflow-hidden rounded-lg border bg-muted/60', className)}>
      {label && (
        <div className="flex items-center justify-between border-b px-3 py-1.5">
          <span className="font-mono text-[11px] tracking-wide text-muted-foreground uppercase">{label}</span>
          <CopyIconButton value={children} />
        </div>
      )}
      {!label && (
        <div className="absolute top-1.5 right-1.5 opacity-0 transition-opacity group-hover/code:opacity-100 focus-within:opacity-100">
          <CopyIconButton value={children} />
        </div>
      )}
      <pre className={cn('overflow-auto px-3 py-2.5 font-mono text-[12px] leading-relaxed break-words whitespace-pre-wrap', maxHeight)}>
        {children}
      </pre>
    </div>
  )
}
