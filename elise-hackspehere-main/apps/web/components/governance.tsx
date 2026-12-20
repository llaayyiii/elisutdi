// Governance views shared by the superadmin page and the public transparency page: proposals with their decoded
// effect, reason and hash check, timestamps; pause history; who holds which power now. Everything comes from the
// chain, plus the published reason texts (hashed again before they are called matching).
import type { ExplanationCheck, GovernanceReport, PauseWithReason, ProposalState, ProposalWithReason } from '@elise/chain'
import { CheckCircle2Icon, SparklesIcon, XCircleIcon } from 'lucide-react'
import type { ReactNode } from 'react'
import { Countdown } from '@/components/countdown'
import { Card, Empty, Hash, TechDetails } from '@/components/elise'
import { Badge } from '@/components/ui/badge'
import { argName, nameOf, proposalText } from '@/lib/governance'
import { getI18n, getT } from '@/lib/i18n'

const TONE: Record<ProposalState, 'warn' | 'info' | 'primary' | 'ok' | 'neutral'> = {
  PENDING: 'warn',
  QUEUED: 'info',
  READY: 'primary',
  EXECUTED: 'ok',
  CANCELLED: 'neutral',
}

export async function ProposalStateBadge({ state }: { state: ProposalState }) {
  const t = await getT()
  return (
    <Badge tone={TONE[state]} data-proposal-state={state}>
      {t(`pemerintah.council.state.${state}`)}
    </Badge>
  )
}

/** An address with the institution behind it, when known. */
export async function Who({ report, address }: { report: GovernanceReport; address: string }) {
  const name = nameOf(report, address, await getT())
  return (
    <span className="inline-flex flex-wrap items-baseline gap-x-2">
      {name && <span>{name}</span>}
      <Hash value={address} />
    </span>
  )
}

/** The published reason and whether it hashes to what the chain holds. */
export async function ReasonCheck({
  reason,
  hash,
  missing,
}: {
  reason: ProposalWithReason['reason']
  hash: string | null
  missing: string
}) {
  const t = await getT()
  if (!reason)
    return (
      <p className="text-sm text-muted-foreground" data-reason="missing">
        {missing}
      </p>
    )
  return (
    <div className="grid gap-2" data-reason={reason.matches ? 'match' : 'mismatch'}>
      <blockquote className="border-l-2 pl-3 text-sm whitespace-pre-line">{reason.text}</blockquote>
      <p
        className={`flex items-center gap-1.5 text-xs ${reason.matches ? 'text-ok-foreground' : 'text-bad-foreground'}`}
        title={hash ? t('pemerintah.council.reason.fingerprint', { hash }) : undefined}
      >
        {reason.matches ? <CheckCircle2Icon className="size-3.5" /> : <XCircleIcon className="size-3.5" />}
        {reason.matches ? t('pemerintah.council.reason.matches') : t('pemerintah.council.reason.mismatch')}
      </p>
    </div>
  )
}

/**
 * The plain-language explanation written once when the proposal was created, from its decoded call only (never the
 * reason). Labelled as automatic; the decoded data and the technical details stay the reference.
 */
export async function ProposalExplanation({ explanation }: { explanation: ExplanationCheck }) {
  if (!explanation) return null
  const t = await getT()
  return (
    <div
      className="grid gap-1.5 rounded-lg bg-muted/50 p-3"
      data-explanation={explanation.origin}
      data-explanation-match={explanation.matches}
    >
      <p className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
        <SparklesIcon className="size-3.5" />
        {t(`pemerintah.council.explanation.${explanation.origin}`)}
      </p>
      <p className="text-sm">{explanation.text}</p>
      {!explanation.matches && (
        <p className="flex items-center gap-1.5 text-xs text-bad-foreground">
          <XCircleIcon className="size-3.5" />
          {t('pemerintah.council.explanation.mismatch')}
        </p>
      )}
    </div>
  )
}

