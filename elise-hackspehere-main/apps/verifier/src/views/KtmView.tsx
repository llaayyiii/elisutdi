import {
  type CardField,
  type CardOutcome,
  type CardPackage,
  type CardVerification,
  credentialErrorText,
  decodeCardPackage,
  photoMatches,
} from '@elise/credentials'
import { CARD_STATE, termLabel } from '@elise/credentials/labels'
import { useEffect, useRef, useState } from 'react'
import type { ConfigState } from '../App.tsx'
import { ExplainPanel } from '../explain-panel.tsx'
import { HolderPanel } from '../holder-panel.tsx'
import { useI18n } from '../i18n.tsx'
import { checkCard, sha256OfFile } from '../lib/chain.ts'
import { programLabel } from '../lib/config.ts'
import { cardFacts } from '../lib/explain-facts.ts'
import { dateLabel, semesterLabel } from '../lib/format.ts'
import { type HolderState, howChecked, provisionalSubtitle } from '../lib/how.ts'
import type { Locale, T } from '../lib/i18n.ts'
import { academicStatusLabel } from '../lib/ktm.ts'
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
  | { step: 'done'; pkg: CardPackage; result: CardVerification & { anchoredBlock: bigint | null } }
)

/** The status pill: the glossary word for the on-chain state, or FORGED; `code` stays the same in every language. */
function badge(outcome: CardOutcome, t: T, locale: Locale): { code: string; label: string; tone: 'ok' | 'warn' | 'fail' } {
  switch (outcome) {
    case 'aktif':
      return { code: 'AKTIF', label: termLabel(CARD_STATE.AKTIF, locale).toUpperCase(), tone: 'ok' }
    case 'kedaluwarsa':
      return { code: 'KEDALUWARSA', label: termLabel(CARD_STATE.KEDALUWARSA, locale).toUpperCase(), tone: 'warn' }
    case 'dicabut':
      return { code: 'DICABUT', label: termLabel(CARD_STATE.DICABUT, locale).toUpperCase(), tone: 'fail' }
    case 'digantikan':
      return { code: 'DIGANTIKAN', label: termLabel(CARD_STATE.DIGANTIKAN, locale).toUpperCase(), tone: 'warn' }
    case 'palsu':
      return { code: 'PALSU', label: t('ktm.badge.forged'), tone: 'fail' }
    default:
      return { code: 'TIDAK TERCATAT', label: termLabel(CARD_STATE.TIDAK_ADA, locale).toUpperCase(), tone: 'fail' }
  }
}

function verdict(
  r: CardVerification,
  issuer: string,
  t: T,
  locale: Locale,
): { tone: 'ok' | 'warn' | 'fail'; title: string; subtitle: string } {
  const date = dateLabel(r.card?.validUntil ?? 0, false, locale)
  switch (r.outcome) {
    case 'aktif':
      // green only once the card is proven at the block anchored on the public chain
      return r.provisional
        ? {
            tone: 'warn',
            title: t('verdict.provisional.title'),
            subtitle: provisionalSubtitle(r.trail, t('ktm.verdict.provisional.sub', { issuer, date }), locale),
          }
        : { tone: 'ok', title: t('ktm.verdict.aktif.title'), subtitle: t('ktm.verdict.aktif.sub', { issuer, date }) }
    case 'kedaluwarsa':
      return { tone: 'warn', title: t('ktm.verdict.kedaluwarsa.title'), subtitle: t('ktm.verdict.kedaluwarsa.sub', { date }) }
    case 'dicabut':
      return { tone: 'fail', title: t('ktm.verdict.dicabut.title'), subtitle: t('ktm.verdict.dicabut.sub') }
    case 'digantikan':
      return {
        tone: 'warn',
        title: t('ktm.verdict.digantikan.title'),
        subtitle: t('ktm.verdict.digantikan.sub', { id: String(r.card?.replacedBy ?? '') }),
      }
    case 'palsu':
      return { tone: 'fail', title: t('ktm.verdict.palsu.title'), subtitle: t('ktm.verdict.palsu.sub') }
    default:
      return { tone: 'fail', title: t('ktm.verdict.notFound.title'), subtitle: t('ktm.verdict.notFound.sub') }
  }
}

