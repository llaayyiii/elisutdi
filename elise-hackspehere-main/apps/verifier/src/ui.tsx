import { type FormEvent, type ReactNode, useEffect, useState } from 'react'
import { useI18n } from './i18n.tsx'
import { locateAnchor, type PublicAnchor } from './lib/chain.ts'
import type { VerifierConfig } from './lib/config.ts'
import type { Mark } from './lib/explain.ts'
import { anchorNote, shortHex } from './lib/format.ts'
import type { HowStep } from './lib/how.ts'
import { LOCALES } from './lib/i18n.ts'
import { detectPackage, linkFor, type View } from './lib/route.ts'

type Theme = 'system' | 'light' | 'dark'
const THEME_KEY = 'elise-verifier-theme'

function readTheme(): Theme {
  try {
    const t = localStorage.getItem(THEME_KEY)
    return t === 'light' || t === 'dark' ? t : 'system'
  } catch {
    return 'system'
  }
}

function applyTheme(t: Theme) {
  if (t === 'system') delete document.documentElement.dataset.theme
  else document.documentElement.dataset.theme = t
  try {
    if (t === 'system') localStorage.removeItem(THEME_KEY)
    else localStorage.setItem(THEME_KEY, t)
  } catch {}
}

const NEXT: Record<Theme, Theme> = { system: 'light', light: 'dark', dark: 'system' }

function ThemeToggle() {
  const { t } = useI18n()
  const [theme, setTheme] = useState<Theme>(readTheme)
  useEffect(() => applyTheme(theme), [theme])
  const label = t(`shell.theme.${theme}`)
  return (
    <button type="button" className="icon-btn" onClick={() => setTheme(NEXT[theme])} title={label} aria-label={label}>
      {theme === 'dark' ? <MoonIcon /> : theme === 'light' ? <SunIcon /> : <AutoIcon />}
    </button>
  )
}

/** EN / ID: switches the page language and remembers it in this browser. */
function LanguageToggle() {
  const { t, locale, setLocale } = useI18n()
  return (
    <fieldset className="lang-toggle" aria-label={t('shell.lang')}>
      {LOCALES.map(l => (
        <button
          key={l}
          type="button"
          lang={l}
          data-lang-toggle={l}
          aria-pressed={locale === l}
          title={t(`shell.lang.${l}`)}
          onClick={() => setLocale(l)}
        >
          {l.toUpperCase()}
        </button>
      ))}
    </fieldset>
  )
}

const NAV: Exclude<View, 'beranda'>[] = ['nilai', 'ijazah', 'dokumen', 'kwitansi', 'ktm']

export function Shell({ root, view, config, children }: { root: string; view: View; config: VerifierConfig | null; children: ReactNode }) {
  const { t } = useI18n()
  return (
    <div className="shell">
      <header className="topbar">
        <div className="topbar-inner">
          <a className="brand" href={linkFor(root, 'beranda')}>
            <img className="brand-logo" src="/elise-mark.png" alt="" aria-hidden="true" width={16} height={22} />
            <span>ELISE</span>
            <span className="brand-sub">{t('shell.brandSub')}</span>
          </a>
          <nav className="nav" aria-label={t('shell.nav')}>
            {NAV.map(n => (
              <a key={n} href={linkFor(root, n)} aria-current={view === n ? 'page' : undefined}>
                {t(`shell.nav.${n}`)}
              </a>
            ))}
          </nav>
          <div className="topbar-tools">
            <LanguageToggle />
            <ThemeToggle />
          </div>
        </div>
      </header>
      <main className="main">{children}</main>
      <footer className="footer">
        <p>{t('shell.footer.private')}</p>
        {config?.portalUrl && (
          <p>
            {t('shell.footer.transparency')}{' '}
            <a href={`${config.portalUrl}/transparansi`} data-link="transparansi">
              {t('shell.footer.transparencyLink')}
            </a>
            .
          </p>
        )}
        {config && (
          <p className="mono muted">
            {t('shell.footer.chains', { consortium: String(config.consortiumChainId), public: String(config.publicChainId) })}
          </p>
        )}
      </footer>
    </div>
  )
}

