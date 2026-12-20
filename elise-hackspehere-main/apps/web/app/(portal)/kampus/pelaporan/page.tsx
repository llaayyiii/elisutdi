import type { Metadata } from 'next'
import type { ReactNode } from 'react'
import { ActionForm } from '@/components/action-form'
import { DocumentCheckHint } from '@/components/document-check'
import { Card, Empty, Hash, Notice, PageHeader, ReportStateBadge, StatusBadge, statusText, TechDetails } from '@/components/elise'
import { FileInput } from '@/components/file-input'
import { pickSemester, SemesterTabs } from '@/components/semester-tabs'
import { Badge } from '@/components/ui/badge'
import { Field, Textarea } from '@/components/ui/input'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { aiStatus } from '@/lib/ai'
import { requireUser } from '@/lib/auth'
import { config, programName } from '@/lib/config'
import { documentsApi } from '@/lib/documents'
import { getI18n, getT } from '@/lib/i18n'
import { can } from '@/lib/permissions'
import { isOpen, roundPhase } from '@/lib/round'
import { campusApi } from '@/lib/services'
import { reportSemester, revealNow } from '../actions'

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getT())('kampus.reporting.metaTitle') }
}

type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> }

function Figure({ label, value }: { label: string; value: ReactNode }) {
  return (
    <div className="rounded-lg border bg-background/50 p-3">
      <dt className="font-mono text-[10px] tracking-wider text-muted-foreground uppercase">{label}</dt>
      <dd className="mt-1 text-xl tabular-nums">{value}</dd>
    </div>
  )
}

