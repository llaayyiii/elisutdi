// Objection states the pages filter and label by; pure, so both server pages and client badges can import it.
import type { PlainKey } from './i18n/messages/index.ts'
import type { ObjectionState } from './objections.ts'

export const OBJECTION_STATES = ['FILED', 'RESPONDED', 'ESCALATED', 'RESOLVED'] as const satisfies readonly ObjectionState[]

/** Catalog key of each objection state: t(OBJECTION_STATE_KEY[state]). */
export const OBJECTION_STATE_KEY: Record<ObjectionState, PlainKey> = {
  NONE: 'common.objections.state.NONE',
  FILED: 'common.objections.state.FILED',
  RESPONDED: 'common.objections.state.RESPONDED',
  ESCALATED: 'common.objections.state.ESCALATED',
  RESOLVED: 'common.objections.state.RESOLVED',
}
