import { useEffect, useMemo, useState, useSyncExternalStore } from 'react'
import { useI18n } from './i18n.tsx'
import { loadConfig, type VerifierConfig } from './lib/config.ts'
import { resolveView } from './lib/route.ts'
import { Shell } from './ui.tsx'
import { DiplomaView } from './views/DiplomaView.tsx'
import { DocumentView } from './views/DocumentView.tsx'
import { GradeView } from './views/GradeView.tsx'
import { KtmView } from './views/KtmView.tsx'
import { KwitansiView } from './views/KwitansiView.tsx'
import { Landing } from './views/Landing.tsx'

export type ConfigState = { state: 'loading' } | { state: 'ready'; config: VerifierConfig } | { state: 'error'; message: string }

const subscribe = (cb: () => void) => {
  window.addEventListener('hashchange', cb)
  return () => window.removeEventListener('hashchange', cb)
}
const readFragment = () => window.location.hash.slice(1)

export function App({ root }: { root: string }) {
  const fragment = useSyncExternalStore(subscribe, readFragment)
  const { t } = useI18n()
  const [config, setConfig] = useState<ConfigState>({ state: 'loading' })
  const view = resolveView(window.location.pathname, fragment)

  useEffect(() => {
    loadConfig(root).then(
      config => setConfig({ state: 'ready', config }),
      e => setConfig({ state: 'error', message: (e as Error).message }),
    )
  }, [root])

  useEffect(() => {
    document.title = t(`title.${view}`)
    document.querySelector('meta[name="description"]')?.setAttribute('content', t('meta.description'))
  }, [view, t])

  // the config error is the operator's message (English, technical) inside a sentence in the reader's language
  const shown = useMemo<ConfigState>(
    () => (config.state === 'error' ? { state: 'error', message: t('config.error', { message: config.message }) } : config),
    [config, t],
  )

  return (
    <Shell root={root} view={view} config={shown.state === 'ready' ? shown.config : null}>
      {view === 'nilai' ? (
        <GradeView root={root} fragment={fragment} config={shown} />
      ) : view === 'ijazah' ? (
        <DiplomaView root={root} fragment={fragment} config={shown} />
      ) : view === 'ktm' ? (
        <KtmView root={root} fragment={fragment} config={shown} />
      ) : view === 'kwitansi' ? (
        <KwitansiView root={root} fragment={fragment} config={shown} />
      ) : view === 'dokumen' ? (
        <DocumentView config={shown} />
      ) : (
        <Landing root={root} />
      )}
    </Shell>
  )
}
