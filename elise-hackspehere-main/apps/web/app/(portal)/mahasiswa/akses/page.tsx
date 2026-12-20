import { ClockIcon, EyeOffIcon, FlagIcon, ListChecksIcon, ScrollTextIcon } from 'lucide-react'
import type { Metadata } from 'next'
import type { ReactNode } from 'react'
import { ActionForm } from '@/components/action-form'
import { DataTable } from '@/components/data-table'
import { Card, Empty, Notice, PageHeader } from '@/components/elise'
import { RowAction } from '@/components/row-action'
import { Badge } from '@/components/ui/badge'
import { Field, Select, Textarea } from '@/components/ui/input'
import { type AccessEntry, FLAG_NOTE_MAX, FLAG_REASONS, type FlagReason, holderMark, isDisclosedField } from '@/lib/access-log'
import { requireUser } from '@/lib/auth'
import { config } from '@/lib/config'
import { getI18n, getT, type T } from '@/lib/i18n'
import { studentAccess } from '@/lib/verify-api'
import { flagCheck } from './actions'

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getT())('mahasiswa.access.metaTitle') }
}

const REASON_KEY = {
  'not-applied': 'mahasiswa.access.flag.reason.notApplied',
  'purpose-mismatch': 'mahasiswa.access.flag.reason.purposeMismatch',
  other: 'mahasiswa.access.flag.reason.other',
} as const satisfies Record<FlagReason, string>

const HOLDER_TONE = { confirmed: 'ok', notConfirmed: 'bad', linkOnly: 'outline' } as const

const fieldLabel = (t: T, name: string) => (isDisclosedField(name) ? t(`mahasiswa.access.field.${name}`) : name)

function hostOf(url: string) {
  try {
    return new URL(url).host
  } catch {
    return url
  }
}

function PrivacyNote({ t, host, days }: { t: T; host: string; days: number }) {
  const points: [ReactNode, string][] = [
    [<ScrollTextIcon key="l" />, t('mahasiswa.access.privacy.logged')],
    [<EyeOffIcon key="p" />, t('mahasiswa.access.privacy.public', { host })],
    [<ListChecksIcon key="f" />, t('mahasiswa.access.privacy.fields')],
    [<ClockIcon key="r" />, t('mahasiswa.access.privacy.retention', { days })],
    [<FlagIcon key="g" />, t('mahasiswa.access.privacy.flag')],
  ]
  return (
    <Card title={t('mahasiswa.access.privacy.title')} data-section="privasi">
      <ul className="grid gap-3 text-sm md:grid-cols-2">
        {points.map(([icon, text]) => (
          <li key={text} className="flex items-start gap-3">
            <span className="grid size-7 shrink-0 place-items-center rounded-full bg-accent text-accent-foreground [&_svg]:size-3.5">
              {icon}
            </span>
            <span className="pt-1 text-foreground">{text}</span>
          </li>
        ))}
      </ul>
    </Card>
  )
}

