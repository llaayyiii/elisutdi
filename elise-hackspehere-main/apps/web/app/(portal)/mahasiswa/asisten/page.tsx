import type { Metadata } from 'next'
import { Card, Notice, PageHeader } from '@/components/elise'
import { aiStatus } from '@/lib/ai'
import { requireUser } from '@/lib/auth'
import { getT } from '@/lib/i18n'
import { AssistantChat } from './chat'

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getT())('mahasiswa.assistant.metaTitle') }
}

export default async function AssistantPage() {
  const user = await requireUser('/mahasiswa/asisten')
  const [status, t] = await Promise.all([aiStatus(user), getT()])
  const examples = [
    t('mahasiswa.assistant.example1'),
    t('mahasiswa.assistant.example2'),
    t('mahasiswa.assistant.example3'),
    t('mahasiswa.assistant.example4'),
  ]
  return (
    <>
      <PageHeader label={t('mahasiswa.label', { nim: user.nim ?? '' })} title={t('mahasiswa.assistant.title')}>
        {t('mahasiswa.assistant.lead')}
      </PageHeader>
      {!status ? (
        <Notice>{t('mahasiswa.assistant.noService')}</Notice>
      ) : !status.configured ? (
        <Notice>{t('mahasiswa.assistant.notConfigured')}</Notice>
      ) : null}
      <Card title={t('mahasiswa.assistant.card')} description={t('mahasiswa.assistant.cardLead')}>
        <AssistantChat examples={examples} configured={!!status?.configured} />
      </Card>
    </>
  )
}
