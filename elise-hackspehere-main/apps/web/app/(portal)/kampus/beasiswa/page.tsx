import type { Metadata } from 'next'
import { ActionForm } from '@/components/action-form'
import { ApplicationBadge, applicationLabel } from '@/components/application-badge'
import { DataTable } from '@/components/data-table'
import { Card, Empty, Notice, PageHeader } from '@/components/elise'
import { RowAction } from '@/components/row-action'
import { Field, Input } from '@/components/ui/input'
import { requireUser } from '@/lib/auth'
import { programName } from '@/lib/config'
import { getI18n, getT } from '@/lib/i18n'
import { can } from '@/lib/permissions'
import { APPLICATION_STATUSES, fromEveryFunder } from '@/lib/scholarships'
import { campusApi, fundServices } from '@/lib/services'
import { rejectApplicationByCampus, verifyApplication } from './actions'

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getT())('kampus.scholarships.metaTitle') }
}

export default async function CampusScholarshipPage() {
  const user = await requireUser('/kampus/beasiswa')
  const { t, f, locale } = await getI18n()
  const [apps, students] = await Promise.all([fromEveryFunder(user, api => api.applications()), campusApi(user).siakadStudents()])
  const admin = can(user, 'campus.report')
  const names = new Map((students.ok ? students.data : []).map(s => [s.nim, s]))
  const rows = apps.items

  return (
    <>
      <PageHeader label={programName(user.program ?? '')} title={t('kampus.scholarships.title')}>
        {t('kampus.scholarships.lead')}
      </PageHeader>
      {apps.errors.length > 0 && <Notice>{apps.errors.join(' · ')}</Notice>}
      <Card title={t('kampus.scholarships.list.title')} flush contentClassName="pt-1">
        {fundServices().length === 0 ? (
          <div className="px-5 pb-5">
            <Notice>{t('kampus.scholarships.noFunders')}</Notice>
          </div>
        ) : rows.length === 0 ? (
          <div className="px-5 pb-5">
            <Empty title={t('kampus.scholarships.emptyTitle')}>{t('kampus.scholarships.empty')}</Empty>
          </div>
        ) : (
          <DataTable
            name="pengajuan-kampus"
            placeholder={t('kampus.scholarships.search')}
            initialSort={{ key: 'at', dir: 'desc' }}
            facets={[
              {
                key: 'status',
                label: t('common.word.status'),
                options: APPLICATION_STATUSES.map(s => ({ value: s, label: applicationLabel(s, locale) })),
              },
              {
                key: 'funder',
                label: t('kampus.scholarships.facet.funder'),
                options: fundServices().map(x => ({ value: x.code, label: x.name })),
              },
            ]}
            columns={[
              { key: 'student', label: t('kampus.scholarships.col.student') },
              { key: 'fund', label: t('kampus.scholarships.col.fund') },
              { key: 'status', label: t('common.word.status') },
              { key: 'at', label: t('kampus.scholarships.col.filed'), sortable: true },
              ...(admin ? [{ key: 'action', label: '' }] : []),
            ]}
            rows={rows.map(a => {
              const s = names.get(a.nim)
              const form = `${a.funder.code.toLowerCase()}-${a.id}`
              return {
                id: `${a.funder.code}#${a.id}`,
                search: `${a.nim} ${s?.name ?? ''} ${a.fundName ?? ''} ${a.windowTitle}`,
                sort: { at: a.createdAt },
                facets: { status: a.status, funder: a.funder.code },
                cells: {
                  student: (
                    <div className="min-w-36" data-nim={a.nim}>
                      <div className="font-medium whitespace-nowrap">{s?.name ?? a.nim}</div>
                      <div className="font-mono text-xs text-muted-foreground">
                        {a.nim}
                        {s ? ` · ${t('kampus.scholarships.siakad', { status: s.status })}` : ''}
                      </div>
                    </div>
                  ),
                  fund: (
                    <div className="min-w-44">
                      <div>{a.windowTitle}</div>
                      <div className="text-xs text-muted-foreground">
                        {a.funder.name} · {f.semester(a.semester)}
                      </div>
                    </div>
                  ),
                  status: (
                    <div className="grid max-w-64 gap-1">
                      <ApplicationBadge status={a.status} />
                      {a.campus && (
                        <span className="text-xs text-muted-foreground">
                          {t('kampus.scholarships.activeIn', { semester: f.semester(a.campus.semester) })}
                        </span>
                      )}
                      {a.rejection && <span className="text-xs text-muted-foreground">{a.rejection.reason}</span>}
                    </div>
                  ),
                  at: <span className="whitespace-nowrap">{f.dateTime(a.createdAt)}</span>,
                  action:
                    admin && a.status === 'DIAJUKAN' ? (
                      <div className="flex flex-col items-end gap-2">
                        <ActionForm
                          action={verifyApplication}
                          submitLabel={t('kampus.scholarships.verify.submit')}
                          pendingLabel={t('kampus.scholarships.verify.pending')}
                          size="sm"
                          name={`verifikasi-${form}`}
                        >
                          <input type="hidden" name="funder" value={a.funder.code} />
                          <input type="hidden" name="id" value={a.id} />
                          <input type="hidden" name="nim" value={a.nim} />
                        </ActionForm>
                        <RowAction label={t('kampus.scholarships.reject')} destructive data-application-action="tolak">
                          <ActionForm
                            action={rejectApplicationByCampus}
                            submitLabel={t('kampus.scholarships.reject.submit')}
                            pendingLabel={t('kampus.scholarships.reject.pending')}
                            variant="destructive"
                            size="sm"
                            className="mt-2 w-64"
                            name={`tolak-kampus-${form}`}
                          >
                            <input type="hidden" name="funder" value={a.funder.code} />
                            <input type="hidden" name="id" value={a.id} />
                            <Field label={t('kampus.scholarships.reject.reason')} htmlFor={`alasan-${form}`}>
                              <Input id={`alasan-${form}`} name="reason" required minLength={5} maxLength={500} />
                            </Field>
                          </ActionForm>
                        </RowAction>
                      </div>
                    ) : null,
                },
              }
            })}
          />
        )}
      </Card>
    </>
  )
}