export default async function ReportingPage({ searchParams }: Props) {
  const user = await requireUser('/kampus/pelaporan')
  const { t, f, locale } = await getI18n()
  const semesters = config().semesters
  const semester = pickSemester((await searchParams).semester, semesters)
  const api = campusApi(user)
  const [status, reports, docs, ai] = await Promise.all([
    api.status(semester),
    api.reports(semester),
    documentsApi(user).list(),
    aiStatus(user),
  ])
  const evidenceOf = new Map(docs.ok ? docs.data.filter(d => d.kind === 1 && d.reportId).map(d => [d.reportId, d]) : [])
  const admin = can(user, 'campus.report')
  const phase = status.ok ? roundPhase(status.data.round) : 'none'
  const revision = status.ok ? status.data.history.issuer.length > 0 || phase !== 'none' : reports.ok && reports.data.length > 0

  return (
    <>
      <PageHeader label={programName(user.program ?? '')} title={t('kampus.reporting.title')}>
        {t('kampus.reporting.lead')}
      </PageHeader>
      <SemesterTabs base="/kampus/pelaporan" semesters={semesters} current={semester} />

      <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_22rem]">
        <Card
          data-section="status-semester"
          title={t('kampus.reporting.statusTitle', { semester: f.semester(semester) })}
          description={status.ok ? statusText(status.data.status, locale) : undefined}
          actions={status.ok ? <StatusBadge status={status.data.status} /> : undefined}
          contentClassName="grid gap-5"
        >
          {!status.ok ? (
            <Notice>{status.error}</Notice>
          ) : (
            <>
              <div className="flex flex-wrap items-center gap-2 text-sm" data-round={phase}>
                <Badge tone={isOpen(phase) ? 'info' : 'outline'}>
                  {isOpen(phase) ? t('kampus.reporting.round.open') : t('kampus.reporting.round.idle')}
                </Badge>
                <span className="text-muted-foreground">{t(`kampus.reporting.phase.${phase}`)}</span>
              </div>
              <dl className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                <Figure label={t('kampus.reporting.figure.reports')} value={status.data.history.issuer.length} />
                <Figure label={t('kampus.reporting.figure.checks')} value={status.data.history.authority.length} />
                <Figure
                  label={t('kampus.reporting.figure.countDiff')}
                  value={status.data.countDiff === 0 ? t('kampus.reporting.figure.countSame') : t('kampus.reporting.figure.countDiffers')}
                />
              </dl>
              {admin && phase === 'campus-reveal' && (
                <ActionForm
                  action={revealNow}
                  submitLabel={t('kampus.reporting.reveal')}
                  pendingLabel={t('kampus.reporting.revealing')}
                  variant="outline"
                  size="sm"
                  name="buka-segel"
                />
              )}
              <TechDetails
                rows={[
                  [t('kampus.reporting.tech.alignedRoot'), <Hash key="a" value={status.data.alignedRoot} head={12} tail={10} />],
                  [t('kampus.reporting.tech.issuerSeal'), <Hash key="b" value={status.data.round.issuerSeal} head={12} tail={10} />],
                  [t('kampus.reporting.tech.authoritySeal'), <Hash key="c" value={status.data.round.authoritySeal} head={12} tail={10} />],
                  [t('kampus.reporting.tech.countDiff'), String(status.data.countDiff)],
                  [t('kampus.reporting.tech.contract'), 'AcademicAnchor'],
                ]}
              />
            </>
          )}
        </Card>

        <Card
          title={revision ? t('kampus.reporting.sendRevision') : t('kampus.reporting.sendReport')}
          description={revision ? t('kampus.reporting.revisionLead') : t('kampus.reporting.reportLead')}
        >
          {admin ? (
            <ActionForm
              action={reportSemester}
              submitLabel={revision ? t('kampus.reporting.sendRevision') : t('kampus.reporting.sendReport')}
              pendingLabel={t('kampus.reporting.locking')}
              name="lapor"
              keepValues
            >
              <input type="hidden" name="semester" value={semester} />
              <input type="hidden" name="revision" value={revision ? '1' : '0'} />
              {revision && (
                <Field label={t('kampus.reporting.reason')} htmlFor="reason" hint={t('kampus.reporting.reasonHint')}>
                  <Textarea id="reason" name="reason" required maxLength={1000} />
                </Field>
              )}
              {revision && (
                <Field
                  label={t('kampus.reporting.evidence')}
                  htmlFor="evidence"
                  hint={t('kampus.reporting.evidenceHint', { fileHint: t('kampus.reporting.fileHint') })}
                >
                  <FileInput id="evidence" name="evidence" />
                </Field>
              )}
              {revision && <DocumentCheckHint status={ai} what={t('kampus.reporting.checkWhat')} />}
            </ActionForm>
          ) : (
            <p className="text-sm text-muted-foreground">{t('kampus.reporting.adminOnly')}</p>
          )}
        </Card>
      </div>

      <Card title={t('kampus.reporting.history.title')} description={t('kampus.reporting.history.description')} flush>
        {!reports.ok ? (
          <div className="px-5 pb-5">
            <Notice>{reports.error}</Notice>
          </div>
        ) : reports.data.length === 0 ? (
          <div className="px-5 pb-5">
            <Empty title={t('kampus.reporting.history.empty')} />
          </div>
        ) : (
          <Table data-table="riwayat-laporan">
            <TableHeader>
              <TableRow className="hover:bg-transparent">
                <TableHead>{t('kampus.reporting.history.col.time')}</TableHead>
                <TableHead>{t('kampus.reporting.history.col.state')}</TableHead>
                <TableHead className="text-right">{t('kampus.reporting.history.col.count')}</TableHead>
                <TableHead>{t('kampus.reporting.history.col.fingerprint')}</TableHead>
                <TableHead>{t('kampus.reporting.history.col.feeder')}</TableHead>
                <TableHead>{t('kampus.reporting.history.col.reason')}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {reports.data.map(r => (
                <TableRow key={r.id}>
                  <TableCell className="whitespace-nowrap">{f.dateTime(r.created_at)}</TableCell>
                  <TableCell>
                    <ReportStateBadge state={r.state} />
                    {r.error && <p className="mt-1 max-w-56 text-xs text-bad-foreground">{r.error}</p>}
                  </TableCell>
                  <TableCell
                    className="text-right tabular-nums"
                    data-leaves={r.count}
                    title={
                      r.recordCount !== undefined && r.recordCount !== r.count
                        ? t('kampus.reporting.history.leaves', { count: r.count })
                        : undefined
                    }
                  >
                    {r.recordCount ?? r.count}
                  </TableCell>
                  <TableCell>
                    <Hash value={r.root} />
                  </TableCell>
                  <TableCell className="font-mono text-xs">#{r.feeder_id}</TableCell>
                  <TableCell className="max-w-72 min-w-48 text-sm">
                    {r.reason || <span className="text-muted-foreground">{t('kampus.reporting.history.first')}</span>}
                    {evidenceOf.get(r.id) ? (
                      <a
                        href={`/kampus/dokumen/${evidenceOf.get(r.id)?.sha256}`}
                        className="mt-1 block text-xs font-medium text-primary hover:underline"
                        data-evidence={r.id}
                        download
                      >
                        {evidenceOf.get(r.id)?.revoked
                          ? t('kampus.reporting.history.evidenceRevoked')
                          : t('kampus.reporting.history.evidenceDownload')}
                      </a>
                    ) : (
                      r.reason && (
                        <Badge tone="warn" className="mt-1">
                          {t('kampus.reporting.history.noEvidence')}
                        </Badge>
                      )
                    )}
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
