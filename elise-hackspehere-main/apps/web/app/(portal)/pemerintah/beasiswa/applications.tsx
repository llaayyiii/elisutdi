// The funder's side of scholarship applications: application windows (open one for a fund and semester with plain
// criteria, close it) and every application with facets, its statement and supporting document, and Setujui / Tolak
// for the officers of that funder. Approving authorizes on EducationFund; paying is the batch's "Cairkan".
import { APPLICATION_STATUS, termLabel } from '@elise/credentials/labels'
import Link from 'next/link'
import { ActionForm } from '@/components/action-form'
import { ApplicationBadge } from '@/components/application-badge'
import { DataTable } from '@/components/data-table'
import { Card, Empty, Notice } from '@/components/elise'
import { FundBadge } from '@/components/payment-badges'
import { RowAction } from '@/components/row-action'
import { Badge } from '@/components/ui/badge'
import { Field, Input, Select, Textarea } from '@/components/ui/input'
import { config, type FundService, programName } from '@/lib/config'
import { getI18n } from '@/lib/i18n'
import { canManageFund, type PortalUser } from '@/lib/permissions'
import { APPLICATION_STATUSES, fromEveryFunder } from '@/lib/scholarships'
import type { DisbursementState, Fund } from '@/lib/services'
import { approveApplication, closeApplicationWindow, openApplicationWindow, rejectApplication } from './application-actions'

