'use client'
import { CARD_STATE, termLabel, termMeaning } from '@elise/credentials/labels'
import { Badge } from '@/components/ui/badge'
import { useI18n } from '@/lib/i18n/client'
import type { CardState } from '@/lib/services'

const TONE: Record<CardState, 'ok' | 'warn' | 'bad' | 'neutral'> = {
  AKTIF: 'ok',
  KEDALUWARSA: 'warn',
  DICABUT: 'bad',
  DIGANTIKAN: 'neutral',
  TIDAK_ADA: 'bad',
}

/** On-chain state of a KTM (StudentCardRegistry.state); `data-card-state` carries the raw value, the tooltip its meaning. */
export function CardStateBadge({ state }: { state: CardState }) {
  const { locale } = useI18n()
  return (
    <Badge tone={TONE[state]} data-card-state={state} title={termMeaning(CARD_STATE[state], locale)}>
      {termLabel(CARD_STATE[state], locale)}
    </Badge>
  )
}
