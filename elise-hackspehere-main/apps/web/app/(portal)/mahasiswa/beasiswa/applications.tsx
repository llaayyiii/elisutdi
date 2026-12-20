// The student's side of scholarship applications: open windows from every funder (apply with a statement and an
// optional document) and the student's own applications with their status and, when rejected, the reason.
import { ActionForm } from '@/components/action-form'
import { ApplicationBadge } from '@/components/application-badge'
import { Banner, Card, Notice } from '@/components/elise'
import { FileInput } from '@/components/file-input'
import { FundBadge } from '@/components/payment-badges'
import { Field, Textarea } from '@/components/ui/input'
import { getI18n } from '@/lib/i18n'
import type { PortalUser } from '@/lib/permissions'
import { fromEveryFunder, STATEMENT_MAX, STATEMENT_MIN } from '@/lib/scholarships'
import type { DisbursementState } from '@/lib/services'
import { applyScholarship } from './actions'

export async function ScholarshipApplications({ user }: { user: PortalUser }) {
  const { t, f } = await getI18n()
  const [windows, mine] = await Promise.all([fromEveryFunder(user, api => api.windows()), fromEveryFunder(user, api => api.applications())])
  const errors = [...new Set([...windows.errors, ...mine.errors])]
  const applied = new Set(mine.items.map(a => `${a.funder.code}#${a.windowId}`))
  if (windows.items.length === 0 && mine.items.length === 0 && errors.length === 0) return null
  return (
    <Card
      title={t('mahasiswa.apply.title')}
      description={t('mahasiswa.apply.lead')}
      contentClassName="grid gap-5"
      data-section="pengajuan-beasiswa"
    >
      {errors.length > 0 && <Notice>{errors.join(' · ')}</Notice>}
      {windows.items.map(w => {
        const key = `${w.funder.code}#${w.id}`
        return (
          <div key={key} className="grid gap-3 rounded-lg border p-4" data-window={key}>
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <div>
                <p className="font-medium">{w.title}</p>
                <p className="text-xs text-muted-foreground">
                  {t('mahasiswa.apply.window', {
                    fund: w.fundName ?? w.fundCode ?? t('mahasiswa.funds.fallbackName'),
                    funder: w.funder.name,
                    semester: f.semester(w.semester),
                    amount: f.rupiah(w.allowance),
                  })}
                  {w.closesAt ? t('mahasiswa.apply.closes', { date: f.dateTime(w.closesAt) }) : ''}
                </p>
              </div>
            </div>
            <p className="text-sm whitespace-pre-line">{w.criteria}</p>
            {applied.has(key) ? (
              <p className="text-sm text-muted-foreground">{t('mahasiswa.apply.applied')}</p>
            ) : (
              <ActionForm
                action={applyScholarship}
                submitLabel={t('mahasiswa.apply.submit')}
                pendingLabel={t('mahasiswa.apply.pending')}
                name={`ajukan-${w.funder.code.toLowerCase()}-${w.id}`}
              >
                <input type="hidden" name="funder" value={w.funder.code} />
                <input type="hidden" name="window" value={w.id} />
                <Field
                  label={t('mahasiswa.apply.statement')}
                  htmlFor={`statement-${key}`}
                  hint={t('mahasiswa.apply.statementHint', { min: STATEMENT_MIN, max: STATEMENT_MAX })}
                >
                  <Textarea
                    id={`statement-${key}`}
                    name="statement"
                    required
                    minLength={STATEMENT_MIN}
                    maxLength={STATEMENT_MAX}
                    rows={4}
                  />
                </Field>
                <Field label={t('mahasiswa.apply.document')} htmlFor={`document-${key}`} hint={t('mahasiswa.apply.documentHint')}>
                  <FileInput id={`document-${key}`} name="document" />
                </Field>
              </ActionForm>
            )}
          </div>
        )
      })}
      {mine.items.length > 0 && (
        <div className="grid gap-2">
          <p className="text-sm font-medium">{t('mahasiswa.apply.mine')}</p>
          <ul className="divide-y rounded-lg border">
            {mine.items.map(a => (
              <li key={`${a.funder.code}#${a.id}`} className="grid gap-1.5 px-4 py-3 text-sm" data-application={`${a.funder.code}#${a.id}`}>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-medium">
                    {a.windowTitle} <span className="font-normal text-muted-foreground">· {a.funder.name}</span>
                  </span>
                  <span className="flex flex-wrap gap-1.5">
                    <ApplicationBadge status={a.status} />
                    {a.onChain && a.onChain !== 'AUTHORIZED' && <FundBadge state={a.onChain as DisbursementState} />}
                  </span>
                </div>
                <p className="text-xs text-muted-foreground">
                  {t('mahasiswa.apply.filed', { date: f.dateTime(a.createdAt) })}
                  {a.document ? t('mahasiswa.apply.file', { name: a.document.name }) : ''}
                </p>
                {a.status === 'DITOLAK' && a.rejection ? (
                  <Banner tone="bad" data-rejection={a.rejection.by}>
                    {a.rejection.by === 'kampus'
                      ? t('mahasiswa.apply.rejectedByCampus', { reason: a.rejection.reason })
                      : t('mahasiswa.apply.rejectedByFunder', { reason: a.rejection.reason })}
                  </Banner>
                ) : (
                  a.status !== 'DITOLAK' && <p className="text-xs text-muted-foreground">{t(`mahasiswa.apply.next.${a.status}`)}</p>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}
    </Card>
  )
}