export function KtmView({ root, fragment, config }: { root: string; fragment: string; config: ConfigState }) {
  const { t, locale } = useI18n()
  const [state, setState] = useState<State | null>(null)
  const [holderState, setHolderState] = useState<{ fragment: string; state: HolderState } | null>(null)

  useEffect(() => {
    if (!fragment || config.state === 'loading') return
    let live = true
    const set = (s: State) => live && setState(s)
    let pkg: CardPackage
    try {
      pkg = decodeCardPackage(fragment)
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
    checkCard(config.config, pkg, locale)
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
          eyebrow={t('ktm.intro.eyebrow')}
          title={t('ktm.intro.title')}
          lead={t('ktm.intro.lead')}
          checks={([1, 2, 3, 4] as const).map(i => [t(`ktm.intro.${i}.title`), t(`ktm.intro.${i}.text`)] as [string, string])}
        />
        <div className="card card-pad">
          <PasteForm root={root} />
        </div>
      </div>
    )

  const current = state?.fragment === fragment ? state : null
  if (!current || current.step === 'busy') return <Loading label={t('ktm.loading')} />
  if (current.step === 'error')
    return (
      <ErrorCard
        title={current.title}
        message={current.message}
        action={
          <button type="button" className="btn" onClick={clearFragment}>
            {t('ktm.again')}
          </button>
        }
      />
    )

  const { pkg, result } = current
  const cfg = config.state === 'ready' ? config.config : { programs: [] }
  const program = result.card ? programLabel(cfg, result.card.programId, locale) : '-'
  const issuer = pkg.issuerName || program
  const v = verdict(result, issuer, t, locale)
  const pill = badge(result.outcome, t, locale)
  const shown = result.revealed.filter(f => f.field !== 'foto')
  const photoShared = result.revealed.some(f => f.field === 'foto')
  const status = (id: string) => result.checks.find(c => c.id === id)?.status ?? null
  const worst = (...xs: (string | null)[]) =>
    xs.includes('fail') ? 'fail' : xs.includes('warn') ? 'warn' : xs.some(Boolean) ? 'ok' : undefined
  // a card proven at the anchored block whose later renewal is not copied yet still counts as proven there
  const anchoredMark = status('anchored') === 'warn' && result.outcome === 'aktif' && !result.provisional ? 'ok' : status('anchored')
  // the holder the checks proved: the card's holder, which the anchored (or sealed) copy of the card must equal
  const cards = config.state === 'ready' ? config.config.cards : null
  const holder = result.outcome === 'aktif' && result.authentic && result.card ? result.card.holder : null
  const holderNow: HolderState = holderState?.fragment === fragment ? holderState.state : { state: 'linkOnly' }
  const steps = howChecked(
    {
      kind: 'ktm',
      trail: result.trail,
      anchored: anchoredMark,
      signature: worst(status('integrity'), status('issuer')),
      publicName: config.state === 'ready' ? config.config.publicName : null,
      ...(holder ? { holder: holderNow } : {}),
    },
    locale,
  )
  return (
    <div className="stack" data-phase="final" data-outcome={result.outcome} data-provisional={result.provisional ? 'true' : 'false'}>
      <article className="card">
        <VerdictBanner tone={v.tone} title={v.title} subtitle={v.subtitle}>
          <p className="ktm-badge-row">
            <span className={`pill pill-${pill.tone}`} data-card-status={pill.code}>
              {pill.label}
            </span>
            {result.authentic && <span className="pill pill-ok">{t('ktm.badge.genuine')}</span>}
          </p>
        </VerdictBanner>
        <div className="card-pad">
          <dl className="kv" data-ktm-fields>
            <dt>{t('ktm.field.issuer')}</dt>
            <dd>{issuer}</dd>
            {result.card && (
              <>
                <dt>{t('ktm.field.program')}</dt>
                <dd>{program}</dd>
              </>
            )}
            <dt>{t('ktm.field.academic')}</dt>
            <dd data-academic-status>{academicStatusLabel(result.outcome, pkg.status, locale)}</dd>
            {result.card && (
              <>
                <dt>{t('ktm.field.validUntil')}</dt>
                <dd>{dateLabel(result.card.validUntil, false, locale)}</dd>
                <dt>{t('ktm.field.basis')}</dt>
                <dd>{semesterLabel(result.card.semesterId, locale)}</dd>
              </>
            )}
            {shown.map(f => (
              <div key={f.field} style={{ display: 'contents' }}>
                <dt>{f.label}</dt>
                <dd data-field={f.field}>{f.value}</dd>
              </div>
            ))}
          </dl>
          {result.hidden.length > 0 && (
            <p className="muted small" data-hidden-fields={result.hidden.join(',')}>
              {t('ktm.hidden', { fields: result.hidden.map(f => fieldName(f, t)).join(', ') })}
            </p>
          )}
        </div>
        {result.authentic && <PhotoMatch pkg={pkg} shared={photoShared} />}
        <ul className="checks">
          {result.checks.map(c => (
            <CheckItem key={c.id} id={c.id} mark={c.status} title={t(`ktm.check.${c.id}`)} details={c.tech ? [c.tech] : undefined}>
              {c.detail}.
            </CheckItem>
          ))}
        </ul>
        {result.outcome !== 'tidak-ditemukan' && <HowChecked steps={steps} />}
        {config.state === 'ready' && result.anchoredBlock !== null && <PublicAnchorNote cfg={config.config} block={result.anchoredBlock} />}
      </article>
      {config.state === 'ready' && cards && holder && (
        <HolderPanel
          key={fragment}
          kind="ktm"
          chainId={config.config.consortiumChainId}
          contract={cards}
          credentialId={pkg.cardId}
          holder={holder}
          portalUrl={config.config.portalUrl}
          state={holderNow}
          onResult={s => setHolderState({ fragment, state: s })}
        />
      )}
      <ExplainPanel config={config} facts={cardFacts(cfg, result)} />
      <details className="tech">
        <summary>{t('tech.summary')}</summary>
        <dl className="kv">
          <dt>{t('ktm.tech.cardNo')}</dt>
          <dd>#{pkg.cardId}</dd>
          {result.card && (
            <>
              <dt>{t('ktm.tech.fingerprint')}</dt>
              <dd>
                <Hash value={result.card.cardHash} />
              </dd>
              <dt>{t('ktm.tech.issuerKey')}</dt>
              <dd>
                <Hash value={result.card.issuer} />
              </dd>
              <dt>{t('ktm.tech.holderWallet')}</dt>
              <dd>
                <Hash value={result.card.holder} />
              </dd>
              <dt>{t('ktm.tech.issued')}</dt>
              <dd>{dateLabel(result.card.issuedAt, true, locale)}</dd>
            </>
          )}
          {config.state === 'ready' && config.config.cards && (
            <>
              <dt>StudentCardRegistry</dt>
              <dd>
                <Hash value={config.config.cards} />
              </dd>
            </>
          )}
        </dl>
      </details>
      <div className="actions">
        <button type="button" className="btn" onClick={clearFragment}>
          {t('ktm.again')}
        </button>
      </div>
    </div>
  )
}

const fieldName = (f: CardField, t: T) => t(`ktm.fieldName.${f}`)

type Match = { step: 'idle' } | { step: 'busy' } | { step: 'done'; name: string; src: string; ok: boolean }

/** The checker picks the photo file the student gave them; its SHA-256 is compared with the card here, never uploaded. */
function PhotoMatch({ pkg, shared }: { pkg: CardPackage; shared: boolean }) {
  const { t } = useI18n()
  const [match, setMatch] = useState<Match>({ step: 'idle' })
  const input = useRef<HTMLInputElement>(null)
  useEffect(
    () => () => {
      if (match.step === 'done') URL.revokeObjectURL(match.src)
    },
    [match],
  )
  async function check(file: File) {
    setMatch({ step: 'busy' })
    const ok = photoMatches(pkg, await sha256OfFile(file)) === true
    setMatch({ step: 'done', name: file.name, src: URL.createObjectURL(file), ok })
  }
  return (
    <section className="card-pad ktm-photo" aria-label={t('ktm.photo.title')}>
      <h2 className="h3">{t('ktm.photo.title')}</h2>
      {!shared ? (
        <p className="muted small">{t('ktm.photo.notShared')}</p>
      ) : (
        <>
          <p className="muted small">{t('ktm.photo.lead')}</p>
          <div className="ktm-photo-row">
            {match.step === 'done' && <img src={match.src} alt={t('ktm.photo.alt', { name: match.name })} className="ktm-photo-img" />}
            <div className="ktm-photo-body">
              {match.step === 'done' && (
                <p className={`pill ${match.ok ? 'pill-ok' : 'pill-fail'}`} data-photo-match={match.ok ? 'cocok' : 'beda'}>
                  {match.ok ? t('ktm.photo.ok') : t('ktm.photo.bad')}
                </p>
              )}
              <label className="btn">
                {match.step === 'busy' ? t('ktm.photo.busy') : match.step === 'done' ? t('ktm.photo.again') : t('ktm.photo.pick')}
                <input
                  ref={input}
                  type="file"
                  accept="image/*"
                  className="sr-only"
                  data-testid="photo-input"
                  onChange={e => {
                    const f = e.target.files?.[0]
                    if (f) void check(f)
                    if (input.current) input.current.value = ''
                  }}
                />
              </label>
            </div>
          </div>
        </>
      )}
    </section>
  )
}
