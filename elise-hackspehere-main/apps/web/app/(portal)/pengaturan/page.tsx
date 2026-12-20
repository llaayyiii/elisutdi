import type { Metadata } from 'next'
import type { ReactNode } from 'react'
import { ActionForm } from '@/components/action-form'
import { Card, PageHeader } from '@/components/elise'
import { requireUser } from '@/lib/auth'
import { getT } from '@/lib/i18n'
import { readPrefs } from '@/lib/prefs'
import { savePrefs } from '../actions'
import { Choice, ThemeChoice } from './choices'

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getT())('shell.settings.title') }
}

// the preview sizes follow the html font-size steps in globals.css
const PREVIEW = { md: 'text-[17px]', lg: 'text-[19px]', xl: 'text-[21px]' } as const

function Row({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <div className="grid gap-3 border-t py-6 first:border-t-0 first:pt-0 last:pb-0 md:grid-cols-[14rem_minmax(0,1fr)] md:gap-8">
      <div>
        <p className="font-medium">{label}</p>
        {hint && <p className="mt-1 text-sm text-muted-foreground">{hint}</p>}
      </div>
      <div>{children}</div>
    </div>
  )
}

export default async function SettingsPage() {
  await requireUser('/pengaturan')
  const prefs = await readPrefs()
  const t = await getT()

  return (
    <>
      <PageHeader label={t('shell.settings.label')} title={t('shell.settings.title')}>
        {t('shell.settings.lead')}
      </PageHeader>
      <div className="grid max-w-4xl gap-6">
        <Card title={t('shell.settings.appearance')}>
          <Row label={t('shell.settings.theme')} hint={t('shell.settings.theme.hint')}>
            <ThemeChoice
              labels={{
                light: t('shell.settings.theme.light'),
                dark: t('shell.settings.theme.dark'),
                system: t('shell.settings.theme.system'),
              }}
            />
          </Row>
        </Card>

        <ActionForm
          action={savePrefs}
          submitLabel={t('shell.settings.save')}
          pendingLabel={t('shell.settings.saving')}
          size="lg"
          name="pengaturan"
          className="gap-6"
        >
          <Card title={t('shell.settings.reading')}>
            <Row label={t('shell.settings.text')}>
              <div className="grid gap-3 sm:grid-cols-3">
                {(['md', 'lg', 'xl'] as const).map(v => (
                  <Choice key={v} name="text" value={v} checked={prefs.text === v}>
                    <span className="font-medium">{t(`shell.settings.text.${v}`)}</span>
                    <span className={`leading-snug text-muted-foreground ${PREVIEW[v]}`}>Aa · B+ 76.50</span>
                  </Choice>
                ))}
              </div>
              <p className="mt-3 text-sm text-muted-foreground">{t('shell.settings.text.preview')}</p>
            </Row>
            <Row label={t('shell.settings.density')}>
              <div className="grid gap-3 sm:grid-cols-2">
                {(['comfortable', 'compact'] as const).map(v => (
                  <Choice key={v} name="density" value={v} checked={prefs.density === v}>
                    <span className="font-medium">{t(`shell.settings.density.${v}`)}</span>
                    <span className={`flex flex-col ${v === 'compact' ? 'gap-0.5' : 'gap-1.5'}`} aria-hidden>
                      {[0, 1, 2].map(i => (
                        <span key={i} className="h-1.5 rounded-full bg-current opacity-25" />
                      ))}
                    </span>
                  </Choice>
                ))}
              </div>
            </Row>
          </Card>

          <Card title={t('shell.settings.language')}>
            <Row label={t('shell.settings.language')} hint={t('shell.settings.language.hint')}>
              <div className="grid gap-3 sm:grid-cols-2">
                <Choice name="lang" value="id" checked={prefs.lang === 'id'}>
                  <span className="font-medium">Bahasa Indonesia</span>
                  <span className="font-mono text-xs text-muted-foreground">ID</span>
                </Choice>
                <Choice name="lang" value="en" checked={prefs.lang === 'en'}>
                  <span className="font-medium">English</span>
                  <span className="font-mono text-xs text-muted-foreground">EN</span>
                </Choice>
              </div>
            </Row>
          </Card>

          <Card title={t('shell.settings.accessibility')}>
            <Row label={t('shell.settings.motion')} hint={t('shell.settings.motion.hint')}>
              <div className="grid gap-3 sm:grid-cols-2">
                {(['full', 'reduce'] as const).map(v => (
                  <Choice key={v} name="motion" value={v} checked={prefs.motion === v}>
                    <span className="font-medium">{t(`shell.settings.motion.${v}`)}</span>
                  </Choice>
                ))}
              </div>
            </Row>
          </Card>
        </ActionForm>
      </div>
    </>
  )
}