async function Timeline({ p, chainTime }: { p: ProposalWithReason; chainTime: number }) {
  const { t, f } = await getI18n()
  const rows: [string, ReactNode][] = [[t('pemerintah.council.timeline.proposed'), f.dateTime(p.proposedAt)]]
  if (p.queuedAt) rows.push([t('pemerintah.council.timeline.queued'), f.dateTime(p.queuedAt)])
  if (p.eta) rows.push([t('pemerintah.council.timeline.eta'), f.dateTime(p.eta)])
  if (p.executedAt) rows.push([t('pemerintah.council.timeline.executed'), f.dateTime(p.executedAt)])
  if (p.cancelledAt) rows.push([t('pemerintah.council.timeline.cancelled'), f.dateTime(p.cancelledAt)])
  return (
    <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1 text-xs">
      {rows.map(([k, v]) => (
        <div key={k} className="contents">
          <dt className="text-muted-foreground">{k}</dt>
          <dd className="tabular-nums">{v}</dd>
        </div>
      ))}
      {p.state === 'QUEUED' && p.eta && (
        <div className="contents">
          <dt className="text-muted-foreground">{t('pemerintah.council.timeline.waiting')}</dt>
          <dd>
            <Countdown seconds={p.eta - chainTime} done={t('pemerintah.council.timeline.waitingDone')} />
          </dd>
        </div>
      )}
    </dl>
  )
}

export async function ProposalList({
  report,
  actions,
  explanations,
  empty,
}: {
  report: GovernanceReport
  actions?: (p: ProposalWithReason) => ReactNode
  /** published explanations by proposal id (absent: none shown) */
  explanations?: Record<number, ExplanationCheck>
  empty?: string
}) {
  const { t, f } = await getI18n()
  const proposals = [...report.proposals].reverse()
  if (!proposals.length) return <Empty title={empty ?? t('pemerintah.council.list.empty')} />
  return (
    <ol className="grid gap-4">
      {proposals.map(p => {
        const text = proposalText(report, p.decoded, { t, f })
        return (
          <li
            key={p.id}
            data-proposal={p.id}
            className="grid gap-4 rounded-xl border bg-card p-4 md:grid-cols-[minmax(0,1fr)_16rem] md:p-5"
          >
            <div className="grid min-w-0 content-start gap-3">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-mono text-xs text-muted-foreground">#{p.id}</span>
                <h3 className="font-medium">{text.title}</h3>
                <ProposalStateBadge state={p.state} />
              </div>
              <p className="text-sm break-words" data-summary>
                {text.summary}
              </p>
              <ProposalExplanation explanation={explanations?.[p.id] ?? null} />
              <ReasonCheck reason={p.reason} hash={p.descriptionHash} missing={t('pemerintah.council.reason.missingProposal')} />
              <TechDetails
                rows={[
                  [t('pemerintah.council.tech.target'), `${p.decoded.contract} (${p.target})`],
                  [t('pemerintah.council.tech.function'), p.decoded.fn],
                  ...p.decoded.args.map(a => [argName(t, a.name), a.value] as [string, ReactNode]),
                  [t('pemerintah.council.tech.reasonHash'), p.descriptionHash],
                  [t('pemerintah.council.tech.proposer'), <Who key="p" report={report} address={p.proposer} />],
                  [
                    t('pemerintah.council.tech.approvals'),
                    t('pemerintah.council.tech.approvalsValue', { gov: p.approvals.gov, campus: p.approvals.campus }),
                  ],
                  ...p.steps.map((s, i) => [t('pemerintah.council.tech.tx', { n: i + 1, kind: s.kind }), s.tx] as [string, ReactNode]),
                ]}
              />
            </div>
            <div className="grid content-start gap-3">
              <Timeline p={p} chainTime={report.chainTime} />
              {actions?.(p)}
            </div>
          </li>
        )
      })}
    </ol>
  )
}

/** The proposal whose execution made this pause (council pauses and unpauses), if any. */
const viaProposal = (report: GovernanceReport, p: PauseWithReason) =>
  report.proposals.find(x => x.steps.some(s => s.kind === 'executed' && s.tx.toLowerCase() === p.tx.toLowerCase()))

