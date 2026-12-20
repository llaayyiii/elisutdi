import { REPORT_STATUS, termLabel } from '@elise/credentials/labels'
import {
  AlertTriangleIcon,
  AwardIcon,
  BadgeCheckIcon,
  EyeIcon,
  FileCheck2Icon,
  GraduationCapIcon,
  IdCardIcon,
  InboxIcon,
  LandmarkIcon,
  ScrollTextIcon,
  SendIcon,
  ShieldCheckIcon,
} from 'lucide-react'
import type { Metadata } from 'next'
import Link from 'next/link'
import type { ReactNode } from 'react'
import { Attention, type AttentionItem } from '@/components/attention'
import { Card, Notice, PageHeader, Stat, StatusBadge } from '@/components/elise'
import { Badge } from '@/components/ui/badge'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { ownCredentials, recentChecks } from '@/lib/access-log'
import { requireUser } from '@/lib/auth'
import { chainConfigured, registeredPrograms, statusGrid } from '@/lib/chain'
import { campusOf, config, programName } from '@/lib/config'
import { openProposalsFor } from '@/lib/governance'
import { getI18n, getT } from '@/lib/i18n'
import { objectionApi } from '@/lib/objections'
import { AGENCY_LABEL, can, type PortalUser, personaOf } from '@/lib/permissions'
import { isOpen, roundPhase } from '@/lib/round'
import { attesterApi, campusApi, fundApi, fundServices, gatewayApi } from '@/lib/services'
import { studentNotices } from '@/lib/student-notices'
import { studentOverview } from '@/lib/student-view'
import { verifyApi } from '@/lib/verify-api'

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getT())('shell.nav.home') }
}

const firstName = (name: string) => name.replace(/^(Dr|Prof|Ir)\.?\s+/i, '').split(/\s+/)[0] ?? name

type Shortcut = { href: string; title: string; body: string; icon: ReactNode; external?: boolean }

async function Shortcuts({ items }: { items: Shortcut[] }) {
  const t = await getT()
  return (
    <Card title={t('common.shortcuts')}>
      <div className="grid gap-3 sm:grid-cols-2">
        {items.map(s => {
          const body = (
            <>
              <span className="grid size-9 place-items-center rounded-full bg-accent text-accent-foreground [&_svg]:size-4">{s.icon}</span>
              <span className="mt-3 font-medium">{s.title}</span>
              <span className="mt-1 text-sm text-muted-foreground">{s.body}</span>
            </>
          )
          const cls = 'group flex h-full flex-col rounded-lg border p-4 transition-colors hover:border-primary/40 hover:bg-accent/40'
          return s.external ? (
            <a key={s.href} href={s.href} target="_blank" rel="noreferrer" className={cls}>
              {body}
            </a>
          ) : (
            <Link key={s.href} href={s.href} className={cls}>
              {body}
            </Link>
          )
        })}
      </div>
    </Card>
  )
}

export default async function HomePage() {
  const user = await requireUser('/beranda')
  const persona = personaOf(user.role)
  return persona === 'kampus' ? (
    <CampusHome user={user} />
  ) : persona === 'pemerintah' ? (
    <GovernmentHome user={user} />
  ) : (
    <StudentHome user={user} />
  )
}

