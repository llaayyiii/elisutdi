import {
  credentialErrorText,
  decodeKwitansi,
  type KwitansiOutcome,
  type KwitansiPackage,
  type KwitansiVerification,
  programIdOfCode,
} from '@elise/credentials'
import { useEffect, useState } from 'react'
import type { ConfigState } from '../App.tsx'
import { ExplainPanel } from '../explain-panel.tsx'
import { useI18n } from '../i18n.tsx'
import { checkKwitansi } from '../lib/chain.ts'
import { programLabel } from '../lib/config.ts'
import { kwitansiFacts } from '../lib/explain-facts.ts'
import { dateLabel, rupiahLabel, semesterLabel } from '../lib/format.ts'
import { howChecked, provisionalSubtitle } from '../lib/how.ts'
import type { Locale, T } from '../lib/i18n.ts'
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
  | { step: 'done'; pkg: KwitansiPackage; result: KwitansiVerification }
)

const FEES = ['UKT', 'SPI_IPI', 'WISUDA', 'KKN', 'DENDA', 'LAINNYA'] as const
const feeLabel = (fee: string, t: T) => ((FEES as readonly string[]).includes(fee) ? t(`kw.fee.${fee as (typeof FEES)[number]}`) : fee)

function verdict(
  pkg: KwitansiPackage,
  r: Pick<KwitansiVerification, 'outcome' | 'provisional' | 'trail'>,
  t: T,
  locale: Locale,
): { tone: 'ok' | 'warn' | 'fail'; title: string; subtitle: string } {
  const what = t(`kw.what.${pkg.kind}`)
  const outcome: KwitansiOutcome = r.outcome
  switch (outcome) {
    case 'valid':
      // green only once the record is proven at the block anchored on the public chain
      return r.provisional
        ? {
            tone: 'warn',
            title: t('verdict.provisional.title'),
            subtitle: provisionalSubtitle(r.trail, t('kw.verdict.provisional.sub'), locale),
          }
        : { tone: 'ok', title: t('kw.verdict.valid.title', { what }), subtitle: t(`kw.verdict.valid.${pkg.kind}`) }
    case 'invalid':
      return { tone: 'fail', title: t('kw.verdict.invalid.title', { what }), subtitle: t('kw.verdict.invalid.sub') }
    case 'unbooked':
      return { tone: 'warn', title: t('kw.verdict.unbooked.title'), subtitle: t('kw.verdict.unbooked.sub') }
    case 'pending':
      return { tone: 'warn', title: t('kw.verdict.pending.title', { what }), subtitle: t('kw.verdict.pending.sub') }
    case 'disputed':
      return { tone: 'warn', title: t('kw.verdict.disputed.title', { what }), subtitle: t('kw.verdict.disputed.sub') }
    default:
      return { tone: 'fail', title: t('kw.verdict.unknown.title', { what }), subtitle: t('kw.verdict.unknown.sub') }
  }
}