export async function PauseHistory({ report }: { report: GovernanceReport }) {
  const { t, f } = await getI18n()
  const pauses = [...report.pauses].reverse()
  if (!pauses.length) return <Empty title={t('pemerintah.council.pause.emptyTitle')}>{t('pemerintah.council.pause.emptyBody')}</Empty>
  return (
    <ol className="grid gap-3">
      {pauses.map(p => {
        const via = viaProposal(report, p)
        return (
          <li key={`${p.tx}-${p.kind}`} data-pause={p.kind} className="grid gap-2 rounded-lg border p-4">
            <div className="flex flex-wrap items-center gap-2 text-sm">
              <Badge tone={p.kind === 'paused' ? 'bad' : 'ok'}>
                {p.kind === 'paused' ? t('pemerintah.council.pause.paused') : t('pemerintah.council.pause.unpaused')}
              </Badge>
              <span className="tabular-nums">{f.dateTime(p.at)}</span>
              {p.until && (
                <span className="text-muted-foreground">{t('pemerintah.council.pause.until', { date: f.dateTime(p.until) })}</span>
              )}
            </div>
            <p className="text-sm">
              {via ? (
                t('pemerintah.council.pause.viaProposal', { id: via.id })
              ) : (
                <>
                  {t('pemerintah.council.pause.byGuardian')} <Who report={report} address={p.by} />
                </>
              )}
            </p>
            {!via && (
              <ReasonCheck
                reason={p.reason}
                hash={p.reasonHash}
                missing={p.reasonHash ? t('pemerintah.council.reason.missingPause') : t('pemerintah.council.reason.none')}
              />
            )}
            <TechDetails
              rows={[
                [t('pemerintah.council.tech.txOne'), p.tx],
                ...(p.reasonHash ? [[t('pemerintah.council.tech.reasonHashShort'), p.reasonHash] as [string, ReactNode]] : []),
              ]}
            />
          </li>
        )
      })}
    </ol>
  )
}