export async function FunderApplications({ user, funds }: { user: PortalUser; funds: (Fund & { funder: FundService })[] }) {
  const { t, f, locale } = await getI18n()
  const statusLabel = (s: (typeof APPLICATION_STATUSES)[number]) => termLabel(APPLICATION_STATUS[s], locale)
  const [windows, apps] = await Promise.all([fromEveryFunder(user, api => api.windows()), fromEveryFunder(user, api => api.applications())])
  const errors = [...new Set([...windows.errors, ...apps.errors])]
  const managed = [...new Map(funds.filter(f => canManageFund(user, f.funder)).map(f => [f.funder.code, f.funder])).values()]
  const programs = [...new Set(apps.items.map(a => a.program))].sort()
  const funders = [...new Map(apps.items.map(a => [a.funder.code, a.funder])).values()]

  return (
    <>
      <Card
        title={t('pemerintah.funds.apps.windows.title')}
        description={t('pemerintah.funds.apps.windows.lead')}
        flush
        data-section="jendela-pengajuan"
      >
        {errors.length > 0 && (
          <div className="px-5 pb-4">
            <Notice>{errors.join(' · ')}</Notice>
          </div>
        )}
        {windows.items.length === 0 ? (
          <div className="px-5 pb-5">
            <Empty title={t('pemerintah.funds.apps.windows.empty')} />
          </div>
        ) : (
          <DataTable
            name="jendela"
            placeholder={t('pemerintah.funds.apps.windows.search')}
            columns={[
              { key: 'title', label: t('pemerintah.funds.apps.col.window') },
              { key: 'semester', label: t('common.word.semester') },
              { key: 'counts', label: t('pemerintah.funds.apps.col.applications'), align: 'right' },
              { key: 'state', label: t('common.word.status') },
              { key: 'action', label: '' },
            ]}
            rows={windows.items.map(w => ({
              id: `${w.funder.code}#${w.id}`,
              search: `${w.title} ${w.fundName ?? ''} ${w.funder.name}`,
              cells: {
                title: (
                  <div className="min-w-52">
                    <div className="font-medium">{w.title}</div>
                    <div className="text-xs text-muted-foreground">
                      {t('pemerintah.funds.apps.windowTerms', {
                        fund: w.fundName ?? w.fundCode ?? '-',
                        funder: w.funder.name,
                        allowance: f.rupiah(w.allowance),
                        golongan: String(w.golongan),
                      })}
                    </div>
                    <div className="mt-1 line-clamp-2 max-w-md text-xs text-muted-foreground">{w.criteria}</div>
                  </div>
                ),
                semester: <span className="whitespace-nowrap">{f.semester(w.semester)}</span>,
                counts: (
                  <span className="text-xs whitespace-nowrap tabular-nums">
                    {w.counts
                      ? APPLICATION_STATUSES.map(s => `${f.number(w.counts?.[s] ?? 0)} ${statusLabel(s).toLowerCase()}`).join(' · ')
                      : '-'}
                  </span>
                ),
                state: w.open ? (
                  <Badge tone="ok">
                    {w.closesAt ? t('pemerintah.funds.apps.openUntil', { date: f.dateTime(w.closesAt) }) : t('pemerintah.funds.apps.open')}
                  </Badge>
                ) : (
                  <Badge tone="outline">{t('pemerintah.funds.apps.closed')}</Badge>
                ),
                action:
                  w.open && canManageFund(user, w.funder) ? (
                    <ActionForm
                      action={closeApplicationWindow}
                      submitLabel={t('pemerintah.funds.apps.close')}
                      pendingLabel={t('pemerintah.funds.apps.closing')}
                      size="sm"
                      variant="outline"
                      name={`tutup-jendela-${w.funder.code.toLowerCase()}-${w.id}`}
                    >
                      <input type="hidden" name="funder" value={w.funder.code} />
                      <input type="hidden" name="window" value={w.id} />
                    </ActionForm>
                  ) : null,
              },
            }))}
          />
        )}
        {managed.map(funder => {
          const own = funds.filter(x => x.funder.code === funder.code && x.state === 'created')
          if (own.length === 0) return null
          return (
            <details key={funder.code} className="border-t px-5 py-4 text-sm">
              <summary className="cursor-pointer text-primary">
                {t('pemerintah.funds.apps.openForm.summary', { funder: funder.name })}
              </summary>
              <ActionForm
                action={openApplicationWindow}
                submitLabel={t('pemerintah.funds.apps.openForm.submit')}
                pendingLabel={t('pemerintah.funds.apps.openForm.pending')}
                name={`jendela-baru-${funder.code.toLowerCase()}`}
                className="mt-3 max-w-2xl"
              >
                <input type="hidden" name="funder" value={funder.code} />
                <div className="grid grid-cols-2 gap-3">
                  <Field label={t('pemerintah.funds.field.fund')} htmlFor={`w-fund-${funder.code}`}>
                    <Select id={`w-fund-${funder.code}`} name="fundId" defaultValue={own[0]?.fund_id}>
                      {own.map(x => (
                        <option key={x.fund_id} value={x.fund_id}>
                          {x.name}
                        </option>
                      ))}
                    </Select>
                  </Field>
                  <Field label={t('pemerintah.funds.apps.field.semester')} htmlFor={`w-sem-${funder.code}`}>
                    <Select id={`w-sem-${funder.code}`} name="semester" defaultValue={config().semesters.at(-1)}>
                      {config().semesters.map(s => (
                        <option key={s} value={s}>
                          {f.semester(s)}
                        </option>
                      ))}
                    </Select>
                  </Field>
                  <Field label={t('pemerintah.funds.field.allowance')} htmlFor={`w-allow-${funder.code}`}>
                    <Input id={`w-allow-${funder.code}`} name="allowance" inputMode="numeric" defaultValue="950000" className="font-mono" />
                  </Field>
                  <Field label={t('pemerintah.funds.field.golongan')} htmlFor={`w-gol-${funder.code}`}>
                    <Input id={`w-gol-${funder.code}`} name="golongan" type="number" min={0} max={255} defaultValue={3} />
                  </Field>
                  <Field label={t('pemerintah.funds.apps.field.title')} htmlFor={`w-title-${funder.code}`} className="col-span-2">
                    <Input
                      id={`w-title-${funder.code}`}
                      name="title"
                      required
                      maxLength={120}
                      placeholder={t('pemerintah.funds.apps.field.titlePlaceholder', {
                        fund: own[0]?.name ?? t('pemerintah.funds.apps.field.titleFallback'),
                      })}
                    />
                  </Field>
                  <Field label={t('pemerintah.funds.apps.field.closes')} htmlFor={`w-close-${funder.code}`}>
                    <Input id={`w-close-${funder.code}`} name="closesOn" type="date" />
                  </Field>
                </div>
                <Field
                  label={t('pemerintah.funds.apps.field.criteria')}
                  htmlFor={`w-crit-${funder.code}`}
                  hint={t('pemerintah.funds.apps.field.criteriaHint')}
                >
                  <Textarea id={`w-crit-${funder.code}`} name="criteria" required minLength={10} maxLength={2000} rows={3} />
                </Field>
              </ActionForm>
            </details>
          )
        })}
      </Card>

      <Card
        title={t('pemerintah.funds.apps.list.title')}
        description={t('pemerintah.funds.apps.list.lead')}
        flush
        contentClassName="pt-1"
        data-section="pengajuan-beasiswa"
      >
        {apps.items.length === 0 ? (
          <div className="px-5 pb-5">
            <Empty title={t('pemerintah.funds.apps.list.empty')} />
          </div>
        ) : (
          <DataTable
            name="pengajuan"
            placeholder={t('pemerintah.funds.apps.list.search')}
            initialSort={{ key: 'at', dir: 'desc' }}
            facets={[
              {
                key: 'status',
                label: t('common.word.status'),
                options: APPLICATION_STATUSES.map(s => ({ value: s, label: statusLabel(s) })),
              },
              { key: 'funder', label: t('pemerintah.funds.col.funder'), options: funders.map(x => ({ value: x.code, label: x.name })) },
              { key: 'program', label: t('common.word.program'), options: programs.map(p => ({ value: p, label: programName(p) })) },
            ]}
            columns={[
              { key: 'student', label: t('common.word.student') },
              { key: 'window', label: t('pemerintah.funds.apps.col.window') },
              { key: 'statement', label: t('pemerintah.funds.apps.col.statement') },
              { key: 'status', label: t('common.word.status') },
              { key: 'at', label: t('pemerintah.funds.apps.col.submitted'), sortable: true },
              { key: 'action', label: '' },
            ]}
            rows={apps.items.map(a => {
              const manage = canManageFund(user, a.funder)
              const form = `${a.funder.code.toLowerCase()}-${a.id}`
              return {
                id: `${a.funder.code}#${a.id}`,
                search: `${a.nim} ${a.windowTitle} ${programName(a.program)} ${a.fundName ?? ''}`,
                sort: { at: a.createdAt },
                facets: { status: a.status, funder: a.funder.code, program: a.program },
                cells: {
                  student: (
                    <div className="min-w-32" data-nim={a.nim}>
                      <div className="font-mono text-sm">{a.nim}</div>
                      <div className="text-xs text-muted-foreground">{programName(a.program)}</div>
                    </div>
                  ),
                  window: (
                    <div className="min-w-40">
                      <div>{a.windowTitle}</div>
                      <div className="text-xs text-muted-foreground">
                        {a.funder.name} · {f.semester(a.semester)}
                      </div>
                    </div>
                  ),
                  statement: (
                    <div className="grid max-w-80 gap-1">
                      <span className="line-clamp-3 text-xs">{a.statement}</span>
                      {a.document && (
                        <Link
                          href={`/pemerintah/beasiswa/berkas/${encodeURIComponent(a.funder.code)}/${a.id}`}
                          className="text-xs font-medium text-primary hover:underline"
                          data-application-document={a.id}
                        >
                          {t('pemerintah.funds.apps.document', { name: a.document.name })}
                        </Link>
                      )}
                    </div>
                  ),
                  status: (
                    <div className="grid max-w-64 gap-1">
                      <span className="flex flex-wrap gap-1.5">
                        <ApplicationBadge status={a.status} />
                        {a.onChain && <FundBadge state={a.onChain as DisbursementState} />}
                      </span>
                      {a.campus && (
                        <span className="text-xs text-muted-foreground">
                          {t('pemerintah.funds.apps.campusActive', { semester: f.semester(a.campus.semester) })}
                        </span>
                      )}
                      {a.rejection && (
                        <span className="text-xs text-muted-foreground">
                          {a.rejection.by === 'kampus'
                            ? t('pemerintah.funds.apps.rejectedByCampus', { reason: a.rejection.reason })
                            : t('pemerintah.funds.apps.rejectedByFunder', { reason: a.rejection.reason })}
                        </span>
                      )}
                      {a.error && <span className="text-xs text-bad-foreground">{a.error}</span>}
                      {a.batchId && a.status === 'DISETUJUI' && (
                        <Link
                          href={`/pemerintah/beasiswa?pemberi=${encodeURIComponent(a.funder.code)}&batch=${a.batchId}`}
                          className="text-xs font-medium text-primary hover:underline"
                        >
                          {t('pemerintah.funds.apps.viewBatch')}
                        </Link>
                      )}
                    </div>
                  ),
                  at: <span className="whitespace-nowrap">{f.dateTime(a.createdAt)}</span>,
                  action:
                    manage && (a.status === 'DIAJUKAN' || a.status === 'DIVERIFIKASI_KAMPUS') ? (
                      <div className="flex flex-col items-end gap-2">
                        {a.status === 'DIVERIFIKASI_KAMPUS' && (
                          <ActionForm
                            action={approveApplication}
                            submitLabel={t('common.action.approve')}
                            pendingLabel={t('pemerintah.funds.apps.approving')}
                            size="sm"
                            name={`setujui-${form}`}
                          >
                            <input type="hidden" name="funder" value={a.funder.code} />
                            <input type="hidden" name="id" value={a.id} />
                            <input type="hidden" name="nim" value={a.nim} />
                          </ActionForm>
                        )}
                        <RowAction label={t('pemerintah.funds.apps.reject')} destructive>
                          <ActionForm
                            action={rejectApplication}
                            submitLabel={t('pemerintah.funds.apps.rejectSubmit')}
                            pendingLabel={t('pemerintah.funds.apps.rejecting')}
                            variant="destructive"
                            size="sm"
                            className="mt-2 w-64"
                            name={`tolak-${form}`}
                          >
                            <input type="hidden" name="funder" value={a.funder.code} />
                            <input type="hidden" name="id" value={a.id} />
                            <Field label={t('common.word.reason')} htmlFor={`tolak-alasan-${form}`}>
                              <Input id={`tolak-alasan-${form}`} name="reason" required minLength={5} maxLength={500} />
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
