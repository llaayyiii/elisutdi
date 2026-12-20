import { ExternalLinkIcon } from 'lucide-react'
import type { Metadata } from 'next'
import Link from 'next/link'
import { CopyButton } from '@/components/copy-button'
import { Card, Empty, Notice, PageHeader, StatusBadge, statusText } from '@/components/elise'
import { ObjectionStateBadge } from '@/components/objection-badges'
import { FileObjectionButton } from '@/components/objection-file'
import { StudentWallet } from '@/components/student-wallet'
import { Badge } from '@/components/ui/badge'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { requireUser, studentWallet } from '@/lib/auth'
import { objectionTarget } from '@/lib/chain'
import { getI18n, getT } from '@/lib/i18n'
import { type ObjectionView, objectionApi } from '@/lib/objections'
import { studentOverview } from '@/lib/student-view'
import { draftObjection, fileObjection } from '../keberatan/actions'

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getT())('mahasiswa.grades.metaTitle') }
}

export default async function StudentGradesPage() {
  const user = await requireUser('/mahasiswa/nilai')
  const { t, f, locale } = await getI18n()
  const [view, objections, objectionWallet] = await Promise.all([
    studentOverview(user),
    objectionApi(user).list(),
    studentWallet(user, 'objection'),
  ])
  const target = objectionTarget()
  // the newest objection per grade: an open one replaces the button with its state
  const latest = new Map<string, ObjectionView>()
  for (const o of objections.ok ? [...objections.data].reverse() : []) latest.set(`${o.semester}:${o.courseCode}`, o)
  return (
    <StudentWallet user={user}>
      <PageHeader label={t('mahasiswa.label', { nim: user.nim ?? '' })} title={t('mahasiswa.grades.title')}>
        {t('mahasiswa.grades.lead')}
      </PageHeader>
      {!view.ok ? (
        <Notice>{view.error}</Notice>
      ) : view.semesters.length === 0 ? (
        <Empty title={t('mahasiswa.grades.empty')} />
      ) : (
        view.semesters.map(s => (
          <Card
            key={s.semester}
            data-semester={s.semester}
            title={f.semester(s.semester)}
            description={s.status && s.reported ? statusText(s.status, locale) : t('mahasiswa.grades.notReported')}
            actions={
              s.status && s.reported ? (
                <StatusBadge status={s.status} />
              ) : (
                <Badge tone="outline">{t('mahasiswa.grades.notReportedBadge')}</Badge>
              )
            }
            flush
          >
            <Table data-table={`nilai-${s.semester}`}>
              <TableHeader>
                <TableRow className="hover:bg-transparent">
                  <TableHead>{t('mahasiswa.grades.col.course')}</TableHead>
                  <TableHead className="text-right">{t('mahasiswa.grades.col.credits')}</TableHead>
                  <TableHead>{t('mahasiswa.grades.col.letter')}</TableHead>
                  <TableHead className="text-right">{t('mahasiswa.grades.col.score')}</TableHead>
                  <TableHead>{t('mahasiswa.grades.col.proof')}</TableHead>
                  <TableHead>{t('mahasiswa.grades.col.objection')}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {s.courses.map(c => (
                  <TableRow key={c.courseCode} data-row={c.courseCode}>
                    <TableCell className="min-w-48">
                      <span className="font-mono text-xs text-muted-foreground">{c.courseCode}</span> {c.courseName}
                    </TableCell>
                    <TableCell className="text-right tabular-nums">{c.credits}</TableCell>
                    <TableCell className="font-medium">{c.letter}</TableCell>
                    <TableCell className="text-right tabular-nums">{f.score(c.score)}</TableCell>
                    <TableCell>
                      {c.link ? (
                        <div className="flex items-center gap-3 whitespace-nowrap">
                          <CopyButton value={c.link} label={t('mahasiswa.grades.copyProof')} />
                          <a
                            href={c.link}
                            target="_blank"
                            rel="noreferrer"
                            data-proof-link={c.courseCode}
                            className="inline-flex items-center gap-1 text-xs text-primary hover:underline"
                          >
                            {t('mahasiswa.grades.open')} <ExternalLinkIcon className="size-3" />
                          </a>
                        </div>
                      ) : (
                        <span className="text-xs whitespace-nowrap text-muted-foreground">{t('mahasiswa.grades.noProof')}</span>
                      )}
                    </TableCell>
                    <TableCell>
                      {(() => {
                        const o = latest.get(`${s.semester}:${c.courseCode}`)
                        const badge = o && (
                          <Link href="/mahasiswa/keberatan" className="inline-flex" data-objection-row={c.courseCode}>
                            <ObjectionStateBadge state={o.state} overdue={o.overdue} outcome={o.outcome} />
                          </Link>
                        )
                        // the button stays mounted once filed, so the sheet keeps showing the result
                        return target ? (
                          <FileObjectionButton
                            semester={s.semester}
                            semesterText={f.semester(s.semester)}
                            course={{ code: c.courseCode, name: c.courseName, letter: c.letter, score: f.score(c.score) }}
                            registered={objectionWallet}
                            target={target}
                            current={badge}
                            canFile={!o || o.state === 'RESOLVED'}
                            draft={draftObjection}
                            file={fileObjection}
                          />
                        ) : (
                          badge
                        )
                      })()}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </Card>
        ))
      )}
    </StudentWallet>
  )
}
