import {
  addressOfDid,
  credentialErrorText,
  type DiplomaPackage,
  type DiplomaVerification,
  decodeDiplomaPackage,
  type SharedDiploma,
  vcHash,
} from '@elise/credentials'
import { useEffect, useState } from 'react'
import type { ConfigState } from '../App.tsx'
import { ExplainPanel } from '../explain-panel.tsx'
import { HolderPanel } from '../holder-panel.tsx'
import { useI18n } from '../i18n.tsx'
import { checkDiploma, proveDiploma } from '../lib/chain.ts'
import { findProgram } from '../lib/config.ts'
import { type AnchoredInput, diplomaClaimsVerified, diplomaSections, diplomaVerdict } from '../lib/explain.ts'
import { diplomaFacts } from '../lib/explain-facts.ts'
import { dateLabel, gpaLabel, scoreLabel, semesterLabel } from '../lib/format.ts'
import { type HolderState, howChecked } from '../lib/how.ts'
import {
  CheckItem,
  clearFragment,
  ErrorCard,
  Hash,
  HowChecked,
  Intro,
  Loading,
  MarkIcon,
  PasteForm,
  PublicAnchorNote,
  VerdictBanner,
} from '../ui.tsx'

type Done = { step: 'done'; pkg: DiplomaPackage; result: DiplomaVerification; anchored: AnchoredInput }
type State = { fragment: string } & ({ step: 'busy' } | { step: 'error'; title: string; message: string } | Done)

export function DiplomaView({ root, fragment, config }: { root: string; fragment: string; config: ConfigState }) {
  const { t, locale } = useI18n()
  const [state, setState] = useState<State | null>(null)

  useEffect(() => {
    if (!fragment || config.state === 'loading') return
    let live = true
    const set = (s: State) => live && setState(s)
    let shared: SharedDiploma
    try {
      shared = decodeDiplomaPackage(fragment)
    } catch (e) {
      set({
        fragment,
        step: 'error',
        title: t('error.unreadable.title'),
        message: t('error.unreadable.message', { message: credentialErrorText((e as Error).message, locale) }),
      })
      return
    }
    if (config.state === 'error') {
      set({ fragment, step: 'error', title: t('error.config.title'), message: config.message })
      return
    }
    const cfg = config.config
    set({ fragment, step: 'busy' })
    ;(async () => {
      const phase1 = await checkDiploma(cfg, shared, locale)
      const { pkg } = phase1
      set({ fragment, step: 'done', pkg, result: phase1.result, anchored: { state: 'checking' } })
      if (!phase1.reads.credential) return
      const { proven, result } = await proveDiploma(cfg, phase1, locale)
      set({ fragment, step: 'done', pkg, result, anchored: proven })
    })().catch(e => set({ fragment, step: 'error', title: t('error.check.title'), message: (e as Error).message }))
    return () => {
      live = false
    }
  }, [fragment, config, locale, t])

  if (!fragment)
    return (
      <div className="stack">
        <Intro
          eyebrow={t('diploma.intro.eyebrow')}
          title={t('diploma.intro.title')}
          lead={t('diploma.intro.lead')}
          checks={([1, 2, 3, 4] as const).map(i => [t(`diploma.intro.${i}.title`), t(`diploma.intro.${i}.text`)] as [string, string])}
        />
        <div className="card card-pad">
          <PasteForm root={root} />
        </div>
      </div>
    )

  const current = state?.fragment === fragment ? state : null
  if (!current || current.step === 'busy') return <Loading label={t('diploma.loading')} />
  if (current.step === 'error')
    return (
      <ErrorCard
        title={current.title}
        message={current.message}
        action={
          <button type="button" className="btn" onClick={clearFragment}>
            {t('diploma.again')}
          </button>
        }
      />
    )
  return <DiplomaResult key={current.fragment} done={current} config={config} />
}

