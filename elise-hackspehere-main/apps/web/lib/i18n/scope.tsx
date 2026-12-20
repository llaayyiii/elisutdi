// Gives client components below it the messages of persona areas (the root layout only sends the root areas).
// Server components never need it: getI18n() always has the whole catalog.
import type { ReactNode } from 'react'
import { I18nProvider } from './client.tsx'
import { type Area, pickAreas } from './messages/index.ts'
import { getLocale } from './server.ts'

export async function I18nScope({ areas, children }: { areas: Area[]; children: ReactNode }) {
  const locale = await getLocale()
  return (
    <I18nProvider locale={locale} messages={pickAreas(locale, areas)}>
      {children}
    </I18nProvider>
  )
}
