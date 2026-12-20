import type { Metadata } from 'next'
import Link from 'next/link'
import { Card, Notice, PageHeader } from '@/components/elise'
import { Badge } from '@/components/ui/badge'
import { requireUser } from '@/lib/auth'
import { config, programName } from '@/lib/config'
import { getI18n } from '@/lib/i18n'
import { campusApi } from '@/lib/services'
import { DiplomaShare } from '../../../mahasiswa/ijazah/share'

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getI18n()).t('kampus.diplomas.print.metaTitle') }
}

/** The same printable view the graduate has, for the campus's own staff (the campus-adapter decides again). */
export default async function CampusDiplomaPrintPage({ params }: PageProps<'/kampus/ijazah/[tokenId]'>) {
  const user = await requireUser('/kampus/ijazah')
  const { tokenId } = await params
  const { t, f } = await getI18n()
  const id = Number(tokenId)
  const detail = Number.isInteger(id) && id > 0 ? await campusApi(user).diploma(id) : null
  return (
    <>
      <PageHeader label={programName(user.program ?? '')} title={t('kampus.diplomas.print.title', { id: tokenId })}>
        {t('kampus.diplomas.print.lead')}{' '}
        <Link href="/kampus/ijazah" className="text-primary hover:underline">
          {t('kampus.diplomas.print.back')}
        </Link>
      </PageHeader>
      {!detail ? (
        <Notice>{t('kampus.diplomas.print.invalid')}</Notice>
      ) : !detail.ok ? (
        <Notice>{detail.error}</Notice>
      ) : (
        <Card
          title={detail.data.package.vc.credentialSubject.name}
          description={t('kampus.diplomas.print.summary', {
            title: detail.data.package.vc.credentialSubject.achieved.title,
            semester: f.semester(detail.data.semester),
            gpa: f.gpa(detail.data.package.vc.credentialSubject.achieved.gpa),
          })}
          actions={
            detail.data.revoked ? (
              <Badge tone="bad">{t('kampus.diplomas.status.revoked')}</Badge>
            ) : (
              <Badge tone="ok">{t('kampus.diplomas.status.active')}</Badge>
            )
          }
        >
          {detail.data.revoked ? (
            <Notice>{t('kampus.diplomas.print.revoked', { reason: detail.data.revoked.reason })}</Notice>
          ) : (
            <DiplomaShare pkg={detail.data.package} verifierUrl={config().verifierUrl} />
          )}
        </Card>
      )}
    </>
  )
}
