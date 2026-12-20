// Login throttling: failed attempts are counted per account and per client address inside a sliding window.
// Pure decision; the database keeps the timestamps.
export type Limit = { max: number; windowSec: number }

export const LIMITS = {
  login: { max: 5, windowSec: 15 * 60 },
  ip: { max: 20, windowSec: 15 * 60 },
} as const satisfies Record<string, Limit>

/** `failures` are unix seconds. Locked once `max` failures fall inside the window; free again when the oldest leaves it. */
export function throttleState(failures: number[], now: number, limit: Limit): { locked: boolean; retryAfterSec: number } {
  const recent = failures.filter(t => t > now - limit.windowSec).sort((a, b) => a - b)
  if (recent.length < limit.max) return { locked: false, retryAfterSec: 0 }
  const freeAt = (recent[recent.length - limit.max] as number) + limit.windowSec
  return { locked: true, retryAfterSec: Math.max(1, freeAt - now) }
}

export const throttleKeys = (login: string, ip: string) => ({ login: `login:${login.trim().toLowerCase()}`, ip: `ip:${ip}` })