export function PasteForm({ root, label }: { root: string; label?: string }) {
  const { t, locale } = useI18n()
  const [value, setValue] = useState('')
  const [error, setError] = useState('')
  function submit(e: FormEvent) {
    e.preventDefault()
    const d = detectPackage(value, locale)
    if (d.kind === 'error') return setError(d.message)
    setError('')
    const target = linkFor(root, d.kind, d.fragment)
    window.location.assign(target)
  }
  return (
    <form className="paste" onSubmit={submit} noValidate>
      <label htmlFor="paste-input" className="paste-label">
        {label ?? t('paste.label')}
      </label>
      <div className="paste-row">
        <input
          id="paste-input"
          className="input"
          value={value}
          onChange={e => setValue(e.target.value)}
          placeholder="https://…/ijazah/#eyJ2Ijoy…"
          autoComplete="off"
          spellCheck={false}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? 'paste-error' : 'paste-hint'}
        />
        <button className="btn btn-primary" type="submit">
          {t('paste.submit')}
        </button>
      </div>
      {error ? (
        <p id="paste-error" className="paste-error" role="alert">
          {error}
        </p>
      ) : (
        <p id="paste-hint" className="paste-hint">
          {t('paste.hint')}
        </p>
      )}
    </form>
  )
}

export function VerdictBanner({
  tone,
  title,
  subtitle,
  children,
}: {
  tone: 'ok' | 'fail' | 'warn'
  title: string
  subtitle?: string
  children?: ReactNode
}) {
  return (
    <header className={`verdict verdict-${tone}`} data-verdict={tone}>
      <span className="verdict-icon" aria-hidden>
        {tone === 'ok' ? <CheckIcon /> : tone === 'warn' ? <WarnIcon /> : <CrossIcon />}
      </span>
      <div>
        <h1 className="verdict-title">{title}</h1>
        {subtitle && <p className="verdict-sub">{subtitle}</p>}
        {children}
      </div>
    </header>
  )
}

export function MarkIcon({ mark }: { mark: Mark }) {
  const { t } = useI18n()
  return (
    <span className={`mark mark-${mark}`} role="img" aria-label={t(`mark.${mark}`)}>
      {mark === 'ok' ? (
        <CheckIcon />
      ) : mark === 'warn' ? (
        <WarnIcon />
      ) : mark === 'fail' ? (
        <CrossIcon />
      ) : mark === 'pending' ? (
        <Spinner />
      ) : (
        <DotIcon />
      )}
    </span>
  )
}

export function CheckItem({
  mark,
  title,
  children,
  details,
  id,
}: {
  mark: Mark
  title: string
  children: ReactNode
  details?: string[]
  id?: string
}) {
  const { t } = useI18n()
  return (
    <li className="check" data-check={id} data-mark={mark}>
      <MarkIcon mark={mark} />
      <div className="check-body">
        <p className="check-title">{title}</p>
        <div className="check-text">{children}</div>
        {details && details.length > 0 && (
          <details className="check-more">
            <summary>{t('check.techDetails')}</summary>
            <ul className="check-details">
              {details.map(d => (
                <li key={d}>{d}</li>
              ))}
            </ul>
          </details>
        )}
      </div>
    </li>
  )
}

export function Hash({ value, head = 10, tail = 6 }: { value: string; head?: number; tail?: number }) {
  return (
    <code className="hash" title={value}>
      {shortHex(value, head, tail)}
    </code>
  )
}

export function Loading({ label }: { label: string }) {
  return (
    <div className="loading" role="status" aria-live="polite">
      <Spinner />
      <span>{label}</span>
    </div>
  )
}

export function ErrorCard({ title, message, action }: { title: string; message: string; action?: ReactNode }) {
  return (
    <section className="card card-pad error-card" role="alert" data-verdict="error">
      <span className="mark mark-fail" aria-hidden>
        <CrossIcon />
      </span>
      <div>
        <h1 className="h2">{title}</h1>
        <p className="muted">{message}</p>
        {action && <div className="actions">{action}</div>}
      </div>
    </section>
  )
}

