// A scholarship application's status in the glossary's words. The badge itself is a client component (it reads the
// locale from the provider) and lives with the other fund badges; `applicationLabel` stays usable on the server.
import { APPLICATION_STATUS, type Locale, termLabel } from '@elise/credentials/labels'
import type { ApplicationStatus } from '@/lib/scholarships'

export { ApplicationBadge } from './payment-badges'

/** The status in words for a locale (filters and counts). */
export const applicationLabel = (s: ApplicationStatus, locale: Locale) => termLabel(APPLICATION_STATUS[s], locale)
