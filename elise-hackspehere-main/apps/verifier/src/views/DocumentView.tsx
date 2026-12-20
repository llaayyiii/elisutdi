import { documentKindLabel } from '@elise/credentials'
import { type DragEvent, useRef, useState } from 'react'
import type { ConfigState } from '../App.tsx'
import { ExplainPanel } from '../explain-panel.tsx'
import { useI18n } from '../i18n.tsx'
import { checkDocument, type DocumentCheck } from '../lib/chain.ts'
import { programLabel } from '../lib/config.ts'
import { documentFacts } from '../lib/explain-facts.ts'
import { dateLabel, sizeLabel } from '../lib/format.ts'
import { howChecked, provisionalSubtitle } from '../lib/how.ts'
import { CheckItem, ErrorCard, FileIcon, Hash, HowChecked, Intro, Loading, PublicAnchorNote, VerdictBanner, WarnIcon } from '../ui.tsx'

type State =
  | { step: 'idle' }
  | { step: 'busy'; name: string }
  | { step: 'error'; name: string; message: string }
  | { step: 'done'; name: string; size: number; check: DocumentCheck }

export function DocumentView({ config }: { config: ConfigState }) {
  const { t, locale } = useI18n()
  const [state, setState] = useState<State>({ step: 'idle' })
  const [dragging, setDragging] = useState(false)
  const input = useRef<HTMLInputElement>(null)

  async function check(file: File) {
    if (config.state !== 'ready') {
      return setState({
        step: 'error',
        name: file.name,
        message: config.state === 'error' ? config.message : t('doc.notReady'),
      })
    }
    setState({ step: 'busy', name: file.name })
    try {
      setState({ step: 'done', name: file.name, size: file.size, check: await checkDocument(config.config, file, locale) })
    } catch (e) {
      setState({ step: 'error', name: file.name, message: (e as Error).message })
    }
  }

  const reset = () => {
    setState({ step: 'idle' })
    if (input.current) input.current.value = ''
  }

  const onDrop = (e: DragEvent) => {
    e.preventDefault()
    setDragging(false)
    const f = e.dataTransfer.files[0]
    if (f) void check(f)
  }

  return (
    <div className="stack">
      <Intro eyebrow={t('doc.intro.eyebrow')} title={t('doc.intro.title')} lead={t('doc.intro.lead')} checks={[]} />

      {state.step === 'done' ? (
        <DocumentResult state={state} config={config} onReset={reset} />
      ) : state.step === 'error' ? (
        <ErrorCard
          title={t('doc.error.title')}
          message={state.message}
          action={
            <button type="button" className="btn" onClick={reset}>
              {t('doc.error.again')}
            </button>
          }
        />
      ) : (
        <section
          className={`dropzone card${dragging ? ' dragging' : ''}`}
          aria-label={t('doc.drop.label')}
          aria-busy={state.step === 'busy'}
          onDragOver={e => {
            e.preventDefault()
            setDragging(true)
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={onDrop}
        >
          {state.step === 'busy' ? (
            <Loading label={t('doc.busy', { name: state.name })} />
          ) : (
            <>
              <span className="entry-icon">
                <FileIcon />
              </span>
              <p>{t('doc.drop.text')}</p>
              <label className="btn btn-primary">
                {t('doc.pick')}
                <input
                  ref={input}
                  type="file"
                  className="sr-only"
                  data-testid="document-input"
                  onChange={e => {
                    const f = e.target.files?.[0]
                    if (f) void check(f)
                  }}
                />
              </label>
            </>
          )}
        </section>
      )}

      <aside className="note card card-pad">
        <h2 className="h3">{t('doc.note.title')}</h2>
        <p>{t('doc.note.text')}</p>
        <p className="muted">{t('doc.note.recorded')}</p>
      </aside>
    </div>
  )
}

function DocumentResult({ state, config, onReset }: { state: Extract<State, { step: 'done' }>; config: ConfigState; onReset: () => void }) {
  const { t, locale } = useI18n()
  const { assessment: a, sha256 } = state.check
  const ready = config.state === 'ready' ? config.config : null
  const cfg = ready ?? { programs: [] }
  // green only when a valid record is proven at the block anchored on the public chain
  const tone = a.outcome === 'valid' ? (a.multipleClaims || a.provisional ? 'warn' : 'ok') : 'fail'
  const title = a.outcome === 'valid' && a.provisional ? t('verdict.provisional.title') : t(`doc.title.${a.outcome}`)
  const subtitle =
    a.outcome === 'notFound'
      ? t('doc.sub.notFound')
      : a.outcome === 'invalid'
        ? t('doc.sub.invalid')
        : a.multipleClaims
          ? t('doc.sub.multi', { count: new Set(a.records.map(r => r.programId.toLowerCase())).size })
          : a.outcome === 'revoked'
            ? t('doc.sub.revoked')
            : a.provisional
              ? provisionalSubtitle(a.trail, t('doc.sub.provisional'), locale)
              : t('doc.sub.valid')
  const steps = howChecked(
    { kind: 'dokumen', trail: a.trail, anchored: a.anchored?.status ?? null, hashes: 'ok', publicName: ready?.publicName ?? null },
    locale,
  )
  const anchoredBlock = a.anchored?.status === 'ok' && a.trail.anchored?.state === 'proven' ? a.trail.anchored.blockNumber : null
  const proofChecks = [
    ...(a.anchored ? [{ id: 'anchored' as const, ...a.anchored }] : []),
    ...(a.sealed ? [{ id: 'sealed' as const, ...a.sealed }] : []),
  ]
  return (
    <>
      <article className="card" data-phase="final" data-outcome={a.outcome} data-provisional={a.provisional ? 'true' : 'false'}>
        <VerdictBanner tone={tone} title={title} subtitle={subtitle} />
        <div className="card-pad">
          <p className="muted small file-line" title={state.name}>
            {state.name} · {sizeLabel(state.size, locale)}
          </p>
          {a.multipleClaims && (
            <p className="callout callout-warn">
              <WarnIcon />
              <span>{t('doc.multi')}</span>
            </p>
          )}
          {a.records.length > 0 && (
            <ul className="records">
              {a.records.map(r => (
                <li key={r.programId} className="record" data-revoked={r.revoked ? 'true' : 'false'}>
                  <div className="record-head">
                    <span className="record-program">{programLabel(cfg, r.programId, locale)}</span>
                    <span className={`pill ${r.revoked ? 'pill-fail' : 'pill-ok'}`}>{r.revoked ? t('doc.revoked') : t('doc.valid')}</span>
                    {!r.proven && a.outcome !== 'invalid' && (
                      <span className="pill pill-warn" data-awaiting-anchor>
                        {t('doc.awaiting')}
                      </span>
                    )}
                  </div>
                  <dl className="kv kv-compact">
                    <dt>{t('doc.kind')}</dt>
                    <dd>{documentKindLabel(r.kind, locale)}</dd>
                    <dt>{t('doc.recordedAt')}</dt>
                    <dd>{dateLabel(r.recordedAt, true, locale)}</dd>
                  </dl>
                  <details className="check-more">
                    <summary>{t('check.techDetails')}</summary>
                    <dl className="kv kv-compact">
                      <dt>{t('doc.recorder')}</dt>
                      <dd>
                        <Hash value={r.issuer} />
                      </dd>
                      {r.revoked && (
                        <>
                          <dt>{t('doc.reasonHash')}</dt>
                          <dd>
                            <Hash value={r.reasonHash} />
                          </dd>
                        </>
                      )}
                    </dl>
                  </details>
                </li>
              ))}
            </ul>
          )}
          <details className="tech">
            <summary>{t('tech.summary')}</summary>
            <p className="small muted sha-line">
              {t('doc.sha')} <code className="hash wrap">{sha256}</code>, {t('doc.shaWhere')}
            </p>
          </details>
        </div>
        {proofChecks.length > 0 && (
          <ul className="checks">
            {proofChecks.map(c => (
              <CheckItem key={c.id} id={c.id} mark={c.status} title={t(`doc.check.${c.id}`)} details={c.tech ? [c.tech] : undefined}>
                {c.detail}.
              </CheckItem>
            ))}
          </ul>
        )}
        {a.outcome !== 'notFound' && <HowChecked steps={steps} />}
        {ready && anchoredBlock !== null && <PublicAnchorNote cfg={ready} block={anchoredBlock} />}
        <div className="card-foot">
          <button type="button" className="btn" onClick={onReset}>
            {t('doc.again')}
          </button>
        </div>
      </article>
      <ExplainPanel config={config} facts={documentFacts(cfg, a)} />
    </>
  )
}