async function CampusHome({ user }: { user: PortalUser }) {
  const { t, f } = await getI18n()
  const api = campusApi(user)
  const semesters = config().semesters
  const rows = await Promise.all(semesters.map(async s => ({ semester: s, status: await api.status(s), grades: await api.grades(s) })))
  const diplomas = await api.diplomas()
  const admin = can(user, 'campus.report')
  const items: AttentionItem[] = []
  const withDiploma = new Set(diplomas.ok ? diplomas.data.filter(d => !d.revoked).map(d => d.nim) : [])
  let waitingDiploma = 0

  for (const r of rows) {
    const label = f.semester(r.semester)
    const href = `/kampus/pelaporan?semester=${r.semester}`
    if (!r.status.ok) {
      items.push({ tone: 'bad', title: t('kampus.home.att.unreadable', { semester: label }), detail: r.status.error })
      continue
    }
    const s = r.status.data
    const phase = roundPhase(s.round)
    const hasGrades = r.grades.ok && r.grades.data.grades.length > 0
    if (s.status === 'SELISIH')
      items.push({
        tone: 'bad',
        title: t('kampus.home.att.differs', { semester: label }),
        detail: t('kampus.home.att.differsDetail'),
        href,
        action: t('kampus.home.att.reporting'),
      })
    if (phase === 'campus-reveal')
      items.push({
        tone: 'todo',
        title: t('kampus.home.att.readyToOpen', { semester: label }),
        detail: t(`kampus.reporting.phase.${phase}`),
        href,
        action: admin ? t('kampus.home.att.openReport') : t('kampus.home.att.view'),
      })
    else if (isOpen(phase))
      items.push({
        tone: 'warn',
        title: t('kampus.home.att.awaiting', { semester: label }),
        detail: t(`kampus.reporting.phase.${phase}`),
        href,
      })
    if (s.history.issuer.length === 0 && phase === 'none' && hasGrades)
      items.push({
        tone: 'todo',
        title: t('kampus.home.att.notReported', { semester: label }),
        detail: t('kampus.home.att.notReportedDetail'),
        href,
        action: admin ? t('kampus.home.att.report') : t('kampus.home.att.view'),
      })
    if (s.status === 'SELARAS' && r.grades.ok) {
      const waiting = r.grades.data.graduations.filter(g => !withDiploma.has(g.nim))
      waitingDiploma += waiting.length
      if (waiting.length && diplomas.ok)
        items.push({
          tone: 'todo',
          title: t('kampus.home.att.waitingDiploma', { count: waiting.length, semester: label }),
          detail: t('kampus.home.att.waitingDiplomaDetail'),
          href: '/kampus/ijazah',
          action: admin ? t('kampus.home.att.issue') : t('kampus.home.att.view'),
        })
    }
  }

  // governance proposals that would change this program (e.g. rotate or suspend its key), before they take effect
  for (const p of await openProposalsFor(user.program ?? '', { t, f }))
    items.push({
      tone: 'warn',
      title: t('kampus.home.att.proposal', { id: String(p.id), title: p.text.title.toLowerCase() }),
      detail: t('kampus.home.att.proposalDetail', {
        summary: p.text.summary,
        state:
          p.state === 'PENDING'
            ? t('kampus.home.att.proposalPending')
            : p.state === 'READY'
              ? t('kampus.home.att.proposalReady')
              : t('kampus.home.att.proposalEta', { eta: f.dateTime(p.eta) }),
      }),
      href: '/transparansi',
      action: t('kampus.home.att.transparency'),
    })

  const latest = rows.at(-1)
  const latestStatus = latest?.status.ok ? latest.status.data : null
  const reported = latestStatus ? latestStatus.history.issuer.length > 0 || roundPhase(latestStatus.round) !== 'none' : false
  const latestGrades = latest?.grades.ok ? latest.grades.data : null
  const c = campusOf(user.program)

  return (
    <>
      <PageHeader label={programName(user.program ?? '')} title={t('kampus.home.greeting', { name: firstName(user.name) })}>
        {t('kampus.home.lead', { program: c?.prodi ?? t('kampus.home.programFallback') })}
      </PageHeader>
      <div className="grid grid-cols-2 gap-3 md:gap-4 xl:grid-cols-4">
        <Stat
          label={t('kampus.home.stat.latest')}
          icon={<ShieldCheckIcon />}
          value={
            latestStatus && reported ? (
              <StatusBadge status={latestStatus.status} />
            ) : (
              <Badge tone="outline">{t('kampus.home.stat.notReported')}</Badge>
            )
          }
          hint={latest ? f.semester(latest.semester) : '-'}
          href={latest ? `/kampus/pelaporan?semester=${latest.semester}` : undefined}
        />
        <Stat
          label={t('kampus.home.stat.grades')}
          icon={<FileCheck2Icon />}
          value={latestGrades?.grades.length ?? '-'}
          hint={
            latestGrades
              ? t('kampus.home.stat.gradesStudents', { count: new Set(latestGrades.grades.map(g => g.nim)).size })
              : t('kampus.home.stat.siakadUnreadable')
          }
          href="/kampus/nilai"
        />
        <Stat
          label={t('kampus.home.stat.graduations')}
          icon={<GraduationCapIcon />}
          value={rows.reduce((n, r) => n + (r.grades.ok ? r.grades.data.graduations.length : 0), 0)}
          hint={t('kampus.home.stat.graduationsHint')}
          href="/kampus/yudisium"
        />
        <Stat
          label={t('kampus.home.stat.diplomas')}
          icon={<AwardIcon />}
          value={diplomas.ok ? diplomas.data.filter(d => !d.revoked).length : '-'}
          hint={waitingDiploma ? t('kampus.home.stat.diplomasWaiting', { count: waitingDiploma }) : t('kampus.home.stat.diplomasNone')}
          href="/kampus/ijazah"
        />
      </div>
      <div className="grid items-start gap-6 xl:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <Attention items={items} />
        <Card title={t('kampus.home.semesters.title')} description={t('kampus.home.semesters.description')} flush>
          <Table data-table="status-semester">
            <TableHeader>
              <TableRow className="hover:bg-transparent">
                <TableHead>{t('kampus.home.semesters.col.semester')}</TableHead>
                <TableHead>{t('kampus.home.semesters.col.status')}</TableHead>
                <TableHead>{t('kampus.home.semesters.col.check')}</TableHead>
                <TableHead className="text-right">{t('kampus.home.semesters.col.reports')}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map(r => (
                <TableRow key={r.semester} data-row={r.semester}>
                  <TableCell className="whitespace-nowrap">
                    <Link className="hover:underline" href={`/kampus/pelaporan?semester=${r.semester}`}>
                      {f.semester(r.semester)}
                    </Link>
                  </TableCell>
                  {r.status.ok ? (
                    <>
                      <TableCell>
                        {r.status.data.history.issuer.length === 0 && roundPhase(r.status.data.round) === 'none' ? (
                          <Badge tone="outline">{t('kampus.home.stat.notReported')}</Badge>
                        ) : (
                          <StatusBadge status={r.status.data.status} />
                        )}
                      </TableCell>
                      <TableCell>
                        {isOpen(roundPhase(r.status.data.round)) ? (
                          <Badge tone="info">{t('kampus.home.semesters.checking')}</Badge>
                        ) : (
                          <span className="text-muted-foreground">-</span>
                        )}
                      </TableCell>
                      <TableCell className="text-right tabular-nums">{r.status.data.history.issuer.length}</TableCell>
                    </>
                  ) : (
                    <TableCell colSpan={3} className="text-bad-foreground">
                      {r.status.error}
                    </TableCell>
                  )}
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </Card>
      </div>
      <Shortcuts
        items={[
          {
            href: '/kampus/nilai',
            title: t('kampus.home.short.grades'),
            body: t('kampus.home.short.gradesBody'),
            icon: <FileCheck2Icon />,
          },
          {
            href: '/kampus/pelaporan',
            title: t('kampus.home.short.reporting'),
            body: t('kampus.home.short.reportingBody'),
            icon: <SendIcon />,
          },
          {
            href: '/kampus/ijazah',
            title: t('kampus.home.short.diplomas'),
            body: t('kampus.home.short.diplomasBody'),
            icon: <AwardIcon />,
          },
          { href: '/kampus/ktm', title: t('kampus.home.short.cards'), body: t('kampus.home.short.cardsBody'), icon: <IdCardIcon /> },
          {
            href: config().verifierUrl,
            title: t('kampus.home.short.verify'),
            body: t('kampus.home.short.verifyBody'),
            icon: <BadgeCheckIcon />,
            external: true,
          },
        ]}
      />
    </>
  )
}

async function GovernmentHome({ user }: { user: PortalUser }) {
  const c = config()
  const { t, f, locale } = await getI18n()
  const queue = await attesterApi(user).queue()
  const items: AttentionItem[] = []
  let pending = 0
  if (!queue.ok) items.push({ tone: 'bad', title: t('pemerintah.home.attention.queueUnreadable'), detail: queue.error })
  else {
    const waiting = queue.data.filter(q => q.step === 'attest' || q.step === 'reveal')
    pending = waiting.length
    if (waiting.length)
      items.push({
        tone: 'todo',
        title: t('pemerintah.home.attention.waiting', { count: waiting.length }),
        detail: waiting.map(p => `${programName(p.program)} ${f.semester(p.semester)}`).join(', '),
        href: '/pemerintah/antrean',
        action: can(user, 'queue.process') ? t('pemerintah.home.attention.process') : t('pemerintah.home.attention.view'),
      })
    const unregistered = queue.data.filter(q => !q.registered)
    if (unregistered.length)
      items.push({
        tone: 'bad',
        title: t('pemerintah.home.attention.unregistered', { count: unregistered.length }),
        detail: t('pemerintah.home.attention.unregisteredDetail'),
        href: '/pemerintah/antrean',
      })
  }
  let grid: Awaited<ReturnType<typeof statusGrid>> = []
  let chainError: string | null = null
  if (chainConfigured()) {
    try {
      const programs = [...new Set([...registeredPrograms(), ...c.campuses.map(x => x.program)])].sort()
      grid = await statusGrid(programs, c.semesters)
    } catch (e) {
      chainError = (e as Error).message
    }
  } else chainError = t('pemerintah.home.chainNotConfigured')
  for (const g of grid)
    if (g.ok && g.status === 'SELISIH')
      items.push({
        tone: 'bad',
        title: t('pemerintah.home.attention.differs', { program: programName(g.program), semester: f.semester(g.semester) }),
        detail: t('pemerintah.home.attention.differsDetail'),
        href: '/pemerintah/status',
        action: t('pemerintah.home.attention.status'),
      })

  const count = (s: string) => grid.filter(g => g.ok && (g.reports > 0 || g.openRound) && g.status === s).length
  const programs = new Set(grid.map(g => g.program)).size
  return (
    <>
      <PageHeader
        label={user.agency ? t('pemerintah.home.labelAgency', { agency: AGENCY_LABEL[user.agency] }) : t('pemerintah.home.label')}
        title={t('pemerintah.home.greeting', { name: firstName(user.name) })}
      >
        {t('pemerintah.home.lead')}
      </PageHeader>
      <div className="grid grid-cols-2 gap-3 md:gap-4 xl:grid-cols-4">
        <Stat
          label={t('pemerintah.home.stat.queue')}
          icon={<InboxIcon />}
          value={queue.ok ? pending : '-'}
          hint={t('pemerintah.home.stat.queueHint')}
          href="/pemerintah/antrean"
          data-count="antrean"
        />
        <Stat
          label={termLabel(REPORT_STATUS.SELARAS, locale)}
          icon={<ShieldCheckIcon />}
          value={count('SELARAS')}
          hint={t('pemerintah.home.stat.ofPrograms', { count: programs })}
          href="/pemerintah/status"
          data-count="SELARAS"
        />
        <Stat
          label={termLabel(REPORT_STATUS.SELISIH, locale)}
          icon={<AlertTriangleIcon />}
          value={<span className={count('SELISIH') ? 'text-bad-foreground' : ''}>{count('SELISIH')}</span>}
          hint={t('pemerintah.home.stat.differsHint')}
          href="/pemerintah/status"
          data-count="SELISIH"
        />
        <Stat
          label={termLabel(REPORT_STATUS.MENUNGGU, locale)}
          icon={<LandmarkIcon />}
          value={count('MENUNGGU')}
          hint={t('pemerintah.home.stat.waitingHint')}
          href="/pemerintah/status"
          data-count="MENUNGGU"
        />
      </div>
      {chainError && <Notice>{chainError}</Notice>}
      <div className="grid items-start gap-6 xl:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <Attention items={items} />
        <Shortcuts
          items={[
            {
              href: '/pemerintah/antrean',
              title: t('pemerintah.home.shortcut.queue'),
              body: t('pemerintah.home.shortcut.queueBody'),
              icon: <InboxIcon />,
            },
            {
              href: '/pemerintah/status',
              title: t('pemerintah.home.shortcut.status'),
              body: t('pemerintah.home.shortcut.statusBody'),
              icon: <LandmarkIcon />,
            },
            {
              href: c.verifierUrl,
              title: t('pemerintah.home.shortcut.verify'),
              body: t('pemerintah.home.shortcut.verifyBody'),
              icon: <BadgeCheckIcon />,
              external: true,
            },
          ]}
        />
      </div>
    </>
  )
}

async function StudentHome({ user }: { user: PortalUser }) {
  const { t, f } = await getI18n()
  const campus = campusApi(user)
  const gateway = gatewayApi(user)
  const [view, diplomas, cards, refunds, settlements, fees, objections, disbursements] = await Promise.all([
    studentOverview(user),
    campus.diplomas(),
    campus.cards(),
    gateway.refunds(),
    gateway.settlements(),
    campus.fees(),
    objectionApi(user).list(),
    Promise.all(
      fundServices().map(async fs => {
        const r = await fundApi(user, fs).disbursements()
        return r.ok ? r.data.map(d => ({ ...d, funderName: fs.name })) : []
      }),
    ),
  ])
  // employer checks of the student's own diploma and KTMs in the last week (ids from the campus, for this student only)
  const api = verifyApi(user)
  const own = ownCredentials(user.nim, diplomas.ok ? diplomas.data : [], cards.ok ? cards.data : [])
  const access = api.configured && own.length > 0 ? await api.access(own) : null
  const checks = access?.ok ? recentChecks(access.data.entries, Date.now()) : []
  const items: AttentionItem[] = []
  if (!view.ok) items.push({ tone: 'bad', title: t('mahasiswa.home.notice.unreadable'), detail: view.error })
  else {
    for (const s of view.semesters) {
      const semester = f.semester(s.semester)
      if (s.status === 'SELISIH')
        items.push({
          tone: 'warn',
          title: t('mahasiswa.home.notice.differs', { semester }),
          detail: t('mahasiswa.home.notice.differsDetail'),
          href: '/mahasiswa/nilai',
        })
      else if (s.status === 'MENUNGGU' && s.reported)
        items.push({
          tone: 'info',
          title: t('mahasiswa.home.notice.awaiting', { semester }),
          detail: t('mahasiswa.home.notice.awaitingDetail'),
          href: '/mahasiswa/nilai',
        })
      const missing = s.courses.filter(c => !c.link).length
      if (s.status === 'SELARAS' && missing)
        items.push({
          tone: 'warn',
          title: t('mahasiswa.home.notice.missing', { count: missing, semester }),
          detail: t('mahasiswa.home.notice.missingDetail'),
          href: '/mahasiswa/nilai',
        })
    }
    if (view.record.graduation && diplomas.ok && !diplomas.data.some(d => !d.revoked))
      items.push({
        tone: 'info',
        title: t('mahasiswa.home.notice.noDiploma'),
        detail: t('mahasiswa.home.notice.noDiplomaDetail', {
          semester: f.semester(view.record.graduation.semester),
          gpa: f.gpa(view.record.graduation.gpa),
        }),
      })
  }
  const card = cards.ok ? cards.data.find(c => c.state === 'AKTIF' || c.state === 'KEDALUWARSA') : undefined
  if (cards.ok && !card && view.ok && !view.record.graduation)
    items.push({
      tone: 'info',
      title: t('mahasiswa.home.notice.noCard'),
      detail: user.wallet ? t('mahasiswa.home.notice.noCardWallet') : t('mahasiswa.home.notice.noCardNoWallet'),
      href: user.wallet ? '/mahasiswa/ktm' : '/mahasiswa/pembayaran',
      action: user.wallet ? t('mahasiswa.home.notice.view') : t('mahasiswa.home.notice.registerWallet'),
    })
  if (card?.state === 'KEDALUWARSA')
    items.push({
      tone: 'warn',
      title: t('mahasiswa.home.notice.cardExpired', { id: String(card.cardId) }),
      detail: t('mahasiswa.home.notice.cardExpiredDetail'),
      href: '/mahasiswa/ktm',
    })
  // payments, aid, the card's end date and objections: a service that can't be read just adds nothing here
  items.push(
    ...studentNotices(
      {
        now: Math.floor(Date.now() / 1000),
        semesters: config().semesters,
        graduated: view.ok && !!view.record.graduation,
        refunds: refunds.ok ? refunds.data : [],
        disbursements: disbursements.flat(),
        settlements: settlements.ok ? settlements.data : [],
        fees: fees.ok ? fees.data : [],
        cards: cards.ok ? cards.data : [],
        objections: objections.ok ? objections.data : [],
      },
      t,
      f,
    ),
  )
  const newest = checks[0]
  if (newest)
    items.unshift({
      tone: 'info',
      title: t('mahasiswa.access.notice.recent', { count: checks.length }),
      detail: t('mahasiswa.access.notice.recentDetail', {
        organisation: newest.organisation,
        date: f.dateTime(newest.at),
        purpose: newest.purpose ?? t('mahasiswa.access.noPurpose'),
      }),
      href: '/mahasiswa/akses',
      action: t('mahasiswa.access.notice.action'),
    })
  const active = diplomas.ok ? diplomas.data.find(d => !d.revoked) : undefined
  if (active)
    items.unshift({
      tone: 'todo',
      title: t('mahasiswa.home.notice.diplomaReady', { id: String(active.tokenId) }),
      detail: t('mahasiswa.home.notice.diplomaReadyDetail'),
      href: '/mahasiswa/ijazah',
      action: t('mahasiswa.home.notice.share'),
    })
  const courses = view.ok ? view.semesters.flatMap(s => s.courses) : []
  const latest = view.ok ? view.semesters.at(-1) : undefined

  return (
    <>
      <PageHeader
        label={t('mahasiswa.label', { nim: user.nim ?? '' })}
        title={t('mahasiswa.home.greeting', { name: firstName(user.name) })}
      >
        {programName(user.program ?? '')}
      </PageHeader>
      <div className="grid grid-cols-2 gap-3 md:gap-4 xl:grid-cols-4">
        <Stat
          label={t('mahasiswa.home.stat.latest')}
          icon={<ShieldCheckIcon />}
          value={
            latest?.status && latest.reported ? (
              <StatusBadge status={latest.status} />
            ) : (
              <Badge tone="outline">{t('mahasiswa.home.stat.notReported')}</Badge>
            )
          }
          hint={latest ? f.semester(latest.semester) : '-'}
          href="/mahasiswa/nilai"
        />
        <Stat
          label={t('mahasiswa.home.stat.proofs')}
          icon={<ScrollTextIcon />}
          value={courses.filter(c => c.link).length}
          hint={t('mahasiswa.home.stat.proofsHint', { count: courses.length })}
          href="/mahasiswa/nilai"
        />
        <Stat
          label={t('mahasiswa.home.stat.graduation')}
          icon={<GraduationCapIcon />}
          value={
            <span className="text-xl">
              {view.ok && view.record.graduation
                ? t('mahasiswa.home.stat.gpa', { gpa: f.gpa(view.record.graduation.gpa) })
                : t('mahasiswa.home.stat.notYet')}
            </span>
          }
          hint={view.ok && view.record.graduation ? f.semester(view.record.graduation.semester) : t('mahasiswa.home.stat.waitingCampus')}
        />
        <Stat
          label={t('mahasiswa.home.stat.diploma')}
          icon={<AwardIcon />}
          value={
            <span className="text-xl">
              {active ? t('mahasiswa.home.stat.diplomaNo', { id: String(active.tokenId) }) : t('mahasiswa.home.stat.notYet')}
            </span>
          }
          hint={active ? t('mahasiswa.home.stat.diplomaActive') : t('mahasiswa.home.stat.diplomaLater')}
          href="/mahasiswa/ijazah"
        />
      </div>
      <div className="grid items-start gap-6 xl:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <Attention items={items} />
        <Shortcuts
          items={[
            {
              href: '/mahasiswa/nilai',
              title: t('mahasiswa.home.shortcut.grades'),
              body: t('mahasiswa.home.shortcut.gradesBody'),
              icon: <ScrollTextIcon />,
            },
            {
              href: '/mahasiswa/ijazah',
              title: t('mahasiswa.home.shortcut.diploma'),
              body: t('mahasiswa.home.shortcut.diplomaBody'),
              icon: <AwardIcon />,
            },
            {
              href: '/mahasiswa/ktm',
              title: t('mahasiswa.home.shortcut.card'),
              body: t('mahasiswa.home.shortcut.cardBody'),
              icon: <IdCardIcon />,
            },
            {
              href: '/mahasiswa/akses',
              title: t('mahasiswa.access.shortcut'),
              body: t('mahasiswa.access.shortcutBody'),
              icon: <EyeIcon />,
            },
            {
              href: config().verifierUrl,
              title: t('mahasiswa.home.shortcut.verify'),
              body: t('mahasiswa.home.shortcut.verifyBody'),
              icon: <BadgeCheckIcon />,
              external: true,
            },
          ]}
        />
      </div>
    </>
  )
}
