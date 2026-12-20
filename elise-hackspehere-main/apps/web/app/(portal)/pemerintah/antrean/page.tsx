import { ActionForm } from '@/components/action-form'
import { Card, Empty, Hash, Notice, PageHeader, StatusBadge } from '@/components/elise'
import { Badge } from '@/components/ui/badge'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { requireUser } from '@/lib/auth'
import { programName } from '@/lib/config'
import { getI18n, getT, type PlainKey } from '@/lib/i18n'
import { can } from '@/lib/permissions'
import { attesterApi, type QueueItem } from '@/lib/services'
import { processQueue } from '../actions'

export async function generateMetadata() {
  return { title: (await getT())('pemerintah.queue.metaTitle') }
}

const STEP: Record<NonNullable<QueueItem['step']>, { label: PlainKey; tone: 'warn' | 'info' | 'ok' | 'outline' }> = {
  attest: { label: 'pemerintah.queue.step.attest', tone: 'warn' },
  reveal: { label: 'pemerintah.queue.step.reveal', tone: 'warn' },
  'wait-campus': { label: 'pemerintah.queue.step.waitCampus', tone: 'info' },
  locked: { label: 'pemerintah.queue.step.locked', tone: 'warn' },
  done: { label: 'pemerintah.queue.step.done', tone: 'ok' },
}

const STATE: Record<string, PlainKey> = {
  revealed: 'pemerintah.queue.state.revealed',
  failed: 'pemerintah.queue.state.failed',
  superseded: 'pemerintah.queue.state.superseded',
}

export default async function QueuePage() {
  const user = await requireUser('/pemerintah/antrean')
  const { t, f } = await getI18n()
  const api = attesterApi(user)
  const [queue, attestations] = await Promise.all([api.queue(), api.attestations()])
  const pending = queue.ok ? queue.data.filter(q => q.step === 'attest' || q.step === 'reveal').length : 0

  return (
    <>
      <PageHeader
        label="PDDikti"
        title={t('pemerintah.queue.title')}
        actions={
          can(user, 'queue.process') ? (
            <ActionForm
              action={processQueue}
              submitLabel={t('pemerintah.queue.process.submit')}
              pendingLabel={t('pemerintah.queue.process.pending')}
              name="proses-antrean"
              className="max-w-md justify-items-end"
            />
          ) : (
            <Badge tone="outline">{t('pemerintah.queue.readOnly')}</Badge>
          )
        }
      >
        {t('pemerintah.queue.lead')}
      </PageHeader>
      <Card
        title={t('pemerintah.queue.submissions.title')}
        description={
          queue.ok
            ? pending
              ? t('pemerintah.queue.submissions.pending', { count: pending })
              : t('pemerintah.queue.submissions.none')
            : undefined
        }
        flush
      >
        {!queue.ok ? (
          <div className="px-5 pb-5">
            <Notice>{queue.error}</Notice>
          </div>
        ) : queue.data.length === 0 ? (
          <div className="px-5 pb-5">
            <Empty title={t('pemerintah.queue.submissions.empty')}>{t('pemerintah.queue.submissions.emptyHint')}</Empty>
          </div>
        ) : (
          <Table data-table="antrean">
            <TableHeader>
              <TableRow className="hover:bg-transparent">
                <TableHead>{t('pemerintah.queue.col.submission')}</TableHead>
                <TableHead>{t('common.word.program')}</TableHead>
                <TableHead>{t('common.word.semester')}</TableHead>
                <TableHead className="text-right">{t('pemerintah.queue.col.records')}</TableHead>
                <TableHead>{t('pemerintah.queue.col.step')}</TableHead>
                <TableHead>{t('common.word.status')}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {queue.data.map(q => (
                <TableRow key={q.feederId} data-row={`${q.program}#${q.semester}`}>
                  <TableCell>
                    <div className="font-mono">#{q.feederId}</div>
                    <div className="text-xs whitespace-nowrap text-muted-foreground">{f.dateTime(q.submittedAt)}</div>
                  </TableCell>
                  <TableCell className="whitespace-nowrap">{programName(q.program)}</TableCell>
                  <TableCell className="whitespace-nowrap">{f.semester(q.semester)}</TableCell>
                  <TableCell className="text-right tabular-nums">{q.count}</TableCell>
                  <TableCell>
                    {q.step ? (
                      <Badge tone={STEP[q.step].tone}>{t(STEP[q.step].label)}</Badge>
                    ) : (
                      <Badge tone="bad">{t('pemerintah.queue.step.unregistered')}</Badge>
                    )}
                  </TableCell>
                  <TableCell>{q.status ? <StatusBadge status={q.status} /> : <span className="text-muted-foreground">-</span>}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </Card>
      <Card title={t('pemerintah.queue.history.title')} description={t('pemerintah.queue.history.lead')} flush>
        {!attestations.ok ? (
          <div className="px-5 pb-5">
            <Notice>{attestations.error}</Notice>
          </div>
        ) : attestations.data.length === 0 ? (
          <div className="px-5 pb-5">
            <Empty title={t('pemerintah.queue.history.empty')} />
          </div>
        ) : (
          <Table data-table="pemeriksaan">
            <TableHeader>
              <TableRow className="hover:bg-transparent">
                <TableHead>{t('common.word.time')}</TableHead>
                <TableHead>{t('common.word.program')}</TableHead>
                <TableHead>{t('common.word.semester')}</TableHead>
                <TableHead>{t('pemerintah.queue.col.fingerprint')}</TableHead>
                <TableHead>{t('pemerintah.queue.col.state')}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {attestations.data.map(a => (
                <TableRow key={a.id}>
                  <TableCell className="whitespace-nowrap">{f.dateTime(a.created_at)}</TableCell>
                  <TableCell className="whitespace-nowrap">{programName(a.program)}</TableCell>
                  <TableCell className="whitespace-nowrap">{f.semester(a.semester)}</TableCell>
                  <TableCell>
                    <Hash value={a.root} />
                  </TableCell>
                  <TableCell>
                    <Badge tone={a.state === 'revealed' ? 'ok' : a.state === 'failed' ? 'bad' : 'neutral'}>
                      {t(STATE[a.state] ?? 'pemerintah.queue.state.locked')}
                    </Badge>
                    {a.error && <p className="mt-1 max-w-56 text-xs text-bad-foreground">{a.error}</p>}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </Card>
    </>
  )
}
