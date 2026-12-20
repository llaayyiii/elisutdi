'use client'
import { Badge } from '@/components/ui/badge'
import { useI18n } from '@/lib/i18n/client'
import { OBJECTION_STATE_KEY } from '@/lib/objection-states'
import type { ObjectionState, ObjectionStep, Outcome } from '@/lib/objections'

/** Every on-chain step of an objection, oldest first, with the text this campus holds for its hash. */
export function ObjectionTrail({ steps }: { steps: ObjectionStep[] }) {
  const { t, f } = useI18n()
  return (
    <ol className="grid gap-3 border-l pl-4" data-objection-trail="">
      {steps.map(s => (
        <li key={`${s.state}-${s.at}-${s.dataHash}`} className="grid gap-1" data-step={s.state}>
          <p className="text-xs text-muted-foreground">
            <span className="font-medium text-foreground">
              {t(`common.objections.actor.${s.actor}`)} · {t(`common.objections.step.${s.state}`)}
            </span>{' '}
            · {f.dateTime(s.at)}
            {s.outcome && (
              <> · {s.outcome === 'DITERIMA' ? t('common.objections.trail.accepted') : t('common.objections.trail.rejected')}</>
            )}
          </p>
          {s.text ? (
            <p className="text-sm whitespace-pre-line break-words">{s.text}</p>
          ) : (
            <p className="text-xs text-muted-foreground">{t('common.objections.textNotStored')}</p>
          )}
          <p className="text-xs text-muted-foreground" title={t('common.objections.hash', { hash: s.dataHash })}>
            {t('common.objections.fingerprint')}
          </p>
        </li>
      ))}
    </ol>
  )
}

const TONE = { NONE: 'outline', FILED: 'warn', RESPONDED: 'info', ESCALATED: 'bad', RESOLVED: 'ok' } as const

/** The on-chain state, with the overdue mark and, once resolved, the outcome. */
export function ObjectionStateBadge({ state, overdue, outcome }: { state: ObjectionState; overdue?: boolean; outcome?: Outcome | null }) {
  const { t } = useI18n()
  return (
    <span className="flex flex-wrap items-center gap-1.5" data-objection-state={state}>
      <Badge tone={TONE[state]}>{t(OBJECTION_STATE_KEY[state])}</Badge>
      {state === 'RESOLVED' && outcome && (
        <Badge tone={outcome === 'DITERIMA' ? 'ok' : 'outline'} data-objection-outcome={outcome}>
          {outcome === 'DITERIMA' ? t('common.objections.outcome.accepted') : t('common.objections.outcome.rejected')}
        </Badge>
      )}
      {overdue && (
        <Badge tone="bad" data-overdue="">
          {t('common.objections.overdue')}
        </Badge>
      )}
    </span>
  )
}
