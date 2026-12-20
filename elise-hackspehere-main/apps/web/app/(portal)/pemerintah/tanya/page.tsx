import type { Metadata } from 'next'
import { Card, Notice, PageHeader } from '@/components/elise'
import { aiStatus, TANYA_QUERIES } from '@/lib/ai'
import { requireUser } from '@/lib/auth'
import { registeredPrograms } from '@/lib/chain'
import { config, programName } from '@/lib/config'
import { getI18n, getT } from '@/lib/i18n'
import { FEE_TYPES } from '@/lib/services'
import { AskData } from './ask-form'

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getT())('pemerintah.ask.metaTitle') }
}

export default async function AskDataPage() {
  const user = await requireUser('/pemerintah/tanya')
  const { t, f } = await getI18n()
  const c = config()
  const status = await aiStatus(user)
  let programs = c.campuses.map(x => x.program)
  try {
    programs = [...new Set([...registeredPrograms(), ...programs])].sort()
  } catch {}
  return (
    <>
      <PageHeader label={t('pemerintah.area')} title={t('pemerintah.ask.title')}>
        {t('pemerintah.ask.lead')}
      </PageHeader>
      {!status ? (
        <Notice>{t('pemerintah.ask.notice.noService')}</Notice>
      ) : !status.configured ? (
        <Notice>{t('pemerintah.ask.notice.notConfigured')}</Notice>
      ) : null}
      <Card title={t('pemerintah.ask.card')}>
        <AskData
          queries={TANYA_QUERIES.map(q => ({ id: q.id, label: t(q.label) }))}
          programs={programs.map(p => ({ value: p, label: programName(p) }))}
          semesters={c.semesters.map(s => ({ value: String(s), label: f.semester(s) }))}
          feeTypes={[...FEE_TYPES]}
          examples={[t('pemerintah.ask.example.differs'), t('pemerintah.ask.example.notBooked'), t('pemerintah.ask.example.documents')]}
          configured={!!status?.configured}
        />
      </Card>
    </>
  )
}
