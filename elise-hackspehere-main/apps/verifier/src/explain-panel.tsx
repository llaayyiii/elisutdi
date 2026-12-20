// "Explain this result / Jelaskan hasil ini": optional, for employers. The check above is already decided in this
// browser; this asks services/ai-assistant to put its structured outcome into a few sentences in the page's language.
// Only the outcome, check marks, dates and the issuing institution are sent. When the service cannot be reached, the
// same fixed template the service would fall back to is shown.
import { type ExplainFacts, type ExplainLang, templateExplanation } from '@elise/credentials'
import { useState } from 'react'
import type { ConfigState } from './App.tsx'
import { useI18n } from './i18n.tsx'
import { Spinner } from './ui.tsx'

type State =
  | { step: 'idle' }
  | { step: 'busy'; lang: ExplainLang }
  | { step: 'done'; lang: ExplainLang; text: string; origin: 'ai' | 'templat'; label: string }

export function ExplainPanel({ config, facts }: { config: ConfigState; facts: ExplainFacts }) {
  const { t, locale } = useI18n()
  const [state, setState] = useState<State>({ step: 'idle' })
  const url = config.state === 'ready' ? config.config.explainUrl : null
  if (!url) return null

  async function explain(lang: ExplainLang) {
    setState({ step: 'busy', lang })
    try {
      const res = await fetch(`${url}/public/verification/explain`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ locale: lang, facts }),
      })
      const body = (await res.json()) as { text?: string; origin?: 'ai' | 'templat'; label?: string; error?: string }
      if (!res.ok || typeof body.text !== 'string') throw new Error(body.error ?? `HTTP ${res.status}`)
      setState({ step: 'done', lang, text: body.text, origin: body.origin === 'ai' ? 'ai' : 'templat', label: body.label ?? '' })
    } catch {
      setState({ step: 'done', lang, text: templateExplanation(facts, lang), origin: 'templat', label: t('explain.offline') })
    }
  }

  const busy = state.step === 'busy'
  return (
    <section className="card card-pad explain" data-explain={state.step} aria-live="polite">
      <div className="explain-head">
        <div>
          <h2 className="explain-title">{t('explain.title')}</h2>
          <p className="muted small">{t('explain.lead')}</p>
        </div>
        <div className="explain-actions">
          <button type="button" className="btn" data-lang={locale} disabled={busy} onClick={() => explain(locale)}>
            {t('explain.button')}
          </button>
        </div>
      </div>
      {state.step === 'busy' && (
        <p className="muted small explain-busy">
          <Spinner /> {t('explain.busy')}
        </p>
      )}
      {state.step === 'done' && (
        <div className="explain-body" data-origin={state.origin}>
          <p className="explain-text" lang={state.lang}>
            {state.text}
          </p>
          <p className="muted small" data-explain-label>
            {state.label}
          </p>
        </div>
      )}
    </section>
  )
}