function DiplomaResult({ done, config }: { done: Done; config: ConfigState }) {
  const { t, locale } = useI18n()
  const { pkg, result, anchored } = done
  const cfg = config.state === 'ready' ? config.config : null
  const [holderState, setHolderState] = useState<HolderState>({ state: 'linkOnly' })
  const s = pkg.vc.credentialSubject
  const program = cfg ? findProgram(cfg, s.elise.programId) : undefined
  const sections = diplomaSections(pkg, result, anchored, program?.campus, locale)
  const verdict = diplomaVerdict(result, sections, locale)
  const final = anchored.state !== 'checking' || result.checks.some(c => c.id === 'found' && c.status === 'fail')
  const courses = pkg.disclosures.map((d, i) => ({ d, r: result.disclosures[i] }))
  // the name, title, GPA and course titles come from the link; they are facts only when the signed content checks out
  const verified = diplomaClaimsVerified(result)
  const status = (id: string) => result.checks.find(c => c.id === id)?.status ?? null
  const worst = (...xs: (string | null)[]) =>
    xs.includes('fail') ? 'fail' : xs.includes('warn') ? 'warn' : xs.some(Boolean) ? 'ok' : undefined
  const steps = howChecked(
    {
      kind: 'ijazah',
      trail: anchored.state === 'checking' ? null : result.trail,
      anchored: status('anchored'),
      signature: worst(status('issuer')),
      merkle: worst(status('sources'), status('disclosures')),
      publicName: cfg?.publicName ?? null,
      ...(final && result.valid ? { holder: holderState } : {}),
    },
    locale,
  )
  const anchoredOk = status('anchored') === 'ok' && anchored.state === 'proven'
  // the holder the checks proved: the VC's subject, which the token's owner (live, anchored and sealed) must equal
  const holder = final && result.valid ? addressOfDid(s.id) : null

  return (
    <div className="stack" data-phase={final ? 'final' : 'checking'} data-outcome={result.outcome}>
      <article className="card">
        <VerdictBanner tone={verdict.tone} title={verdict.title} subtitle={verdict.subtitle} />
        <div className="card-pad diploma-head" data-claims={verified ? 'verified' : 'unverified'}>
          <div>
            <p className="muted small">
              {program ? `${program.campus} · ${program.prodi}` : verified ? s.achieved.awardingBody : t('diploma.unknownProgram')}
              {verified && ` · ${t('diploma.graduated', { semester: semesterLabel(s.achieved.semesterId, locale) })}`}
            </p>
            {verified ? (
              <>
                <p className="holder-name">{s.name}</p>
                <p className="muted">{s.achieved.title}</p>
              </>
            ) : (
              <>
                <p>
                  <span className="pill pill-fail" data-unverified>
                    {t('diploma.unverified')}
                  </span>
                </p>
                <p className="muted small">{t('diploma.unverifiedLead')}</p>
                <p className="muted">
                  {t('diploma.writtenName')} <s>{s.name}</s> {t('diploma.notVerifiedParen')}
                </p>
                <p className="muted small">
                  {t('diploma.writtenTitle', { title: s.achieved.title, gpa: gpaLabel(s.achieved.gpa, locale) })}
                </p>
              </>
            )}
          </div>
          {verified && (
            <div className="gpa">
              <span className="gpa-value">{gpaLabel(s.achieved.gpa, locale)}</span>
              <span className="muted small mono">
                {t('diploma.gpaMeta', { credits: s.achieved.credits, courses: s.achieved.courseCount })}
              </span>
            </div>
          )}
        </div>
        <ul className="checks">
          {sections.map(sec => (
            <CheckItem key={sec.key} id={sec.key} mark={sec.mark} title={sec.title} details={sec.details}>
              {sec.text}
            </CheckItem>
          ))}
        </ul>
        {!result.checks.some(c => c.id === 'found' && c.status === 'fail') && <HowChecked steps={steps} />}
        {cfg && anchoredOk && anchored.state === 'proven' && <PublicAnchorNote cfg={cfg} block={anchored.blockNumber} />}
      </article>

      {cfg && holder && (
        <HolderPanel
          kind="ijazah"
          chainId={cfg.consortiumChainId}
          contract={cfg.sbt}
          credentialId={pkg.tokenId}
          holder={holder}
          portalUrl={cfg.portalUrl}
          state={holderState}
          onResult={setHolderState}
        />
      )}

      <section className="card card-pad">
        <h2 className="h3">{t('diploma.courses.title')}</h2>
        <p className="muted small">
          {!verified
            ? t('diploma.courses.unverified')
            : courses.length
              ? t('diploma.courses.some', { shown: courses.length, total: s.achieved.courseCount })
              : t('diploma.courses.none', { total: s.achieved.courseCount })}
        </p>
        {courses.length > 0 && (
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th scope="col">
                    <span className="sr-only">{t('diploma.col.status')}</span>
                  </th>
                  <th scope="col">{t('diploma.col.course')}</th>
                  <th scope="col" className="col-sem">
                    {t('diploma.col.semester')}
                  </th>
                  <th scope="col" className="num">
                    {t('diploma.col.credits')}
                  </th>
                  <th scope="col" className="num">
                    {t('diploma.col.grade')}
                  </th>
                </tr>
              </thead>
              <tbody>
                {courses.map(({ d, r }) => (
                  <tr key={`${d.semesterId}:${d.record.courseCode}`} data-course={d.record.courseCode} data-ok={r?.ok ? 'true' : 'false'}>
                    <td>
                      <MarkIcon mark={!r?.ok ? 'fail' : verified ? 'ok' : 'warn'} />
                    </td>
                    <td>
                      <span className="course-name">{d.title}</span>
                      <span className="mono muted small">{d.record.courseCode}</span>
                      <span className="course-sem muted small">{semesterLabel(d.semesterId, locale)}</span>
                      {r && !r.ok && <span className="bad small">{r.reason}</span>}
                    </td>
                    <td className="small col-sem">{semesterLabel(d.semesterId, locale)}</td>
                    <td className="num mono">{d.record.credits}</td>
                    <td className="num">
                      <strong>{d.record.letterGrade}</strong>{' '}
                      <span className="muted small mono">{scoreLabel(d.record.scoreX100, locale)}</span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {result.hiddenCourses > 0 && (
          <p className="hidden-note" data-hidden={result.hiddenCourses}>
            {t(result.hiddenCourses === 1 ? 'diploma.hidden.one' : 'diploma.hidden.other', { count: result.hiddenCourses })}
          </p>
        )}
      </section>

      {final && <ExplainPanel config={config} facts={diplomaFacts(cfg ?? { programs: [] }, pkg, result, anchored)} />}
      <details className="tech">
        <summary>{t('tech.summary')}</summary>
        <dl className="kv">
          <dt>{t('diploma.tech.token')}</dt>
          <dd className="mono">#{pkg.tokenId}</dd>
          <dt>{t('diploma.tech.issued')}</dt>
          <dd>{dateLabel(pkg.vc.validFrom, true, locale)}</dd>
          <dt>{t('diploma.tech.vcHash')}</dt>
          <dd>
            <Hash value={vcHash(pkg.vc)} />
          </dd>
          <dt>{t('diploma.tech.issuer')}</dt>
          <dd className="mono wrap">{pkg.vc.issuer.id}</dd>
          <dt>{t('diploma.tech.holder')}</dt>
          <dd className="mono wrap">{s.id}</dd>
          <dt>{t('diploma.tech.root')}</dt>
          <dd>
            <Hash value={s.elise.sourceRoot} />
          </dd>
          {anchored.state === 'proven' && (
            <>
              <dt>{t('diploma.tech.anchoredBlock')}</dt>
              <dd className="mono">
                #{String(anchored.blockNumber)} <Hash value={anchored.blockHash} />
              </dd>
            </>
          )}
          {cfg && (
            <>
              <dt>DiplomaSBT</dt>
              <dd>
                <Hash value={cfg.sbt} />
              </dd>
              <dt>AnchorRegistry</dt>
              <dd>
                <Hash value={cfg.anchorRegistry} />
              </dd>
            </>
          )}
        </dl>
      </details>
      <div className="actions">
        <button type="button" className="btn" onClick={clearFragment}>
          {t('diploma.again')}
        </button>
      </div>
    </div>
  )
}
