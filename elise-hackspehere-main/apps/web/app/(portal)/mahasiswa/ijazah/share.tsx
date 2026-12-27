// The diploma share box with the mahasiswa area of the catalog, so the same box (and its printable sheet) also reads
// right where the campus opens it (/kampus/ijazah/[tokenId], whose layout only scopes the kampus area).
import type { DiplomaPackage } from '@elise/credentials'
import { I18nScope } from '@/lib/i18n/scope'
import { DiplomaShareBox } from './share-box'

export function DiplomaShare(props: { pkg: DiplomaPackage; verifierUrl: string; demoOrigin?: string }) {
  return (
    <I18nScope areas={['mahasiswa']}>
      <DiplomaShareBox {...props} />
    </I18nScope>
  )
}
