import { AlertTriangleIcon, ArrowRightIcon, CheckCircle2Icon, ClockIcon, InfoIcon } from 'lucide-react'
import Link from 'next/link'
import type { ReactNode } from 'react'
import { Card } from '@/components/elise'
import { getT } from '@/lib/i18n'
import { cn } from '@/lib/utils'

export type AttentionItem = {
  tone: 'bad' | 'warn' | 'info' | 'todo'
  title: string
  detail?: string
  href?: string
  action?: string
  /** a stable kind for tests and styling (`data-notice`) */
  id?: string
}

const TONE: Record<AttentionItem['tone'] | 'ok', { icon: ReactNode; cls: string }> = {
  bad: { icon: <AlertTriangleIcon />, cls: 'bg-bad text-bad-foreground' },
  warn: { icon: <ClockIcon />, cls: 'bg-warn text-warn-foreground' },
  todo: { icon: <ArrowRightIcon />, cls: 'bg-accent text-accent-foreground' },
  info: { icon: <InfoIcon />, cls: 'bg-info text-info-foreground' },
  ok: { icon: <CheckCircle2Icon />, cls: 'bg-ok text-ok-foreground' },
}

const ORDER: AttentionItem['tone'][] = ['bad', 'warn', 'todo', 'info']

/** "Needs attention": what to act on, the most urgent first, each with a link to where it is done. */
export async function Attention({ items, done }: { items: AttentionItem[]; done?: string }) {
  const t = await getT()
  const sorted = [...items].sort((a, b) => ORDER.indexOf(a.tone) - ORDER.indexOf(b.tone))
  return (
    <Card
      title={t('common.attention.title')}
      description={items.length ? t('common.attention.count', { count: items.length }) : t('common.attention.allClear')}
      flush
      data-section="perlu-perhatian"
    >
      <ul className="divide-y">
        {(sorted.length ? sorted : [null]).map(it => {
          const tone = TONE[it?.tone ?? 'ok']
          const inner = (
            <>
              <span className={cn('grid size-9 shrink-0 place-items-center rounded-full [&_svg]:size-4', tone.cls)}>{tone.icon}</span>
              <span className="min-w-0 flex-1">
                <span className="block font-medium">{it?.title ?? t('common.attention.allClearTitle')}</span>
                <span className="block text-sm break-words text-muted-foreground">
                  {it ? it.detail : (done ?? t('common.attention.nothing'))}
                </span>
              </span>
              {it?.href && (
                <span className="hidden shrink-0 items-center gap-1 text-sm font-medium text-primary sm:inline-flex">
                  {it.action ?? t('common.action.open')}{' '}
                  <ArrowRightIcon className="size-4 transition-transform group-hover:translate-x-0.5" />
                </span>
              )}
            </>
          )
          return (
            <li
              key={it ? (it.id ?? `${it.title}:${it.detail ?? ''}`) : 'ok'}
              data-tone={it?.tone ?? 'ok'}
              data-notice={it?.id?.split(':')[0]}
            >
              {it?.href ? (
                <Link href={it.href} className="group flex items-center gap-4 px-5 py-4 transition-colors hover:bg-muted/50">
                  {inner}
                </Link>
              ) : (
                <div className="flex items-center gap-4 px-5 py-4">{inner}</div>
              )}
            </li>
          )
        })}
      </ul>
    </Card>
  )
}
