import type { ReactNode } from 'react'
import { I18nScope } from '@/lib/i18n/scope'

/** Client components under /pemerintah read the pemerintah area of the catalog. */
export default function Layout({ children }: { children: ReactNode }) {
  return <I18nScope areas={['pemerintah']}>{children}</I18nScope>
}
