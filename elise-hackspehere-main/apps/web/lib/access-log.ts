// "Who checked my data": which credential ids the portal may ask services/verify-api about for a student (only the
// signed-in student's own diplomas and KTMs, as the campus lists them to that student), and what the home page says
// about recent checks. Pure, so it is node-testable; lib/verify-api.ts does the calls.

export type CredentialKind = 'ijazah' | 'ktm'
export type CredentialId = { kind: CredentialKind; id: number }

/** The reasons a student can give when flagging a check (the service accepts only these). */
export const FLAG_REASONS = ['not-applied', 'purpose-mismatch', 'other'] as const
export type FlagReason = (typeof FLAG_REASONS)[number]
export const FLAG_NOTE_MAX = 200

/** Field names verify-api records (names only, never values); anything else is shown as sent. */
export const DISCLOSED_FIELDS = [
  'name',
  'degree',
  'institution',
  'graduationSemester',
  'gpa',
  'credits',
  'courses',
  'studentStatus',
  'nim',
  'email',
  'program',
  'faculty',
  'level',
  'intake',
  'photo',
] as const
export type DisclosedField = (typeof DISCLOSED_FIELDS)[number]
export const isDisclosedField = (v: string): v is DisclosedField => (DISCLOSED_FIELDS as readonly string[]).includes(v)

/** One check as verify-api returns it to the holder. */
export type AccessEntry = {
  id: number
  credential: CredentialId
  at: string
  endpoint: string
  organisation: string
  purpose: string | null
  disclosed: string[]
  result: { valid: boolean; outcome: string; status: { code: string; label: string; en: string } }
  /** the checker asked for a holder proof: true confirmed, false not; null (or missing, older service) = link only */
  holderConfirmed?: boolean | null
  flag: { reason: FlagReason; note: string | null; at: string } | null
}

export type HolderMark = 'confirmed' | 'notConfirmed' | 'linkOnly'
/** How an entry's holder proof reads. */
export const holderMark = (e: Pick<AccessEntry, 'holderConfirmed'>): HolderMark =>
  e.holderConfirmed === true ? 'confirmed' : e.holderConfirmed === false ? 'notConfirmed' : 'linkOnly'

/**
 * The credential ids of this student only. `diplomas` and `cards` are what the campus returned for the student's own
 * token; anything with another NIM is dropped anyway, so a wrong answer can never widen what the student sees.
 */
export function ownCredentials(
  nim: string | null,
  diplomas: readonly { tokenId: number; nim: string }[],
  cards: readonly { cardId: number; nim: string }[],
): CredentialId[] {
  if (!nim) return []
  const out: CredentialId[] = []
  for (const d of diplomas)
    if (d.nim === nim && Number.isSafeInteger(d.tokenId) && !out.some(x => x.kind === 'ijazah' && x.id === d.tokenId))
      out.push({ kind: 'ijazah', id: d.tokenId })
  for (const c of cards)
    if (c.nim === nim && Number.isSafeInteger(c.cardId) && !out.some(x => x.kind === 'ktm' && x.id === c.cardId))
      out.push({ kind: 'ktm', id: c.cardId })
  return out
}

/** A new check shows on the home page for this long. */
export const RECENT_CHECK_DAYS = 7

/** Checks in the last RECENT_CHECK_DAYS days, newest first. */
export function recentChecks(entries: readonly AccessEntry[], nowMs: number, days = RECENT_CHECK_DAYS): AccessEntry[] {
  const from = nowMs - days * 86_400_000
  return entries.filter(e => {
    const t = new Date(e.at).getTime()
    return Number.isFinite(t) && t >= from && t <= nowMs + 60_000
  })
}
