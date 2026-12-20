import { rich, useI18n } from '../i18n.tsx'
import { linkFor } from '../lib/route.ts'
import { ArrowIcon, CardIcon, DiplomaIcon, FileIcon, GradeIcon, PasteForm, ReceiptIcon } from '../ui.tsx'

const ENTRIES = [
  { view: 'nilai' as const, icon: <GradeIcon /> },
  { view: 'ijazah' as const, icon: <DiplomaIcon /> },
  { view: 'dokumen' as const, icon: <FileIcon /> },
  { view: 'kwitansi' as const, icon: <ReceiptIcon /> },
  { view: 'ktm' as const, icon: <CardIcon /> },
]

export function Landing({ root }: { root: string }) {
  const { t } = useI18n()
  return (
    <>
      <section className="hero">
        <p className="eyebrow">{t('home.eyebrow')}</p>
        <h1 className="h1">{t('home.title')}</h1>
        <p className="lead">{t('home.lead')}</p>
        <div className="card card-pad">
          <PasteForm root={root} label={t('home.paste')} />
        </div>
      </section>

      <section className="entries" aria-label={t('home.entries')}>
        {ENTRIES.map(e => (
          <a key={e.view} className="entry card" href={linkFor(root, e.view)}>
            <span className="entry-top">
              <span className="entry-icon">{e.icon}</span>
              <span className="entry-arrow" aria-hidden>
                <ArrowIcon />
              </span>
            </span>
            <span className="entry-title">{t(`home.${e.view}.title`)}</span>
            <span className="entry-text">{t(`home.${e.view}.text`)}</span>
            <span className="entry-go" aria-hidden>
              {t('home.go')}
            </span>
          </a>
        ))}
      </section>

      <section className="how">
        <h2 className="h2">{t('home.how.title')}</h2>
        <ol className="how-list">
          <li>
            <strong>{t('home.how.1.title')}</strong> {rich(t('home.how.1.text'), { hash: <code>#</code> })}
          </li>
          <li>
            <strong>{t('home.how.2.title')}</strong> {t('home.how.2.text')}
          </li>
          <li>
            <strong>{t('home.how.3.title')}</strong> {t('home.how.3.text')}
          </li>
        </ol>
      </section>
    </>
  )
}
