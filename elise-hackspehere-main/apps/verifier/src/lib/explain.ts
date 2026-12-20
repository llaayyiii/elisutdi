// Plain-language reading of the verifier decisions from @elise/credentials. No checks are made here: this only
// groups the package's results into what a reader (HR, BKN, a scholarship officer) needs to know.
import type {
  CheckId,
  CheckStatus,
  DiplomaPackage,
  DiplomaVerification,
  GradeCheckId,
  GradeOutcome,
  GradeVerification,
} from '@elise/credentials'
import type { ProvenCredential } from '@elise/stateproof'
import { gpaLabel, semesterLabel } from './format.ts'
import { provisionalSubtitle } from './how.ts'
import { createT, type Locale, type T } from './i18n.ts'

export type Mark = 'ok' | 'warn' | 'fail' | 'pending' | 'skip'

export type Section = {
  key: 'issuer' | 'recorded' | 'graduation' | 'sources' | 'holder' | 'disclosures' | 'anchored'
  title: string
  mark: Mark
  text: string
  /** the package's technical details for this section */
  details: string[]
}

/** The public-chain proof as the page holds it: still running, or what proveCredential returned. */
export type AnchoredInput = { state: 'checking' } | ProvenCredential

/**
 * Whether the package's own claims (name, programme title, GPA, course titles) are the ones the campus signed: the
 * token exists, the signature is the minting key's, the content hash is the one on-chain, and the anchored proof does
 * not contradict it. When this is false, the page must not present those claims as facts.
 */
export function diplomaClaimsVerified(r: DiplomaVerification): boolean {
  return !r.checks.some(
    c => (c.id === 'found' || c.id === 'issuer' || c.id === 'credentialHash' || c.id === 'anchored') && c.status === 'fail',
  )
}

const RANK: Record<CheckStatus, number> = { ok: 0, warn: 1, fail: 2 }
const worst = (xs: CheckStatus[]): CheckStatus => xs.reduce<CheckStatus>((w, s) => (RANK[s] > RANK[w] ? s : w), 'ok')

export function diplomaSections(
  pkg: DiplomaPackage,
  r: DiplomaVerification,
  anchored: AnchoredInput,
  campus?: string,
  locale: Locale = 'en',
): Section[] {
  const t = createT(locale)
  const subject = pkg.vc.credentialSubject
  const by = new Map(r.checks.map(c => [c.id, c]))
  const get = (id: CheckId) => by.get(id)
  const group = (ids: CheckId[]) => ids.map(get).filter(c => c !== undefined)
  const notFound = get('found')?.status === 'fail'
  const verified = diplomaClaimsVerified(r)
  const issuerName = campus ?? pkg.vc.issuer.name
  const token = String(pkg.tokenId)
  // a section that only vouches for the package's own content: never green when that content is not the signed one
  const withDetail = (s: Section, line: string): Section => (s.mark === 'skip' ? s : { ...s, details: [...s.details, line] })
  const claimed = (s: Section, text: string | null): Section =>
    verified || s.mark !== 'ok' || text === null ? s : { ...s, mark: 'warn', text }

  const section = (
    key: Section['key'],
    title: string,
    ids: CheckId[],
    text: (failed: CheckId | undefined, warned: CheckId | undefined) => string,
  ): Section => {
    const cs = group(ids)
    if (!cs.length) return { key, title, mark: 'skip', text: t('diploma.sec.skip'), details: [] }
    const mark = worst(cs.map(c => c.status))
    const failed = cs.find(c => c.status === 'fail')?.id
    const warned = cs.find(c => c.status === 'warn')?.id
    return { key, title, mark, text: text(failed, warned), details: cs.map(c => c.detail) }
  }

  const sections: Section[] = [
    section('issuer', t('diploma.sec.issuer.title'), ['issuer', 'issuerCurrent'], (f, w) =>
      f
        ? t('diploma.sec.issuer.fail')
        : w
          ? t('diploma.sec.issuer.warn', { issuer: issuerName })
          : t('diploma.sec.issuer.ok', { issuer: issuerName }),
    ),
    section('recorded', t('diploma.sec.recorded.title'), ['found', 'credentialHash', 'notRevoked'], f =>
      f === 'found'
        ? t('diploma.sec.recorded.notFound', { token })
        : f === 'credentialHash'
          ? t('diploma.sec.recorded.changed')
          : f === 'notRevoked'
            ? t('diploma.sec.recorded.revoked')
            : t('diploma.sec.recorded.ok', { token }),
    ),
    claimed(
      section('graduation', t('diploma.sec.graduation.title'), ['graduation', 'gpa'], f =>
        f === 'graduation'
          ? t('diploma.sec.graduation.fail')
          : f === 'gpa'
            ? t('diploma.sec.graduation.gpa')
            : t('diploma.sec.graduation.ok', {
                semester: semesterLabel(subject.elise.semesterId, locale),
                gpa: gpaLabel(subject.achieved.gpa, locale),
              }),
      ),
      t('diploma.sec.graduation.unverified'),
    ),
    section('sources', t('diploma.sec.sources.title'), ['sources', 'sourcesCurrent'], (f, w) => {
      const count = subject.elise.sources.length
      return f ? t('diploma.sec.sources.fail') : w ? t('diploma.sec.sources.warn', { count }) : t('diploma.sec.sources.ok', { count })
    }),
    // only what the chain says: the wallet holding the token. Never a name or any other field from the link; the
    // wallet's identity (DID) itself goes to the technical details.
    withDetail(
      section('holder', t('diploma.sec.holder.title'), ['holder'], f => (f ? t('diploma.sec.holder.fail') : t('diploma.sec.holder.ok'))),
      t('diploma.sec.holder.detail', { id: subject.id }),
    ),
    claimed(
      section('disclosures', t('diploma.sec.disclosures.title'), ['disclosures'], f =>
        f
          ? t('diploma.sec.disclosures.fail')
          : r.disclosures.length
            ? t('diploma.sec.disclosures.ok', { count: r.disclosures.length })
            : t('diploma.sec.disclosures.none'),
      ),
      r.disclosures.length ? t('diploma.sec.disclosures.unverified') : null,
    ),
  ]
  if (!notFound) {
    const a = anchoredSection(get('anchored'), anchored, t)
    const sealed = get('sealed')
    sections.push(sealed ? { ...a, details: [...a.details, sealed.detail] } : a)
  }
  return sections
}