/** Who holds which power right now: the council, campus keys per program, roles, guardian and pause state. */
export async function AuthorityOverview({ report }: { report: GovernanceReport }) {
  const { t, f } = await getI18n()
  const a = report.authority
  const now = report.chainTime
  const role = (contract: string, name: string) => a.roles.find(r => r.contract === contract && r.role === name)?.holders ?? []
  const list = (holders: string[], none = t('pemerintah.council.authority.none')) =>
    holders.length ? (
      <ul className="grid gap-1">
        {holders.map(h => (
          <li key={h}>
            <Who report={report} address={h} />
          </li>
        ))}
      </ul>
    ) : (
      <span className="text-muted-foreground">{none}</span>
    )
  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <Card title={t('pemerintah.council.authority.council.title')} description={t('pemerintah.council.authority.council.lead')}>
        <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-6 gap-y-3 text-sm" data-section="dewan">
          <dt className="text-muted-foreground">{t('pemerintah.council.authority.council.members')}</dt>
          <dd>
            <ul className="grid gap-1">
              {a.council.members.map(m => (
                <li key={m.address}>
                  <Who report={report} address={m.address} />{' '}
                  <Badge tone="outline">
                    {t(
                      m.group === 'PEMERINTAH'
                        ? 'pemerintah.council.authority.council.group.PEMERINTAH'
                        : 'pemerintah.council.authority.council.group.KAMPUS',
                    )}
                  </Badge>
                </li>
              ))}
            </ul>
          </dd>
          <dt className="text-muted-foreground">{t('pemerintah.council.authority.council.requirement')}</dt>
          <dd data-thresholds={`${a.council.requiredGov}/${a.council.requiredCampus}`}>
            {a.council.requiredCampus
              ? t('pemerintah.council.authority.council.requiresBoth', { gov: a.council.requiredGov, campus: a.council.requiredCampus })
              : t('pemerintah.council.authority.council.requiresGov', { gov: a.council.requiredGov })}
          </dd>
          <dt className="text-muted-foreground">{t('pemerintah.council.authority.council.waiting')}</dt>
          <dd>{t('pemerintah.council.authority.council.waitingValue', { duration: f.duration(a.council.delay) })}</dd>
        </dl>
        <TechDetails className="mt-4" rows={[[t('pemerintah.council.authority.council.address'), a.council.address]]} />
      </Card>
      <Card title={t('pemerintah.council.authority.pause.title')} description={t('pemerintah.council.authority.pause.lead')}>
        <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-6 gap-y-3 text-sm" data-section="jeda">
          <dt className="text-muted-foreground">{t('pemerintah.council.authority.pause.status')}</dt>
          <dd data-paused={a.pause.paused ? 'ya' : 'tidak'}>
            {a.pause.paused ? (
              <Badge tone="bad">{t('pemerintah.council.authority.pause.pausedUntil', { date: f.dateTime(a.pause.pausedUntil) })}</Badge>
            ) : (
              <Badge tone="ok">{t('pemerintah.council.authority.pause.running')}</Badge>
            )}
          </dd>
          <dt className="text-muted-foreground">{t('pemerintah.council.authority.pause.holders')}</dt>
          <dd>
            <ul className="grid gap-1">
              {a.pause.guardians.map(g => (
                <li key={g.address}>
                  <Who report={report} address={g.address} />
                  {g.readyAt > now && (
                    <span className="block text-xs text-muted-foreground">
                      {t('pemerintah.council.authority.pause.nextFrom', { date: f.dateTime(g.readyAt) })}
                    </span>
                  )}
                </li>
              ))}
              {!a.pause.guardians.length && <li className="text-muted-foreground">{t('pemerintah.council.authority.none')}</li>}
            </ul>
          </dd>
          <dt className="text-muted-foreground">{t('pemerintah.council.authority.pause.window')}</dt>
          <dd>{f.duration(a.pause.pauseWindow)}</dd>
        </dl>
      </Card>
      <Card title={t('pemerintah.council.authority.keys.title')} description={t('pemerintah.council.authority.keys.lead')} flush>
        <ul className="divide-y" data-section="kunci-prodi">
          {a.programs.map(p => (
            <li key={p.programId} data-program={p.program ?? p.programId} className="grid gap-1 px-(--card-spacing) py-3 text-sm">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-medium">{p.program ?? p.programId}</span>
                {p.suspended ? (
                  <Badge tone="bad">{t('pemerintah.council.authority.keys.suspended')}</Badge>
                ) : (
                  <Badge tone="ok">{t('pemerintah.council.authority.keys.active')}</Badge>
                )}
                {p.rotations > 0 && (
                  <Badge tone="outline">{t('pemerintah.council.authority.keys.rotations', { count: p.rotations })}</Badge>
                )}
              </div>
              {!p.suspended && <Who report={report} address={p.issuer} />}
            </li>
          ))}
        </ul>
      </Card>
      <Card title={t('pemerintah.council.authority.roles.title')} description={t('pemerintah.council.authority.roles.lead')}>
        <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-6 gap-y-3 text-sm" data-section="peran">
          <dt className="text-muted-foreground">{t('pemerintah.council.authority.roles.authority')}</dt>
          <dd>{list(role('AcademicAnchor', 'AUTHORITY'))}</dd>
          <dt className="text-muted-foreground">{t('pemerintah.council.authority.roles.bankPayments')}</dt>
          <dd data-role="bank">{list(role('PaymentLedger', 'BANK'))}</dd>
          <dt className="text-muted-foreground">{t('pemerintah.council.authority.roles.bankFunds')}</dt>
          <dd>{list(role('EducationFund', 'BANK'))}</dd>
          <dt className="text-muted-foreground">{t('pemerintah.council.authority.roles.funder')}</dt>
          <dd data-role="funder">{list(role('EducationFund', 'FUNDER'))}</dd>
          <dt className="text-muted-foreground">{t('pemerintah.council.authority.roles.cardValidity')}</dt>
          <dd data-card-max-validity={a.cardMaxValidity / 86_400}>{f.duration(a.cardMaxValidity)}</dd>
        </dl>
        <TechDetails
          className="mt-4"
          rows={[
            [t('pemerintah.council.authority.roles.authority'), 'AcademicAnchor · AUTHORITY'],
            [t('pemerintah.council.authority.roles.bankPayments'), 'PaymentLedger · BANK'],
            [t('pemerintah.council.authority.roles.bankFunds'), 'EducationFund · BANK'],
            [t('pemerintah.council.authority.roles.funder'), 'EducationFund · FUNDER'],
            [t('pemerintah.council.authority.roles.source'), t('pemerintah.council.authority.roles.sourceValue')],
          ]}
        />
      </Card>
    </div>
  )
}