export function Intro({ eyebrow, title, lead, checks }: { eyebrow: string; title: string; lead: string; checks: [string, string][] }) {
  return (
    <section className="intro">
      <p className="eyebrow">{eyebrow}</p>
      <h1 className="h1">{title}</h1>
      <p className="lead">{lead}</p>
      {checks.length > 0 && (
        <ul className="intro-checks">
          {checks.map(([t, d]) => (
            <li key={t}>
              <MarkIcon mark="ok" />
              <div>
                <p className="check-title">{t}</p>
                <p className="check-text">{d}</p>
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}

export const clearFragment = () => {
  history.replaceState(null, '', window.location.pathname + window.location.search)
  window.dispatchEvent(new HashChangeEvent('hashchange'))
}

const svg = {
  width: 16,
  height: 16,
  viewBox: '0 0 24 24',
  fill: 'none',
  stroke: 'currentColor',
  strokeWidth: 2.25,
  strokeLinecap: 'round',
  strokeLinejoin: 'round',
} as const

export const CheckIcon = () => (
  <svg {...svg} aria-hidden="true">
    <path d="M20 6 9 17l-5-5" />
  </svg>
)
export const CrossIcon = () => (
  <svg {...svg} aria-hidden="true">
    <path d="M18 6 6 18M6 6l12 12" />
  </svg>
)
export const WarnIcon = () => (
  <svg {...svg} aria-hidden="true">
    <path d="M12 9v4M12 17h.01" />
    <path d="M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0Z" />
  </svg>
)
const DotIcon = () => (
  <svg {...svg} aria-hidden="true">
    <circle cx="12" cy="12" r="2" fill="currentColor" />
  </svg>
)
export const Spinner = () => (
  <svg {...svg} aria-hidden="true" className="spin">
    <path d="M21 12a9 9 0 1 1-6.2-8.6" />
  </svg>
)
const SunIcon = () => (
  <svg {...svg} aria-hidden="true">
    <circle cx="12" cy="12" r="4" />
    <path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" />
  </svg>
)
const MoonIcon = () => (
  <svg {...svg} aria-hidden="true">
    <path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8Z" />
  </svg>
)
const AutoIcon = () => (
  <svg {...svg} aria-hidden="true">
    <circle cx="12" cy="12" r="9" />
    <path d="M12 3a9 9 0 0 1 0 18Z" fill="currentColor" />
  </svg>
)
export const FileIcon = () => (
  <svg {...svg} aria-hidden="true" width={22} height={22}>
    <path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8Z" />
    <path d="M14 3v5h5M9 13h6M9 17h4" />
  </svg>
)
export const ReceiptIcon = () => (
  <svg {...svg} aria-hidden>
    <path d="M4 2h8v12l-2-1.2L8 14l-2-1.2L4 14z" />
    <path d="M6 5.5h4M6 8h4" />
  </svg>
)

export const CardIcon = () => (
  <svg {...svg} aria-hidden="true" width={22} height={22}>
    <rect x="2" y="5" width="20" height="14" rx="2" />
    <circle cx="8" cy="11" r="2" />
    <path d="M5 16c.6-1.3 1.7-2 3-2s2.4.7 3 2M14 10h5M14 14h3" />
  </svg>
)

export const GradeIcon = () => (
  <svg {...svg} aria-hidden="true" width={22} height={22}>
    <path d="M4 19V5a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v14" />
    <path d="M4 19a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2M8 8h8M8 12h5" />
  </svg>
)
export const DiplomaIcon = () => (
  <svg {...svg} aria-hidden="true" width={22} height={22}>
    <path d="M22 10 12 5 2 10l10 5 10-5Z" />
    <path d="M6 12v5c3 2 9 2 12 0v-5" />
  </svg>
)
export const ArrowIcon = () => (
  <svg {...svg} aria-hidden="true">
    <path d="M7 17 17 7M8 7h9v9" />
  </svg>
)

/**
 * "Recorded on Base Sepolia at block #N" under a proof that succeeded against anchored consortium block `block`,
 * with a link to the anchor transaction on the public chain's explorer when config.json names one.
 */
export function PublicAnchorNote({ cfg, block }: { cfg: VerifierConfig; block: bigint }) {
  const { locale } = useI18n()
  const [anchor, setAnchor] = useState<PublicAnchor | null | 'loading'>('loading')
  useEffect(() => {
    let live = true
    locateAnchor(cfg, block)
      .then(a => live && setAnchor(a))
      .catch(() => live && setAnchor(null))
    return () => {
      live = false
    }
  }, [cfg, block])
  if (anchor === 'loading' || anchor === null) return null
  const note = anchorNote(cfg, anchor, locale)
  return (
    <div className="anchor-note card-pad" data-anchor-note data-public-block={anchor.publicBlock ?? ''} data-tx={anchor.txHash ?? ''}>
      <p className="anchor-note-title">{note.text}</p>
      <p className="muted small">
        {note.detail}
        {note.href && (
          <>
            {' · '}
            <a href={note.href} target="_blank" rel="noopener noreferrer">
              {note.linkText}
            </a>
          </>
        )}
      </p>
    </div>
  )
}

/** "How this was checked": signature or Merkle proof, state proof at block N, anchor on the public chain, validator seals. */
export function HowChecked({ steps }: { steps: HowStep[] }) {
  const { t } = useI18n()
  return (
    <section className="proof-how card-pad" data-how>
      <h2 className="proof-how-title">{t('how.title')}</h2>
      <ol className="proof-how-list">
        {steps.map(s => (
          <li key={s.key} className="proof-how-step" data-how-step={s.key} data-mark={s.mark}>
            <MarkIcon mark={s.mark} />
            <span>{s.text}</span>
          </li>
        ))}
      </ol>
    </section>
  )
}
