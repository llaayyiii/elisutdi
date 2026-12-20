import type { Metadata } from 'next'
import Link from 'next/link'
import { ActionForm } from '@/components/action-form'
import { DocumentCheckHint } from '@/components/document-check'
import { Card, Empty, Notice, PageHeader } from '@/components/elise'
import { FileInput } from '@/components/file-input'
import { pickSemester, SemesterTabs } from '@/components/semester-tabs'
import { Badge } from '@/components/ui/badge'
import { Field, Input, Select } from '@/components/ui/input'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { aiStatus } from '@/lib/ai'
import { requireUser } from '@/lib/auth'
import { config, programName } from '@/lib/config'
import { documentsApi } from '@/lib/documents'
import { getI18n, getT, rich } from '@/lib/i18n'
import { can } from '@/lib/permissions'
import { campusApi } from '@/lib/services'
import { recordGraduation } from '../actions'

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getT())('kampus.graduation.metaTitle') }
}

type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> }

export default async function GraduationPage({ searchParams }: Props) {
  const user = await requireUser('/kampus/yudisium')
  const { t, f } = await getI18n()
  const semesters = config().semesters
  const semester = pickSemester((await searchParams).semester, semesters)
  const [res, docs, ai] = await Promise.all([campusApi(user).grades(semester), documentsApi(user).list(), aiStatus(user)])
  const skOf = new Map(
    docs.ok ? docs.data.filter(d => d.kind === 2 && d.semester === semester && d.nim && !d.revoked).map(d => [d.nim, d]) : [],
  )
  const admin = can(user, 'campus.graduate')

  const students = res.ok ? [...new Map(res.data.grades.map(g => [g.nim, g.name])).entries()].map(([nim, name]) => ({ nim, name })) : []
  const graduations = new Map(res.ok ? res.data.graduations.map(g => [g.nim, g]) : [])
  const candidates = students.filter(s => !graduations.has(s.nim))

  return (
    <>
      <PageHeader label={programName(user.program ?? '')} title={t('kampus.graduation.title')}>
        {t('kampus.graduation.lead')}
      </PageHeader>
      <SemesterTabs base="/kampus/yudisium" semesters={semesters} current={semester} />
      {!res.ok ? (
        <Notice>{res.error}</Notice>
      ) : (
        <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_22rem]">
          <Card
            title={t('kampus.graduation.studentsTitle', { semester: f.semester(semester) })}
            description={t('kampus.graduation.studentsDescription', { graduated: graduations.size, students: students.length })}
            flush
          >
            {students.length === 0 ? (
              <div className="px-5 pb-5">
                <Empty title={t('kampus.graduation.empty')} />
              </div>
            ) : (
              <Table data-table="yudisium">
                <TableHeader>
                  <TableRow className="hover:bg-transparent">
                    <TableHead>{t('kampus.graduation.col.nim')}</TableHead>
                    <TableHead>{t('kampus.graduation.col.name')}</TableHead>
                    <TableHead>{t('kampus.graduation.col.status')}</TableHead>
                    <TableHead className="text-right">{t('kampus.graduation.col.gpa')}</TableHead>
                    <TableHead>{t('kampus.graduation.col.sk')}</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {students.map(s => {
                    const g = graduations.get(s.nim)
                    return (
                      <TableRow key={s.nim} data-row={s.nim}>
                        <TableCell className="font-mono text-xs">{s.nim}</TableCell>
                        <TableCell className="whitespace-nowrap">{s.name}</TableCell>
                        <TableCell>
                          {g ? (
                            <Badge tone="ok" data-graduated="ya">
                              {t('kampus.graduation.graduated')}
                            </Badge>
                          ) : (
                            <Badge tone="outline" data-graduated="belum">
                              {t('kampus.graduation.notYet')}
                            </Badge>
                          )}
                        </TableCell>
                        <TableCell className="text-right tabular-nums">{f.gpa(g?.gpa)}</TableCell>
                        <TableCell className="text-sm">
                          {skOf.get(s.nim) ? (
                            <a
                              href={`/kampus/dokumen/${skOf.get(s.nim)?.sha256}`}
                              className="whitespace-nowrap text-primary hover:underline"
                              data-sk={s.nim}
                              download
                            >
                              {t('kampus.graduation.downloadSk')}
                            </a>
                          ) : g ? (
                            <span className="text-xs text-muted-foreground">{t('kampus.graduation.noSk')}</span>
                          ) : (
                            <span className="text-muted-foreground">-</span>
                          )}
                        </TableCell>
                      </TableRow>
                    )
                  })}
                </TableBody>
              </Table>
            )}
          </Card>
          <Card
            title={t('kampus.graduation.recordTitle')}
            description={rich(t('kampus.graduation.recordLead'), {
              link: c => (
                <Link className="text-primary hover:underline" href={`/kampus/pelaporan?semester=${semester}`}>
                  {c}
                </Link>
              ),
            })}
          >
            {!admin ? (
              <p className="text-sm text-muted-foreground">{t('kampus.graduation.adminOnly')}</p>
            ) : candidates.length === 0 ? (
              <p className="text-sm text-muted-foreground">{t('kampus.graduation.allDone')}</p>
            ) : (
              <ActionForm
                action={recordGraduation}
                submitLabel={t('kampus.graduation.submit')}
                pendingLabel={t('kampus.graduation.pending')}
                name="yudisium"
                keepValues
              >
                <input type="hidden" name="semester" value={semester} />
                <Field label={t('kampus.graduation.student')} htmlFor="nim">
                  <Select id="nim" name="nim" required defaultValue="">
                    <option value="" disabled>
                      {t('kampus.graduation.pickStudent')}
                    </option>
                    {candidates.map(s => (
                      <option key={s.nim} value={s.nim}>
                        {s.nim} · {s.name}
                      </option>
                    ))}
                  </Select>
                </Field>
                <Field label={t('kampus.graduation.gpa')} htmlFor="gpa" hint={t('kampus.graduation.gpaHint')}>
                  <Input id="gpa" name="gpa" inputMode="decimal" pattern="[0-4](\.[0-9]{1,2})?" placeholder="3.45" />
                </Field>
                <Field label={t('kampus.graduation.sk')} htmlFor="sk" hint={t('kampus.reporting.fileHint')}>
                  <FileInput id="sk" name="sk" />
                </Field>
                <DocumentCheckHint status={ai} what={t('kampus.graduation.checkWhat')} />
              </ActionForm>
            )}
          </Card>
        </div>
      )}
    </>
  )
}