function anchoredSection(check: DiplomaVerification['checks'][number] | undefined, a: AnchoredInput, t: T): Section {
  const base = { key: 'anchored' as const, title: t('diploma.sec.anchored.title'), details: check ? [check.detail] : [] }
  const block = (n: bigint) => ({
    ...base,
    details: [...base.details, t('diploma.sec.anchored.block', { block: String(n) })],
  })
  if (a.state === 'checking') return { ...base, mark: 'pending', text: t('diploma.sec.anchored.checking') }
  if (a.state === 'unavailable') return { ...base, mark: 'warn', text: t('diploma.sec.anchored.unavailable', { reason: a.reason }) }
  if (BigInt(a.credentialHash) === 0n)
    return {
      ...block(a.blockNumber),
      mark: 'warn',
      title: t('diploma.sec.anchored.notYet.title'),
      text: t('diploma.sec.anchored.notYet'),
    }
  if (check?.status === 'ok')
    return {
      ...block(a.blockNumber),
      mark: 'ok',
      title: t('diploma.sec.anchored.ok.title'),
      text: t('diploma.sec.anchored.ok'),
    }
  return {
    ...block(a.blockNumber),
    mark: 'fail',
    title: t('diploma.sec.anchored.fail.title'),
    text: t('diploma.sec.anchored.fail'),
  }
}

export type Verdict = { tone: 'ok' | 'warn' | 'fail'; title: string; subtitle: string }

/**
 * The headline. Green only when every check passed AND the token is proven at the block anchored on the public chain;
 * a diploma that passes against the consortium RPC alone (proof pending, unavailable, or newer than the last anchor)
 * reads "Verified — awaiting anchor" in the warning colour.
 */
export function diplomaVerdict(r: DiplomaVerification, sections: Section[], locale: Locale = 'en'): Verdict {
  const t = createT(locale)
  const notes = sections.filter(s => s.mark === 'warn' && s.key !== 'anchored').length
  const pending = sections.some(s => s.mark === 'pending')
  if (r.outcome === 'notFound')
    return { tone: 'fail', title: t('diploma.verdict.notFound.title'), subtitle: t('diploma.verdict.notFound.sub') }
  if (r.outcome === 'revoked')
    return { tone: 'fail', title: t('diploma.verdict.revoked.title'), subtitle: t('diploma.verdict.revoked.sub') }
  if (r.outcome === 'invalid')
    return { tone: 'fail', title: t('diploma.verdict.invalid.title'), subtitle: t('diploma.verdict.invalid.sub') }
  if (pending) return { tone: 'warn', title: t('verdict.provisional.title'), subtitle: t('diploma.verdict.valid.pending') }
  if (r.outcome === 'provisional')
    return {
      tone: 'warn',
      title: t('verdict.provisional.title'),
      subtitle: provisionalSubtitle(r.trail, t('diploma.verdict.provisional.sub'), locale),
    }
  return {
    tone: 'ok',
    title: t('diploma.verdict.valid.title'),
    subtitle: notes
      ? t(notes === 1 ? 'diploma.verdict.valid.notes.one' : 'diploma.verdict.valid.notes.other', { count: notes })
      : t('diploma.verdict.valid.all'),
  }
}

/** The title of a grade check in `locale`. */
export const gradeCheckTitle = (id: GradeCheckId, locale: Locale = 'en') => createT(locale)(`grade.check.${id}`)

/**
 * A grade's headline: green only when it matches the verified report AND that report is proven at the block anchored on
 * the public chain; a match the anchored block does not back yet reads "Verified — awaiting anchor".
 */
export function gradeVerdict(
  r: GradeOutcome | Pick<GradeVerification, 'outcome' | 'provisional' | 'trail'>,
  locale: Locale = 'en',
): Verdict {
  const t = createT(locale)
  const outcome = typeof r === 'string' ? r : r.outcome
  if (typeof r !== 'string' && r.outcome === 'valid' && r.provisional)
    return {
      tone: 'warn',
      title: t('verdict.provisional.title'),
      subtitle: provisionalSubtitle(r.trail, t('grade.verdict.provisional.sub'), locale),
    }
  if (outcome === 'invalid') return { tone: 'fail', title: t('grade.verdict.invalid.title'), subtitle: t('grade.verdict.invalid.sub') }
  const key = outcome === 'valid' || outcome === 'revised' || outcome === 'reported' ? outcome : 'unknown'
  return {
    tone: key === 'valid' ? 'ok' : 'fail',
    title: t(`grade.verdict.${key}.title`),
    subtitle: t(`grade.verdict.${key}.sub`),
  }
}
