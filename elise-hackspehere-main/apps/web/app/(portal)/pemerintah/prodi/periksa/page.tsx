import { isProgramCode } from '@elise/chain'
import { CheckCircle2Icon, CircleDashedIcon } from 'lucide-react'
import Link from 'next/link'
import type { ReactNode } from 'react'
import { Card, Hash, Notice, PageHeader } from '@/components/elise'
import { portalDb, requireUser } from '@/lib/auth'
import { governanceView } from '@/lib/governance'
import { getI18n, getT, type PlainKey, type T } from '@/lib/i18n'
import { type HealthReason, onboardingPrograms, serviceHealth } from '@/lib/onboarding'

export async function generateMetadata() {
  return { title: (await getT())('pemerintah.programs.check.metaTitle') }
}

type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> }

function Item({ done, title, children, id, t }: { done: boolean; title: string; children: ReactNode; id: string; t: T }) {
  return (
    <li className="flex gap-3" data-check={id} data-done={done ? 'ya' : 'tidak'}>
      {done ? (
        <CheckCircle2Icon className="mt-0.5 size-5 shrink-0 text-ok-foreground" aria-label={t('pemerintah.programs.check.done')} />
      ) : (
        <CircleDashedIcon className="mt-0.5 size-5 shrink-0 text-muted-foreground" aria-label={t('pemerintah.programs.check.notDone')} />
      )}
      <div className="grid gap-1 text-sm">
        <span className="font-medium">{title}</span>
        <div className="text-muted-foreground">{children}</div>
      </div>
    </li>
  )
}

/** Names only: every value is set by the campus (keys, secrets) or by Kemdikti's operator, never shown here. */
const SERVICE_ENV: [string, PlainKey][] = [
  ['CAMPUS_KEY', 'pemerintah.programs.check.env.CAMPUS_KEY'],
  ['PROGRAM_CODE', 'pemerintah.programs.check.env.PROGRAM_CODE'],
  ['PROGRAM_ONBOARDED=1', 'pemerintah.programs.check.env.PROGRAM_ONBOARDED'],
  ['RPC_URL, CHAIN_ID, DEPLOYMENT', 'pemerintah.programs.check.env.RPC'],
  ['SIAKAD_URL, SIAKAD_IMPORT_TOKEN', 'pemerintah.programs.check.env.SIAKAD'],
  ['FEEDER_URL, FEEDER_PASSWORD', 'pemerintah.programs.check.env.FEEDER'],
  ['FILES_KEY', 'pemerintah.programs.check.env.FILES_KEY'],
  ['SERVICE_AUTH_SECRET', 'pemerintah.programs.check.env.SERVICE_AUTH_SECRET'],
]

function healthText(t: T, reason: HealthReason | undefined) {
  switch (reason?.kind) {
    case 'unconfigured':
      return t('pemerintah.programs.check.service.unconfigured')
    case 'status':
      return t('pemerintah.programs.check.service.status', { status: String(reason.status) })
    case 'otherProgram':
      return t('pemerintah.programs.check.service.otherProgram', { program: reason.program })
    default:
      return t('pemerintah.programs.check.service.unreachable')
  }
}

export default async function ChecklistPage({ searchParams }: Props) {
  await requireUser('/pemerintah/prodi/periksa')
  const { t } = await getI18n()
  const kode = (await searchParams).kode
  const code = typeof kode === 'string' ? kode : ''
  const [view, db] = await Promise.all([governanceView(), portalDb()])
  const admins = view.ok && isProgramCode(code) ? await db.campusAdmins() : []
  const waitingIds = new Set(
    (await Promise.all(admins.map(async a => ((await db.openLinkOf(a.id)) ? a.id : null)))).filter((id): id is number => id !== null),
  )
  const program =
    view.ok && isProgramCode(code)
      ? onboardingPrograms(view.report, admins, id => waitingIds.has(id)).find(p => p.code === code)
      : undefined
  const health = program?.service ? await serviceHealth(program.code) : null
  const keyMatches = !!health?.address && !!program?.issuer && health.address.toLowerCase() === program.issuer.toLowerCase()

  return (
    <>
      <PageHeader label={t('pemerintah.programs.title')} title={t('pemerintah.programs.check.title', { code })}>
        {t('pemerintah.programs.check.lead')}{' '}
        <Link href="/pemerintah/prodi" className="text-primary underline-offset-4 hover:underline">
          {t('pemerintah.programs.check.back')}
        </Link>
      </PageHeader>
      {!view.ok ? (
        <Notice>{view.error}</Notice>
      ) : !program ? (
        <Notice>{t('pemerintah.programs.check.notFound', { code: code || t('pemerintah.programs.check.empty') })}</Notice>
      ) : (
        <Card>
          <ol className="grid gap-5" data-checklist={program.code}>
            <Item id="usulan" t={t} done={program.chain !== 'diusulkan'} title={t('pemerintah.programs.check.proposal.title')}>
              {program.chain === 'terdaftar'
                ? t('pemerintah.programs.check.proposal.registered')
                : program.chain === 'dibekukan'
                  ? t('pemerintah.programs.check.proposal.suspended')
                  : t('pemerintah.programs.check.proposal.waiting', { id: String(program.proposal?.id ?? '') })}
            </Item>
            <Item id="kunci" t={t} done={program.chain === 'terdaftar'} title={t('pemerintah.programs.check.key.title')}>
              <span className="inline-flex flex-wrap items-baseline gap-x-2">
                {program.chain === 'diusulkan' ? t('pemerintah.programs.check.key.proposed') : t('pemerintah.programs.check.key.onChain')}{' '}
                <Hash value={program.issuer} />
              </span>
              <span className="block">{t('pemerintah.programs.check.key.private')}</span>
            </Item>
            <Item id="layanan" t={t} done={!!health?.ok} title={t('pemerintah.programs.check.service.title')}>
              {!program.service
                ? t('pemerintah.programs.check.service.missing')
                : health?.ok
                  ? t('pemerintah.programs.check.service.ok')
                  : healthText(t, health?.reason)}
              <ul className="mt-2 grid gap-1 text-xs">
                {SERVICE_ENV.map(([name, what]) => (
                  <li key={name}>
                    <code className="font-mono text-foreground">{name}</code>: {t(what)}
                  </li>
                ))}
              </ul>
            </Item>
            <Item id="kunci-layanan" t={t} done={keyMatches} title={t('pemerintah.programs.check.serviceKey.title')}>
              {health?.address ? (
                <span className="inline-flex flex-wrap items-baseline gap-x-2">
                  {t('pemerintah.programs.check.serviceKey.uses')} <Hash value={health.address} />
                  {keyMatches ? t('pemerintah.programs.check.serviceKey.match') : t('pemerintah.programs.check.serviceKey.differs')}
                </span>
              ) : (
                t('pemerintah.programs.check.serviceKey.unknown')
              )}
            </Item>
            <Item
              id="admin"
              t={t}
              done={program.admins.some(a => a.active && !a.waiting)}
              title={t('pemerintah.programs.check.admin.title')}
            >
              {program.admins.length === 0
                ? t('pemerintah.programs.check.admin.none')
                : program.admins
                    .map(a =>
                      !a.active
                        ? t('pemerintah.programs.check.admin.inactive', { login: a.login })
                        : a.waiting
                          ? t('pemerintah.programs.check.admin.linkUnused', { login: a.login })
                          : t('pemerintah.programs.check.admin.ready', { login: a.login }),
                    )
                    .join(', ')}
            </Item>
          </ol>
        </Card>
      )}
    </>
  )
}
