import type { Metadata } from 'next'
import { DataTable } from '@/components/data-table'
import { Card, Notice, PageHeader } from '@/components/elise'
import { pickSemester, SemesterTabs } from '@/components/semester-tabs'
import { Badge } from '@/components/ui/badge'
import { requireUser } from '@/lib/auth'
import { config, programName } from '@/lib/config'
import { gradeImportApi } from '@/lib/grade-import'
import { getI18n, getT } from '@/lib/i18n'
import { can } from '@/lib/permissions'
import { campusApi } from '@/lib/services'
import { commitImport, previewImport } from './actions'
import { GradeImport } from './import-form'

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getT())('kampus.grades.metaTitle') }
}

type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> }

export default async function GradesPage({ searchParams }: Props) {
  const user = await requireUser('/kampus/nilai')
  const { t, f } = await getI18n()
  const semesters = config().semesters
  const semester = pickSemester((await searchParams).semester, semesters)
  const admin = can(user, 'grades.import')
  const [res, history] = await Promise.all([campusApi(user).grades(semester), gradeImportApi(user).history()])
  const students = res.ok ? new Set(res.data.grades.map(g => g.nim)).size : 0
  const graduated = new Set(res.ok ? res.data.graduations.map(g => g.nim) : [])
  const letters = res.ok ? [...new Set(res.data.grades.map(g => g.letter))].sort() : []

  return (
    <>
      <PageHeader label={programName(user.program ?? '')} title={t('kampus.grades.title')}>
        {t('kampus.grades.lead')}
        {admin && t('kampus.grades.leadImport')}
      </PageHeader>
      <SemesterTabs base="/kampus/nilai" semesters={semesters} current={semester} />
      {!res.ok ? (
        <Notice>{res.error}</Notice>
      ) : (
        <Card
          title={t('kampus.grades.cardTitle', { semester: f.semester(semester) })}
          description={t('kampus.grades.cardDescription', { grades: res.data.grades.length, students, graduations: graduated.size })}
          flush
          contentClassName="pt-1"
        >
          <DataTable
            name="nilai"
            placeholder={t('kampus.grades.search')}
            empty={t('kampus.grades.empty')}
            initialSort={{ key: 'nim', dir: 'asc' }}
            facets={[
              { key: 'letter', label: t('kampus.grades.facet.letter'), options: letters.map(l => ({ value: l, label: l })) },
              {
                key: 'version',
                label: t('kampus.grades.facet.version'),
                options: [
                  { value: 'awal', label: t('kampus.grades.opt.original') },
                  { value: 'revisi', label: t('kampus.grades.opt.revised') },
                ],
              },
            ]}
            columns={[
              { key: 'nim', label: t('kampus.grades.col.nim'), sortable: true },
              { key: 'name', label: t('kampus.grades.col.name'), sortable: true },
              { key: 'course', label: t('kampus.grades.col.course'), sortable: true },
              { key: 'credits', label: t('kampus.grades.col.credits'), align: 'right' },
              { key: 'letter', label: t('kampus.grades.col.letter'), sortable: true },
              { key: 'score', label: t('kampus.grades.col.score'), align: 'right', sortable: true },
              { key: 'version', label: t('kampus.grades.col.version'), align: 'right' },
            ]}
            rows={res.data.grades.map(g => ({
              id: `${g.nim}-${g.courseCode}`,
              search: `${g.nim} ${g.name} ${g.courseCode} ${g.courseName}`,
              sort: { nim: g.nim, name: g.name, course: g.courseCode, letter: g.letter, score: Number(g.score) },
              facets: { letter: g.letter, version: g.version > 1 ? 'revisi' : 'awal' },
              cells: {
                nim: <span className="font-mono text-xs">{g.nim}</span>,
                name: (
                  <span className="flex items-center gap-2 whitespace-nowrap">
                    {g.name}
                    {graduated.has(g.nim) && <Badge tone="info">{t('kampus.grades.graduated')}</Badge>}
                  </span>
                ),
                course: (
                  <span className="whitespace-nowrap">
                    <span className="font-mono text-xs text-muted-foreground">{g.courseCode}</span> {g.courseName}
                  </span>
                ),
                credits: <span className="tabular-nums">{g.credits}</span>,
                letter: <span className="font-medium">{g.letter}</span>,
                score: <span className="tabular-nums">{f.score(g.score)}</span>,
                version:
                  g.version > 1 ? <Badge tone="warn">v{g.version}</Badge> : <span className="text-muted-foreground">v{g.version}</span>,
              },
            }))}
          />
        </Card>
      )}

      {admin && (
        <Card title={t('kampus.grades.import.title')} description={t('kampus.grades.import.description')}>
          <GradeImport preview={previewImport} commit={commitImport} />
        </Card>
      )}
      {history.ok && history.data.length > 0 && (
        <Card title={t('kampus.grades.history.title')} description={t('kampus.grades.history.description')} flush>
          <DataTable
            name="riwayat-impor"
            placeholder={t('kampus.grades.history.search')}
            initialSort={{ key: 'at', dir: 'desc' }}
            pageSize={5}
            columns={[
              { key: 'at', label: t('kampus.grades.history.col.at'), sortable: true },
              { key: 'by', label: t('kampus.grades.history.col.by') },
              { key: 'counts', label: t('kampus.grades.history.col.counts') },
              { key: 'semesters', label: t('kampus.grades.history.col.semesters') },
            ]}
            rows={history.data.map(h => ({
              id: String(h.id),
              search: `${h.importedBy} ${h.semesters.join(' ')}`,
              sort: { at: h.createdAt },
              cells: {
                at: <span className="whitespace-nowrap">{f.dateTime(h.createdAt)}</span>,
                by: <span className="font-mono text-xs">{h.importedBy}</span>,
                counts: (
                  <span className="whitespace-nowrap" title={h.digest}>
                    {t('kampus.grades.history.counts', { inserted: h.inserted, updated: h.updated, unchanged: h.unchanged })}
                  </span>
                ),
                semesters: (
                  <span className="flex flex-wrap gap-1">
                    {h.semesters.map(s => (
                      <Badge key={s} tone={h.revisionSemesters.includes(s) ? 'warn' : 'outline'}>
                        {f.semester(s)}
                        {h.revisionSemesters.includes(s) ? t('kampus.grades.history.revision') : ''}
                      </Badge>
                    ))}
                  </span>
                ),
              },
            }))}
          />
        </Card>
      )}
    </>
  )
}