export function KwitansiView({ root, fragment, config }: { root: string; fragment: string; config: ConfigState }) {
  const { t, locale } = useI18n()
  const [state, setState] = useState<State | null>(null)

  useEffect(() => {
    if (!fragment || config.state === 'loading') return
    let live = true
    const set = (s: State) => live && setState(s)
    let pkg: KwitansiPackage
    try {
      pkg = decodeKwitansi(fragment)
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
    checkKwitansi(config.config, pkg, locale)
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
          eyebrow={t('kw.intro.eyebrow')}
          title={t('kw.intro.title')}
          lead={t('kw.intro.lead')}
          checks={([1, 2, 3] as const).map(i => [t(`kw.intro.${i}.title`), t(`kw.intro.${i}.text`)] as [string, string])}
        />
        <div className="card card-pad">
          <PasteForm root={root} />
        </div>
      </div>
    )

  const current = state?.fragment === fragment ? state : null
  if (!current || current.step === 'busy') return <Loading label={t('kw.loading')} />
  if (current.step === 'error')
    return (
      <ErrorCard
        title={current.title}
        message={current.message}
        action={
          <button type="button" className="btn" onClick={clearFragment}>
            {t('kw.again')}
          </button>
        }
      />
    )

  const { pkg, result } = current
  const v = verdict(pkg, result, t, locale)
  const ready = config.state === 'ready' ? config.config : null
  const cfg = ready ?? { programs: [] }
  const status = (id: string) => result.checks.find(c => c.id === id)?.status ?? null
  const steps = howChecked(
    {
      kind: 'kwitansi',
      trail: result.trail,
      anchored: status('anchored'),
      hashes: result.outcome === 'unknown' ? 'fail' : 'ok',
      publicName: ready?.publicName ?? null,
    },
    locale,
  )
  const anchoredBlock = status('anchored') === 'ok' && result.trail.anchored?.state === 'proven' ? result.trail.anchored.blockNumber : null
  const rupiah = (n: number) => rupiahLabel(n, locale)
  const who = (nim: string) => `${pkg.name ? `${pkg.name} · ` : ''}${t('kw.nim', { nim })}`
  const rows: [string, string][] =
    pkg.kind === 'dana'
      ? [
          [t('kw.row.fund'), pkg.fund.fundName],
          ...(pkg.fund.funder ? ([[t('kw.row.funder'), pkg.fund.funder]] as [string, string][]) : []),
          [t('kw.row.recipient'), who(pkg.fund.nim)],
          [t('kw.row.semester'), semesterLabel(pkg.fund.semesterId, locale)],
          [t('kw.row.amount'), rupiah(pkg.fund.amount)],
        ]
      : [
          [t('kw.row.program'), programLabel(cfg, programIdOfCode(pkg.payment.program), locale)],
          [t('kw.row.payer'), who(pkg.payment.nim)],
          [t('kw.row.payment'), `${feeLabel(pkg.payment.feeType, t)} ${semesterLabel(pkg.payment.semester, locale)}`],
          [t('kw.row.paidBy'), pkg.payment.payer === 'KIP' ? t('kw.paidBy.kip') : t('kw.paidBy.student')],
          [t('kw.row.amount'), rupiah(pkg.payment.amount)],
          [t('kw.row.paidAt'), dateLabel(pkg.payment.paidAt, true, locale)],
          ...(pkg.kind === 'refund'
            ? ([
                [t('kw.row.refund'), rupiah(pkg.refund.amount)],
                [t('kw.row.refundAt'), dateLabel(pkg.refund.at, true, locale)],
              ] as [string, string][])
            : []),
        ]
  return (
    <div className="stack" data-phase="final" data-outcome={result.outcome} data-provisional={result.provisional ? 'true' : 'false'}>
      <article className="card">
        <VerdictBanner tone={v.tone} title={v.title} subtitle={v.subtitle} />
        <div className="card-pad">
          <dl className="kv">
            {rows.map(([k, val]) => (
              <div key={k} style={{ display: 'contents' }}>
                <dt>{k}</dt>
                <dd>{val}</dd>
              </div>
            ))}
          </dl>
          {pkg.name && <p className="muted small">{t('kw.nameNote')}</p>}
        </div>
        <ul className="checks">
          {result.checks.map(c => (
            <CheckItem key={c.id} id={c.id} mark={c.status} title={t(`kw.check.${c.id}`)} details={c.tech ? [c.tech] : undefined}>
              {c.detail}
              {c.at ? ` (${dateLabel(c.at, true, locale)})` : ''}.
            </CheckItem>
          ))}
        </ul>
        <HowChecked steps={steps} />
        {ready && anchoredBlock !== null && <PublicAnchorNote cfg={ready} block={anchoredBlock} />}
      </article>
      <ExplainPanel config={config} facts={kwitansiFacts(cfg, pkg, result)} />
      <details className="tech">
        <summary>{t('tech.summary')}</summary>
        <dl className="kv">
          <dt>{pkg.kind === 'dana' ? t('kw.tech.nimHash') : t('kw.tech.receipt')}</dt>
          <dd>
            <Hash value={result.key} />
          </dd>
          {config.state === 'ready' && (
            <>
              <dt>{pkg.kind === 'dana' ? 'EducationFund' : 'PaymentLedger'}</dt>
              <dd>
                <Hash value={(pkg.kind === 'dana' ? config.config.fund : config.config.payments) ?? '-'} />
              </dd>
            </>
          )}
        </dl>
      </details>
      <div className="actions">
        <button type="button" className="btn" onClick={clearFragment}>
          {t('kw.again')}
        </button>
      </div>
    </div>
  )
}
