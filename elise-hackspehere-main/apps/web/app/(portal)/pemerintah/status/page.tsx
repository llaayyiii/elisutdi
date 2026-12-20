import { REPORT_STATUS, termLabel } from '@elise/credentials/labels'
import { DataTable } from '@/components/data-table'
import { Card, Notice, PageHeader, Stat, StatusBadge } from '@/components/elise'
import { ExportMenu } from '@/components/export-menu'
import { Badge } from '@/components/ui/badge'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { aiApi } from '@/lib/ai'
import { requireUser } from '@/lib/auth'
import { chainConfigured, objectionCounts, registeredPrograms, statusGrid } from '@/lib/chain'
import { config, programName } from '@/lib/config'
import { revisionSummaries } from '@/lib/documents'
import { getI18n, getT } from '@/lib/i18n'
import { exportOptions } from '@/lib/reports/sources'

export async function generateMetadata() {
  return { title: (await getT())('pemerintah.status.metaTitle') }
}

const REPORTED = ['SELARAS', 'MENUNGGU', 'SELISIH'] as const

export default async function ProgramStatusPage() {
  const user = await requireUser('/pemerintah/status')
  const { t, f, locale } = await getI18n()
  const c = config()
  const options = exportOptions()
  const statusText = (v: string) =>
    (REPORTED as readonly string[]).includes(v)
      ? termLabel(REPORT_STATUS[v as (typeof REPORTED)[number]], locale)
      : v === 'BELUM'
        ? t('pemerintah.status.notReported')
        : v
  const header = (
    <PageHeader
      label={t('pemerintah.area')}
      title={t('pemerintah.status.title')}
      actions={
        <ExportMenu
          name="status-prodi"
          action="/pemerintah/ekspor/status-prodi"
          filters={[
            { name: 'prodi', label: t('common.word.program'), options: options.programs },
            {
              name: 'semester',
              label: t('common.word.semester'),
              options: options.semesters,
            },
            {
              name: 'status',
              label: t('common.word.status'),
              options: options.statuses.map(o => ({ ...o, label: statusText(o.value) })),
            },
          ]}
        />
      }
    >
      {t('pemerintah.status.lead')}
    </PageHeader>
  )
  if (!chainConfigured())
    return (
      <>
        {header}
        <Notice>{t('pemerintah.status.notConfigured')}</Notice>
      </>
    )
  let programs: string[]
  try {
    programs = [...new Set([...registeredPrograms(), ...c.campuses.map(x => x.program)])].sort()
  } catch (e) {
    return (
      <>
        {header}
        <Notice>{(e as Error).message}</Notice>
      </>
    )
  }
  const ai = aiApi(user)
  const [grid, revisions, objections, checks] = await Promise.all([
    statusGrid(programs, c.semesters),
    revisionSummaries(user),
    objectionCounts(programs).then(
      rows => ({ ok: true as const, rows }),
      (e: Error) => ({ ok: false as const, error: e.message.split('\n')[0] ?? t('pemerintah.status.readFailed') }),
    ),
    ai.configured ? ai.summary() : Promise.resolve(null),
  ])
  const stateOf = (g: (typeof grid)[number]) => (!g.ok ? 'GALAT' : g.reports === 0 && !g.openRound ? 'BELUM' : g.status)
  const count = (s: string) => grid.filter(g => stateOf(g) === s).length

  return (
    <>
      {header}
      <div className="grid grid-cols-2 gap-3 md:gap-4 xl:grid-cols-4">
        <Stat label={statusText('SELARAS')} value={count('SELARAS')} hint={t('pemerintah.status.hint.aligned')} />
        <Stat label={statusText('MENUNGGU')} value={count('MENUNGGU')} hint={t('pemerintah.status.hint.waiting')} />
        <Stat
          label={statusText('SELISIH')}
          value={<span className={count('SELISIH') ? 'text-bad-foreground' : ''}>{count('SELISIH')}</span>}
          hint={t('pemerintah.status.hint.differs')}
        />
        <Stat
          label={t('pemerintah.status.notReported')}
          value={count('BELUM')}
          hint={t('pemerintah.status.hint.notReported', { total: grid.length })}
        />
      </div>
      <Card
        title={t('pemerintah.status.grid.title')}
        description={t('pemerintah.status.grid.lead', {
          programs: t('pemerintah.status.grid.programs', { count: programs.length }),
          semesters: t('pemerintah.status.grid.semesters', { count: c.semesters.length }),
        })}
        flush
        contentClassName="pt-1"
      >
        <DataTable
          name="status-prodi"
          placeholder={t('pemerintah.status.grid.search')}
          empty={t('pemerintah.status.grid.empty')}
          pageSize={25}
          facets={[
            {
              key: 'state',
              label: t('common.word.status'),
              options: [...REPORTED, 'BELUM'].map(v => ({ value: v, label: statusText(v) })),
            },
          ]}
          columns={[
            { key: 'program', label: t('common.word.program'), sortable: true },
            { key: 'semester', label: t('common.word.semester'), sortable: true },
            { key: 'status', label: t('common.word.status') },
            { key: 'counts', label: t('pemerintah.status.col.counts'), align: 'right' },
            { key: 'round', label: t('pemerintah.status.col.round') },
            { key: 'last', label: t('pemerintah.status.col.last'), sortable: true },
          ]}
          rows={grid.map(g => ({
            id: `${g.program}#${g.semester}`,
            search: `${programName(g.program)} ${g.program} ${f.semester(g.semester)} ${g.semester}`,
            sort: { program: programName(g.program), semester: g.semester, last: g.ok ? (g.lastAt ?? 0) : 0 },
            facets: { state: stateOf(g) },
            cells: g.ok
              ? {
                  program: <span className="block min-w-44">{programName(g.program)}</span>,
                  semester: <span className="whitespace-nowrap">{f.semester(g.semester)}</span>,
                  status:
                    g.reports === 0 && !g.openRound ? (
                      <Badge tone="outline">{t('pemerintah.status.notReported')}</Badge>
                    ) : (
                      <StatusBadge status={g.status} />
                    ),
                  counts: (
                    <span className="whitespace-nowrap tabular-nums">
                      {g.reports} / {g.checks}
                    </span>
                  ),
                  round: g.openRound ? (
                    <Badge tone="info">{t('pemerintah.status.underReview')}</Badge>
                  ) : (
                    <span className="text-muted-foreground">-</span>
                  ),
                  last: <span className="whitespace-nowrap">{f.dateTime(g.lastAt)}</span>,
                }
              : {
                  program: <span className="block min-w-44">{programName(g.program)}</span>,
                  semester: <span className="whitespace-nowrap">{f.semester(g.semester)}</span>,
                  status: <Badge tone="bad">{t('pemerintah.status.unreadable')}</Badge>,
                  counts: '-',
                  round: <span className="text-xs text-bad-foreground">{g.error}</span>,
                  last: '-',
                },
          }))}
        />
      </Card>
      <Card
        data-section="revisi-tanpa-bukti"
        title={t('pemerintah.status.revisions.title')}
        description={t('pemerintah.status.revisions.lead')}
        flush
      >
        {revisions.length === 0 ? (
          <p className="px-5 pb-5 text-sm text-muted-foreground">{t('pemerintah.status.revisions.noServices')}</p>
        ) : (
          <Table data-table="revisi-bukti">
            <TableHeader>
              <TableRow className="hover:bg-transparent">
                <TableHead>{t('common.word.program')}</TableHead>
                <TableHead className="text-right">{t('pemerintah.status.revisions.col.revisions')}</TableHead>
                <TableHead className="text-right">{t('pemerintah.status.revisions.col.changed')}</TableHead>
                <TableHead className="text-right">{t('pemerintah.status.revisions.col.withoutEvidence')}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {revisions.map(({ program, result: r }) => (
                <TableRow key={program} data-row={program}>
                  <TableCell className="min-w-44">{programName(program)}</TableCell>
                  {r.ok ? (
                    <>
                      <TableCell className="text-right tabular-nums">{r.data.revisions}</TableCell>
                      <TableCell className="text-right tabular-nums">{r.data.changedGrades}</TableCell>
                      <TableCell className="text-right">
                        {r.data.changedWithoutEvidence > 0 ? (
                          <Badge tone="warn" data-without={r.data.changedWithoutEvidence}>
                            {t('pemerintah.status.revisions.badge', {
                              grades: t('pemerintah.status.revisions.grades', { count: r.data.changedWithoutEvidence }),
                              revisions: t('pemerintah.status.revisions.revisions', { count: r.data.revisionsWithoutEvidence }),
                            })}
                          </Badge>
                        ) : (
                          <span className="text-muted-foreground tabular-nums" data-without="0">
                            0
                          </span>
                        )}
                      </TableCell>
                    </>
                  ) : (
                    <TableCell colSpan={3} className="text-right text-xs text-bad-foreground">
                      {r.error}
                    </TableCell>
                  )}
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </Card>
      <Card
        data-section="pemeriksa-dokumen"
        title={t('pemerintah.status.checks.title')}
        description={t('pemerintah.status.checks.lead')}
        flush
      >
        {!checks ? (
          <p className="px-5 pb-5 text-sm text-muted-foreground">{t('pemerintah.status.checks.notConfigured')}</p>
        ) : !checks.ok ? (
          <div className="px-5 pb-5">
            <Notice>{checks.error}</Notice>
          </div>
        ) : checks.data.length === 0 ? (
          <p className="px-5 pb-5 text-sm text-muted-foreground">{t('pemerintah.status.checks.empty')}</p>
        ) : (
          <Table data-table="pemeriksa-dokumen">
            <TableHeader>
              <TableRow className="hover:bg-transparent">
                <TableHead>{t('common.word.program')}</TableHead>
                <TableHead className="text-right">{t('pemerintah.status.checks.col.checked')}</TableHead>
                <TableHead className="text-right">{t('pemerintah.status.checks.col.match')}</TableHead>
                <TableHead className="text-right">{t('pemerintah.status.checks.col.mismatch')}</TableHead>
                <TableHead className="text-right">{t('pemerintah.status.checks.col.unreadable')}</TableHead>
                <TableHead className="text-right">{t('pemerintah.status.checks.col.proceeded')}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {checks.data.map(r => (
                <TableRow key={r.program} data-row={r.program}>
                  <TableCell className="min-w-44">{programName(r.program)}</TableCell>
                  <TableCell className="text-right tabular-nums">{r.checked}</TableCell>
                  <TableCell className="text-right tabular-nums">{r.cocok}</TableCell>
                  <TableCell className="text-right tabular-nums" data-count="mismatch">
                    {r.tidakCocok ? <Badge tone="bad">{r.tidakCocok}</Badge> : 0}
                  </TableCell>
                  <TableCell className="text-right tabular-nums">{r.tidakTerbaca}</TableCell>
                  <TableCell className="text-right tabular-nums" data-count="proceeded">
                    {r.proceeded}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </Card>
      <Card
        title={t('pemerintah.status.objections.title')}
        description={t('pemerintah.status.objections.lead')}
        flush
        data-section="keberatan-prodi"
      >
        {!objections.ok ? (
          <div className="px-5 pb-5">
            <Notice>{objections.error}</Notice>
          </div>
        ) : (
          <Table data-table="keberatan-prodi">
            <TableHeader>
              <TableRow className="hover:bg-transparent">
                <TableHead>{t('common.word.program')}</TableHead>
                <TableHead className="text-right">{t('pemerintah.status.objections.col.open')}</TableHead>
                <TableHead className="text-right">{t('pemerintah.status.objections.col.overdue')}</TableHead>
                <TableHead className="text-right">{t('pemerintah.status.objections.col.escalated')}</TableHead>
                <TableHead className="text-right">{t('pemerintah.status.objections.col.resolved')}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {objections.rows.map(r => (
                <TableRow key={r.program} data-row={r.program}>
                  <TableCell className="min-w-44">{programName(r.program)}</TableCell>
                  <TableCell className="text-right tabular-nums" data-count="open">
                    {r.open}
                  </TableCell>
                  <TableCell className="text-right tabular-nums" data-count="overdue">
                    {r.overdue ? <Badge tone="bad">{r.overdue}</Badge> : 0}
                  </TableCell>
                  <TableCell className="text-right tabular-nums">{r.escalated}</TableCell>
                  <TableCell className="text-right tabular-nums" data-count="resolved">
                    {r.resolved}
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
