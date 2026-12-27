import { AwardIcon, BanIcon, HourglassIcon } from 'lucide-react'
import type { Metadata } from 'next'
import Link from 'next/link'
import { ActionForm } from '@/components/action-form'
import { Address } from '@/components/address'
import { Card, Empty, Notice, PageHeader, Stat } from '@/components/elise'
import { RowAction } from '@/components/row-action'
import { Badge } from '@/components/ui/badge'
import { Field, Input } from '@/components/ui/input'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { portalDb, requireUser } from '@/lib/auth'
import { config, programName } from '@/lib/config'
import { getI18n } from '@/lib/i18n'
import { can } from '@/lib/permissions'
import { campusApi } from '@/lib/services'
import { issueDiploma, revokeDiploma } from '../actions'
import { type Candidate, IssueForm } from './issue-form'

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getI18n()).t('kampus.diplomas.metaTitle') }
}

export default async function DiplomaPage() {
  const user = await requireUser('/kampus/ijazah')
  const { t, f } = await getI18n()
  const api = campusApi(user)
  const [diplomas, ...grades] = await Promise.all([api.diplomas(), ...config().semesters.map(s => api.grades(s))])
  const admin = can(user, 'diploma.issue')
  const db = await portalDb()

  const names = new Map<string, string>()
  for (const g of grades) if (g.ok) for (const x of g.data.grades) names.set(x.nim, x.name)
  const active = new Set(diplomas.ok ? diplomas.data.filter(d => !d.revoked).map(d => d.nim) : [])
  const graduates = grades.flatMap(g => (g.ok ? g.data.graduations : []))
  const candidates: Candidate[] = await Promise.all(
    graduates
      .filter(g => !active.has(g.nim))
      .map(async g => ({
        nim: g.nim,
        name: names.get(g.nim) ?? g.nim,
        semester: g.semester,
        gpa: g.gpa,
        wallet: user.program ? await db.walletOf(user.program, g.nim, 'diploma') : null,
      })),
  )
  const gradeErrors = grades.filter(g => !g.ok).map(g => (g.ok ? '' : g.error))

  const list = diplomas.ok ? diplomas.data : []
  return (
    <>
      <PageHeader label={programName(user.program ?? '')} title={t('kampus.diplomas.title')}>
        {t('kampus.diplomas.lead')}
      </PageHeader>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:gap-4">
        <Stat
          label={t('kampus.diplomas.stat.active')}
          icon={<AwardIcon />}
          value={diplomas.ok ? list.filter(d => !d.revoked).length : '-'}
          hint={t('kampus.diplomas.stat.activeHint')}
        />
        <Stat
          label={t('kampus.diplomas.stat.waiting')}
          icon={<HourglassIcon />}
          value={candidates.length}
          hint={t('kampus.diplomas.stat.waitingHint')}
        />
        <Stat
          label={t('kampus.diplomas.stat.revoked')}
          icon={<BanIcon />}
          value={diplomas.ok ? list.filter(d => d.revoked).length : '-'}
          hint={t('kampus.diplomas.stat.revokedHint')}
        />
      </div>
      <div className="grid items-start gap-6 2xl:grid-cols-[minmax(0,1fr)_24rem]">
        <Card
          title={t('kampus.diplomas.issued.title')}
          description={
            diplomas.ok
              ? t('kampus.diplomas.issued.summary', { count: list.length, revoked: list.filter(d => d.revoked).length })
              : undefined
          }
          flush
        >
          {!diplomas.ok ? (
            <div className="px-5 pb-5">
              <Notice>{diplomas.error}</Notice>
            </div>
          ) : list.length === 0 ? (
            <div className="px-5 pb-5">
              <Empty title={t('kampus.diplomas.empty.title')}>{t('kampus.diplomas.empty.body')}</Empty>
            </div>
          ) : (
            <Table data-table="ijazah">
              <TableHeader>
                <TableRow className="hover:bg-transparent">
                  <TableHead>{t('kampus.diplomas.col.no')}</TableHead>
                  <TableHead>{t('kampus.diplomas.col.graduate')}</TableHead>
                  <TableHead>{t('kampus.diplomas.col.yudisium')}</TableHead>
                  <TableHead>{t('kampus.diplomas.col.wallet')}</TableHead>
                  <TableHead>{t('kampus.diplomas.col.status')}</TableHead>
                  {admin && <TableHead />}
                </TableRow>
              </TableHeader>
              <TableBody>
                {list.map(d => (
                  <TableRow key={d.tokenId} data-row={d.nim}>
                    <TableCell className="font-mono">#{d.tokenId}</TableCell>
                    <TableCell>
                      <div className="font-medium whitespace-nowrap">{d.name}</div>
                      <div className="font-mono text-xs text-muted-foreground">{d.nim}</div>
                    </TableCell>
                    <TableCell className="whitespace-nowrap">{f.semester(d.semester)}</TableCell>
                    <TableCell>
                      <Address value={d.holder} />
                    </TableCell>
                    <TableCell>
                      {d.revoked ? (
                        <div className="grid gap-1">
                          <Badge tone="bad">{t('kampus.diplomas.status.revoked')}</Badge>
                          <span className="max-w-48 text-xs text-muted-foreground">{d.revoked.reason}</span>
                        </div>
                      ) : (
                        <div className="grid gap-1">
                          <Badge tone="ok">{t('kampus.diplomas.status.active')}</Badge>
                          <span className="text-xs whitespace-nowrap text-muted-foreground">{f.dateTime(d.createdAt)}</span>
                          <Link
                            href={`/kampus/ijazah/${d.tokenId}`}
                            className="text-xs font-medium text-primary hover:underline"
                            data-cetak-ijazah={d.tokenId}
                          >
                            {t('kampus.diplomas.viewPrint')}
                          </Link>
                        </div>
                      )}
                    </TableCell>
                    {admin && (
                      <TableCell className="text-right">
                        {!d.revoked && (
                          <RowAction label={t('kampus.diplomas.revoke')} destructive>
                            <ActionForm
                              action={revokeDiploma}
                              submitLabel={t('kampus.diplomas.revoke.submit')}
                              pendingLabel={t('kampus.diplomas.revoke.pending')}
                              variant="destructive"
                              size="sm"
                              className="mt-2 w-64"
                              name={`cabut-${d.tokenId}`}
                            >
                              <input type="hidden" name="tokenId" value={d.tokenId} />
                              <Field label={t('kampus.diplomas.revoke.reason')} htmlFor={`reason-${d.tokenId}`}>
                                <Input id={`reason-${d.tokenId}`} name="reason" required maxLength={1000} />
                              </Field>
                            </ActionForm>
                          </RowAction>
                        )}
                      </TableCell>
                    )}
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </Card>

        <Card title={t('kampus.diplomas.issue.title')} description={t('kampus.diplomas.issue.lead')} contentClassName="grid gap-3">
          {gradeErrors.length > 0 && <Notice>{gradeErrors[0]}</Notice>}
          {!admin ? (
            <p className="text-sm text-muted-foreground">{t('kampus.diplomas.issue.adminOnly')}</p>
          ) : candidates.length === 0 ? (
            <p className="text-sm text-muted-foreground">{t('kampus.diplomas.issue.none')}</p>
          ) : (
            <IssueForm action={issueDiploma} candidates={candidates} />
          )}
        </Card>
      </div>
    </>
  )
}
