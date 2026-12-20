import { credentialErrorText, decodeGradePackage, type GradePackage, type GradeVerification } from '@elise/credentials'
import { REPORT_STATUS, termLabel } from '@elise/credentials/labels'
import { useEffect, useState } from 'react'
import type { ConfigState } from '../App.tsx'
import { ExplainPanel } from '../explain-panel.tsx'
import { useI18n } from '../i18n.tsx'
import { checkGrade } from '../lib/chain.ts'
import { programLabel } from '../lib/config.ts'
import { gradeCheckTitle, gradeVerdict } from '../lib/explain.ts'
import { gradeFacts } from '../lib/explain-facts.ts'
import { scoreLabel, semesterLabel } from '../lib/format.ts'
import { howChecked } from '../lib/how.ts'
import {
  CheckItem,
  clearFragment,
  ErrorCard,
  Hash,
  HowChecked,
  Intro,
  Loading,
  PasteForm,
  PublicAnchorNote,
  VerdictBanner,
} from '../ui.tsx'

type State = { fragment: string } & (
  | { step: 'busy' }
  | { step: 'error'; title: string; message: string }
  | { step: 'done'; pkg: GradePackage; result: GradeVerification }
)

const STATUS_TONE = { SELARAS: 'ok', SELISIH: 'warn', MENUNGGU: 'muted' } as const

export function GradeView({ root, fragment, config }: { root: string; fragment: string; config: ConfigState }) {
  const { t, locale } = useI18n()
  const [state, setState] = useState<State | null>(null)

  useEffect(() => {
    if (!fragment || config.state === 'loading') return
    let live = true
    const set = (s: State) => live && setState(s)
    let pkg: GradePackage
    try {
      pkg = decodeGradePackage(fragment)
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
    set({ fragment, step: 'busy' })
    checkGrade(config.config, pkg, locale)
      .then(result => set({ fragment, step: 'done', pkg, result }))
      .catch(e => set({ fragment, step: 'error', title: t('error.check.title'), message: (e as Error).message }))
    return () => {
      live = false
    }
  }, [fragment, config, locale, t])

  if (!fragment)
    return (
      <div className="stack">
        <Intro
          eyebrow={t('grade.intro.eyebrow')}
          title={t('grade.intro.title')}
          lead={t('grade.intro.lead')}
          checks={([1, 2, 3] as const).map(i => [t(`grade.intro.${i}.title`), t(`grade.intro.${i}.text`)] as [string, string])}
        />
        <div className="card card-pad">
          <PasteForm root={root} />
        </div>
      </div>
    )

  const current = state?.fragment === fragment ? state : null
  if (!current || current.step === 'busy') return <Loading label={t('grade.loading')} />
  if (current.step === 'error')
    return (
      <ErrorCard
        title={current.title}
        message={current.message}
        action={
          <button type="button" className="btn" onClick={clearFragment}>
            {t('grade.again')}
          </button>
        }
      />
    )

  const { pkg, result } = current
  const verdict = gradeVerdict(result, locale)
  const ready = config.state === 'ready' ? config.config : null
  const cfg = ready ?? { programs: [] }
  const r = pkg.record
  const status = (id: string) => result.checks.find(c => c.id === id)?.status ?? null
  const steps = howChecked(
    {
      kind: 'nilai',
      trail: result.trail,
      anchored: status('anchored'),
      merkle: status('agreed') ?? undefined,
      publicName: ready?.publicName ?? null,
      // a grade proof carries only a salted NIM hash, no holder address: it stays a bearer proof (docs/features.md)
      holder: { state: 'notApplicable' },
    },
    locale,
  )
  const anchoredBlock = status('anchored') === 'ok' && result.trail.anchored?.state === 'proven' ? result.trail.anchored.blockNumber : null
  return (
    <div className="stack" data-phase="final" data-outcome={result.outcome} data-provisional={result.provisional ? 'true' : 'false'}>
      <article className="card">
        <VerdictBanner tone={verdict.tone} title={verdict.title} subtitle={verdict.subtitle} />
        <div className="card-pad">
          <p className="muted small">
            {programLabel(cfg, pkg.programId, locale)} · {semesterLabel(pkg.semesterId, locale)}
          </p>
          <div className="grade-head">
            <div>
              <p className="course-title">{pkg.title ?? r.courseCode}</p>
              <p className="muted small">
                <span className="mono">{r.courseCode}</span> · {t('grade.credits', { credits: r.credits })}
                {pkg.title && <> · {t('grade.titleFromHolder')}</>}
              </p>
            </div>
            <div className="grade-big">
              <span className="grade-letter">{r.letterGrade}</span>
              <span className="muted small mono">{t('grade.score', { score: scoreLabel(r.scoreX100, locale) })}</span>
            </div>
          </div>
          <p className="status-line">
            {t('grade.status')}{' '}
            <span
              className={`pill pill-${STATUS_TONE[result.status]}`}
              data-status={result.status}
              title={t('grade.statusTip', { code: REPORT_STATUS[result.status].code })}
            >
              {termLabel(REPORT_STATUS[result.status], locale)}
            </span>
          </p>
        </div>
        <ul className="checks">
          {result.checks.map(c => (
            <CheckItem key={c.id} id={c.id} mark={c.status} title={gradeCheckTitle(c.id, locale)} details={c.tech ? [c.tech] : undefined}>
              {c.detail}.
            </CheckItem>
          ))}
        </ul>
        <HowChecked steps={steps} />
        {ready && anchoredBlock !== null && <PublicAnchorNote cfg={ready} block={anchoredBlock} />}
      </article>
      <ExplainPanel config={config} facts={gradeFacts(cfg, pkg.programId, result)} />
      <details className="tech">
        <summary>{t('tech.summary')}</summary>
        <dl className="kv">
          <dt>{t('grade.tech.program')}</dt>
          <dd>
            <Hash value={pkg.programId} />
          </dd>
          <dt>{t('grade.tech.leaf')}</dt>
          <dd>
            <Hash value={result.leaf} />
          </dd>
          <dt>{t('grade.tech.nim')}</dt>
          <dd>
            <Hash value={r.nimHash} />
          </dd>
          <dt>{t('grade.tech.version')}</dt>
          <dd className="mono">{r.version}</dd>
          <dt>{t('grade.tech.proofLength')}</dt>
          <dd className="mono">{t('grade.tech.nodes', { count: pkg.proof.length })}</dd>
          {config.state === 'ready' && (
            <>
              <dt>AcademicAnchor</dt>
              <dd>
                <Hash value={config.config.anchor} />
              </dd>
            </>
          )}
        </dl>
      </details>
      <div className="actions">
        <button type="button" className="btn" onClick={clearFragment}>
          {t('grade.again')}
        </button>
      </div>
    </div>
  )
}