export default async function StudentAccessPage() {
  const user = await requireUser('/mahasiswa/akses')
  const { t, f, locale } = await getI18n()
  const log = await studentAccess(user)
  const host = hostOf(config().verifierUrl)
  const days = log.ok ? log.data.retentionDays : 365
  const entries: AccessEntry[] = log.ok ? log.data.entries : []

  return (
    <>
      <PageHeader label={t('mahasiswa.label', { nim: user.nim ?? '' })} title={t('mahasiswa.access.title')}>
        {t('mahasiswa.access.lead')}
      </PageHeader>
      <PrivacyNote t={t} host={host} days={days} />
      {!log.ok ? (
        <Notice>{log.error}</Notice>
      ) : (
        <Card
          title={t('mahasiswa.access.table.title')}
          description={entries.length > 0 ? t('mahasiswa.access.table.count', { count: entries.length }) : undefined}
          flush={entries.length > 0}
          data-section="riwayat-akses"
        >
          {entries.length === 0 ? (
            <Empty title={t('mahasiswa.access.empty.title')}>
              {log.data.credentials.length === 0 ? t('mahasiswa.access.empty.noCredentials') : t('mahasiswa.access.empty.body')}
            </Empty>
          ) : (
            <DataTable
              name="akses"
              placeholder={t('mahasiswa.access.search')}
              initialSort={{ key: 'when', dir: 'desc' }}
              facets={[
                {
                  key: 'credential',
                  label: t('mahasiswa.access.facet.credential'),
                  options: [
                    { value: 'ijazah', label: t('mahasiswa.access.opt.ijazah') },
                    { value: 'ktm', label: t('mahasiswa.access.opt.ktm') },
                  ],
                },
                {
                  key: 'result',
                  label: t('mahasiswa.access.facet.result'),
                  options: [
                    { value: 'passed', label: t('mahasiswa.access.opt.passed') },
                    { value: 'failed', label: t('mahasiswa.access.opt.failed') },
                  ],
                },
              ]}
              columns={[
                { key: 'organisation', label: t('mahasiswa.access.col.organisation'), sortable: true },
                { key: 'purpose', label: t('mahasiswa.access.col.purpose') },
                { key: 'when', label: t('mahasiswa.access.col.when'), sortable: true },
                { key: 'credential', label: t('mahasiswa.access.col.credential') },
                { key: 'fields', label: t('mahasiswa.access.col.fields') },
                { key: 'result', label: t('mahasiswa.access.col.result') },
                { key: 'holder', label: t('mahasiswa.access.col.holder') },
                { key: 'actions', label: '', align: 'right' },
              ]}
              rows={entries.map(e => {
                const credential = t(`mahasiswa.access.credential.${e.credential.kind}`, { id: String(e.credential.id) })
                const status = locale === 'en' ? e.result.status.en : e.result.status.label
                const holder = holderMark(e)
                return {
                  id: String(e.id),
                  search: `${e.organisation} ${e.purpose ?? ''} ${credential}`,
                  sort: { organisation: e.organisation, when: e.at },
                  facets: { credential: e.credential.kind, result: e.result.valid ? 'passed' : 'failed' },
                  cells: {
                    organisation: (
                      <div className="min-w-36" data-entry={e.id} data-organisation={e.organisation}>
                        <div className="font-medium text-foreground">{e.organisation}</div>
                        {e.endpoint === 'batch' && <div className="text-xs text-muted-foreground">{t('mahasiswa.access.batch')}</div>}
                      </div>
                    ),
                    purpose: e.purpose ? (
                      <span className="block max-w-56 text-foreground" data-purpose>
                        {e.purpose}
                      </span>
                    ) : (
                      <span className="text-muted-foreground italic" data-purpose="">
                        {t('mahasiswa.access.noPurpose')}
                      </span>
                    ),
                    when: <span className="whitespace-nowrap tabular-nums">{f.dateTime(e.at)}</span>,
                    credential: <span className="whitespace-nowrap">{credential}</span>,
                    fields: (
                      <div className="flex max-w-72 flex-wrap gap-1" data-disclosed={e.disclosed.join(',')}>
                        {e.disclosed.map(name => (
                          <Badge key={name} tone="outline" className="text-foreground">
                            {fieldLabel(t, name)}
                          </Badge>
                        ))}
                      </div>
                    ),
                    result: (
                      <Badge tone={e.result.valid ? 'ok' : 'bad'} data-result={e.result.outcome}>
                        {status}
                      </Badge>
                    ),
                    holder: (
                      <Badge tone={HOLDER_TONE[holder]} title={t(`mahasiswa.access.holder.tip.${holder}`)} data-holder={holder}>
                        {t(`mahasiswa.access.holder.${holder}`)}
                      </Badge>
                    ),
                    actions: e.flag ? (
                      <div className="grid justify-items-end gap-1 text-right" data-flagged={e.flag.reason}>
                        <Badge tone="warn">
                          <FlagIcon />
                          {t('mahasiswa.access.flag.flagged', { date: f.date(e.flag.at) })}
                        </Badge>
                        <span className="max-w-48 text-xs text-muted-foreground">{t(REASON_KEY[e.flag.reason])}</span>
                      </div>
                    ) : (
                      <RowAction label={t('mahasiswa.access.flag.open')} data-flag-entry={String(e.id)}>
                        <ActionForm
                          action={flagCheck}
                          submitLabel={t('mahasiswa.access.flag.submit')}
                          pendingLabel={t('mahasiswa.access.flag.pending')}
                          size="sm"
                          className="mt-2 w-72"
                          name={`tandai-${e.id}`}
                        >
                          <input type="hidden" name="entry" value={e.id} />
                          <Field label={t('mahasiswa.access.flag.reason')} htmlFor={`flag-reason-${e.id}`}>
                            <Select id={`flag-reason-${e.id}`} name="reason" required defaultValue="not-applied">
                              {FLAG_REASONS.map(r => (
                                <option key={r} value={r}>
                                  {t(REASON_KEY[r])}
                                </option>
                              ))}
                            </Select>
                          </Field>
                          <Field
                            label={t('mahasiswa.access.flag.note')}
                            hint={t('mahasiswa.access.flag.noteHint')}
                            htmlFor={`flag-note-${e.id}`}
                          >
                            <Textarea id={`flag-note-${e.id}`} name="note" maxLength={FLAG_NOTE_MAX} rows={2} />
                          </Field>
                        </ActionForm>
                      </RowAction>
                    ),
                  },
                }
              })}
            />
          )}
        </Card>
      )}
    </>
  )
}
