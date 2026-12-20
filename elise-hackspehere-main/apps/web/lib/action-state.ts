/** What the document check found, shown under the form before anything is recorded (see lib/ai.ts). */
export type DocCheckState = {
  id: number | null
  result: 'cocok' | 'tidak_cocok' | 'tidak_terbaca' | 'tidak_tersedia'
  label: string
  note: string
  findings: { field: string; document: string; submitted: string }[]
}

/**
 * What a server action reports back to its form. `confirm`: hidden fields the next submit carries (e.g. "record it
 * anyway" after a document check); `check`: a document check to show.
 */
export type ActionState = { ok: boolean; message: string; check?: DocCheckState | null; confirm?: Record<string, string> } | null

export const done = (message: string, extra: { check?: DocCheckState | null } = {}): ActionState => ({ ok: true, message, ...extra })
export const failed = (message: string): ActionState => ({ ok: false, message })
