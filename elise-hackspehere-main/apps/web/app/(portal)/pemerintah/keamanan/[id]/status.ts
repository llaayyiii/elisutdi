/** Scan states, shared by the scan list, the page header and the summary panel; labels come from the catalog. */
import type { T } from '@/lib/i18n'

export type ScanTone = 'neutral' | 'info' | 'warn' | 'ok' | 'bad'

const KNOWN = ['created', 'queued', 'running', 'paused', 'done', 'failed', 'timeout'] as const
type Known = (typeof KNOWN)[number]
const isKnown = (s: string): s is Known => (KNOWN as readonly string[]).includes(s)

export const SCAN_STATUS: Record<Known, { dot: string; tone: ScanTone }> = {
  created: { dot: 'bg-muted-foreground/50', tone: 'neutral' },
  queued: { dot: 'bg-muted-foreground/50', tone: 'neutral' },
  running: { dot: 'bg-info-foreground animate-pulse', tone: 'info' },
  paused: { dot: 'bg-warn-foreground', tone: 'warn' },
  done: { dot: 'bg-ok-foreground', tone: 'ok' },
  failed: { dot: 'bg-bad-foreground', tone: 'bad' },
  timeout: { dot: 'bg-bad-foreground', tone: 'bad' },
}

/** The state's label in the reader's language, its dot colour and badge tone; an unknown state shows as sent. */
export const scanStatus = (status: string, t: T) =>
  isKnown(status)
    ? { label: t(`pemerintah.scan.status.${status}`), ...SCAN_STATUS[status] }
    : { label: status, dot: 'bg-muted-foreground/50', tone: 'neutral' as ScanTone }

/** A finished scan no longer changes, so polling stops. */
export const TERMINAL = new Set(['done', 'failed', 'timeout'])
