import type { ReactNode } from 'react'
import { I18nScope } from '@/lib/i18n/scope'

/** Client components under /mahasiswa read the mahasiswa area of the catalog. */
export default function Layout({ children }: { children: ReactNode }) {
  return <I18nScope areas={['mahasiswa']}>{children}</I18nScope>
}
