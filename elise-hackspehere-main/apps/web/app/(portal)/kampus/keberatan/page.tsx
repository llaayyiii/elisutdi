import { CheckCircle2Icon, ClockIcon, InboxIcon, MessageSquareReplyIcon } from 'lucide-react'
import type { Metadata } from 'next'
import Link from 'next/link'
import { ActionForm } from '@/components/action-form'
import { DataTable } from '@/components/data-table'
import { Card, Empty, Notice, PageHeader, Stat } from '@/components/elise'
import { ExportMenu } from '@/components/export-menu'
import { ObjectionStateBadge, ObjectionTrail } from '@/components/objection-badges'
import { RowAction } from '@/components/row-action'
import { Field, Select, Textarea } from '@/components/ui/input'
import { requireUser } from '@/lib/auth'
import { programName } from '@/lib/config'
import { getI18n, rich, type T } from '@/lib/i18n'
import { OBJECTION_STATE_KEY, OBJECTION_STATES } from '@/lib/objection-states'
import { type ObjectionView, objectionApi } from '@/lib/objections'
import { can } from '@/lib/permissions'
import { exportOptions } from '@/lib/reports/sources'
import { campusApi } from '@/lib/services'
import { resolveObjection, respondObjection } from './actions'

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getI18n()).t('kampus.objections.metaTitle') }
}

function Actions({ o, t }: { o: ObjectionView; t: T }) {
  if (o.state !== 'FILED' && o.state !== 'RESPONDED') return null
  return (
    <div className="flex flex-col items-end gap-2 text-left">
      {o.state === 'FILED' && (
        <RowAction label={t('kampus.objections.respond')} data-objection-action="respond">
          <ActionForm
            action={respondObjection}
            submitLabel={t('kampus.objections.respond.submit')}
            pendingLabel={t('kampus.objections.recording')}
            size="sm"
            className="mt-2 w-72"
            name={`tanggapi-${o.id}`}
          >
            <input type="hidden" name="id" value={o.id} />
            <Field label={t('kampus.objections.respond.label')} htmlFor={`tanggapan-${o.id}`}>
              <Textarea id={`tanggapan-${o.id}`} name="text" required minLength={10} maxLength={2000} rows={4} />
            </Field>
          </ActionForm>
        </RowAction>
      )}
      <RowAction label={t('kampus.objections.resolve')} data-objection-action="resolve">
        <ActionForm
          action={resolveObjection}
          submitLabel={t('kampus.objections.resolve')}
          pendingLabel={t('kampus.objections.recording')}
          size="sm"
          variant="outline"
          className="mt-2 w-72"
          name={`selesaikan-${o.id}`}
        >
          <input type="hidden" name="id" value={o.id} />
          <Field label={t('kampus.objections.resolve.outcome')} htmlFor={`hasil-${o.id}`}>
            <Select id={`hasil-${o.id}`} name="outcome" required defaultValue="">
              <option value="" disabled>
                {t('kampus.objections.resolve.pick')}
              </option>
              <option value="DITERIMA">{t('kampus.objections.resolve.accept')}</option>
              <option value="DITOLAK">{t('kampus.objections.resolve.reject')}</option>
            </Select>
          </Field>
          <Field
            label={t('kampus.objections.resolve.explanation')}
            htmlFor={`penjelasan-${o.id}`}
            hint={t('kampus.objections.resolve.hint')}
          >
            <Textarea id={`penjelasan-${o.id}`} name="text" required minLength={10} maxLength={2000} rows={4} />
          </Field>
        </ActionForm>
      </RowAction>
    </div>
  )
}

