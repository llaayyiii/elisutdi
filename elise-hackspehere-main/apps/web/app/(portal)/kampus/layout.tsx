import type { ReactNode } from 'react'
import { I18nScope } from '@/lib/i18n/scope'

/** Client components under /kampus read the kampus area of the catalog. */
export default function Layout({ children }: { children: ReactNode }) {
  return <I18nScope areas={['kampus']}>{children}</I18nScope>
}
