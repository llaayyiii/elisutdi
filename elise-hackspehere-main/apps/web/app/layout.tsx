import '@fontsource-variable/host-grotesk'
import '@fontsource/fragment-mono'
import type { Metadata } from 'next'
import type { ReactNode } from 'react'
import { ThemeProvider } from '@/components/theme'
import { TooltipProvider } from '@/components/ui/tooltip'
import { getT } from '@/lib/i18n'
import { I18nProvider } from '@/lib/i18n/client'
import { pickAreas, ROOT_AREAS } from '@/lib/i18n/messages'
import { readPrefs } from '@/lib/prefs'
import './globals.css'

export async function generateMetadata(): Promise<Metadata> {
  const t = await getT()
  return { title: { default: 'ELISE', template: '%s · ELISE' }, description: t('common.app.description') }
}

export default async function RootLayout({ children }: { children: ReactNode }) {
  const prefs = await readPrefs()
  return (
    <html lang={prefs.lang} data-text={prefs.text} data-density={prefs.density} data-motion={prefs.motion} suppressHydrationWarning>
      <body className="min-h-svh">
        <I18nProvider locale={prefs.lang} messages={pickAreas(prefs.lang, ROOT_AREAS)}>
          <ThemeProvider>
            <TooltipProvider>{children}</TooltipProvider>
          </ThemeProvider>
        </I18nProvider>
      </body>
    </html>
  )
}