export default async function CampusObjectionsPage() {
  const user = await requireUser('/kampus/keberatan')
  const i18n = await getI18n()
  const { t, f } = i18n
  const [res, students] = await Promise.all([objectionApi(user).list(), campusApi(user).siakadStudents()])
  const admin = can(user, 'objection.respond')
  const list = res.ok ? res.data : []
  const names = new Map((students.ok ? students.data : []).map(s => [s.nim, s.name]))
  const count = (f: (o: ObjectionView) => boolean) => list.filter(f).length
  const accepted = list.filter(o => o.outcome === 'DITERIMA')

  return (
    <>
      <PageHeader
        label={programName(user.program ?? '')}
        title={t('kampus.objections.title')}
        actions={
          <ExportMenu
            name="keberatan"
            action="/kampus/ekspor/keberatan"
            filters={[{ name: 'status', label: t('kampus.objections.facet.status'), options: exportOptions().objectionStates }]}
          />
        }
      >
        {t('kampus.objections.lead')}
      </PageHeader>
      <div className="grid grid-cols-2 gap-3 md:gap-4 xl:grid-cols-4">
        <Stat
          label={t('kampus.objections.stat.new')}
          icon={<InboxIcon />}
          value={res.ok ? count(o => o.state === 'FILED') : '-'}
          hint={t('kampus.objections.stat.newHint')}
        />
        <Stat
          label={t('kampus.objections.stat.answered')}
          icon={<MessageSquareReplyIcon />}
          value={res.ok ? count(o => o.state === 'RESPONDED') : '-'}
          hint={t('kampus.objections.stat.answeredHint')}
        />
        <Stat
          label={t('kampus.objections.stat.overdue')}
          icon={<ClockIcon />}
          value={res.ok ? <span className={count(o => o.overdue) ? 'text-bad-foreground' : ''}>{count(o => o.overdue)}</span> : '-'}
          hint={t('kampus.objections.stat.overdueHint')}
        />
        <Stat
          label={t('kampus.objections.stat.resolved')}
          icon={<CheckCircle2Icon />}
          value={res.ok ? count(o => o.state === 'RESOLVED') : '-'}
          hint={t('kampus.objections.stat.resolvedHint')}
        />
      </div>

      {accepted.length > 0 && (
        <p className="text-sm text-muted-foreground">
          {rich(t('kampus.objections.acceptedNote'), {
            grades: c => (
              <Link href="/kampus/nilai" className="text-primary hover:underline">
                {c}
              </Link>
            ),
            reporting: c => (
              <Link href={`/kampus/pelaporan?semester=${accepted[0]?.semester}`} className="text-primary hover:underline">
                {c}
              </Link>
            ),
          })}
        </p>
      )}

      <Card
        title={t('kampus.objections.list.title')}
        description={res.ok ? t('kampus.objections.list.summary', { count: list.length }) : undefined}
        flush
      >
        {!res.ok ? (
          <div className="px-5 pb-5">
            <Notice>{res.error}</Notice>
          </div>
        ) : list.length === 0 ? (
          <div className="px-5 pb-5">
            <Empty title={t('kampus.objections.empty.title')}>{t('kampus.objections.empty.body')}</Empty>
          </div>
        ) : (
          <DataTable
            name="keberatan"
            placeholder={t('kampus.objections.search')}
            initialSort={{ key: 'id', dir: 'desc' }}
            facets={[
              {
                key: 'state',
                label: t('kampus.objections.facet.status'),
                options: OBJECTION_STATES.map(s => ({ value: s, label: t(OBJECTION_STATE_KEY[s]) })),
              },
              {
                key: 'due',
                label: t('kampus.objections.facet.due'),
                options: [
                  { value: 'lewat', label: t('kampus.objections.due.overdue') },
                  { value: 'aman', label: t('kampus.objections.due.ok') },
                ],
              },
            ]}
            columns={[
              { key: 'id', label: t('kampus.objections.col.no'), sortable: true },
              { key: 'student', label: t('kampus.objections.col.student'), sortable: true },
              { key: 'course', label: t('kampus.objections.col.grade'), sortable: true },
              { key: 'detail', label: t('kampus.objections.col.detail') },
              { key: 'state', label: t('kampus.objections.col.status') },
              ...(admin ? [{ key: 'actions', label: '', align: 'right' as const }] : []),
            ]}
            rows={list.map(o => {
              const name = o.nim ? (names.get(o.nim) ?? '') : ''
              return {
                id: String(o.id),
                search: `${o.nim ?? ''} ${name} ${o.courseCode ?? ''} ${o.courseName ?? ''}`,
                sort: { id: o.id, student: name || o.nim || '', course: o.courseCode ?? '' },
                facets: { state: o.state, due: o.overdue ? 'lewat' : 'aman' },
                cells: {
                  id: <span className="font-mono">#{o.id}</span>,
                  student: o.nim ? (
                    <div className="min-w-36" data-nim={o.nim}>
                      <div className="font-medium whitespace-nowrap">{name || o.nim}</div>
                      <div className="font-mono text-xs text-muted-foreground">{o.nim}</div>
                    </div>
                  ) : (
                    <span className="text-xs text-muted-foreground">{t('kampus.objections.otherParty')}</span>
                  ),
                  course: (
                    <div className="min-w-40">
                      <div className="whitespace-nowrap">
                        <span className="font-mono text-xs text-muted-foreground">{o.courseCode ?? '-'}</span> {o.courseName ?? ''}
                      </div>
                      <div className="text-xs text-muted-foreground">
                        {t('kampus.objections.filed', { semester: f.semester(o.semester), date: f.dateTime(o.filedAt) })}
                      </div>
                    </div>
                  ),
                  detail: (
                    <details className="max-w-md min-w-56">
                      <summary className="cursor-pointer text-sm">
                        <span className="line-clamp-2 inline whitespace-normal">{o.text ?? t('common.objections.textNotStored')}</span>
                      </summary>
                      <div className="mt-3">
                        <ObjectionTrail steps={o.trail} />
                      </div>
                    </details>
                  ),
                  state: <ObjectionStateBadge state={o.state} overdue={o.overdue} outcome={o.outcome} />,
                  actions: <Actions o={o} t={t} />,
                },
              }
            })}
          />
        )}
      </Card>
    </>
  )
}
