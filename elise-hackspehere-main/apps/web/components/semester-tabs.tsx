import Link from 'next/link'
import { getI18n } from '@/lib/i18n'
import { cn } from '@/lib/utils'

export async function SemesterTabs({ base, semesters, current }: { base: string; semesters: number[]; current: number }) {
  const { t, f } = await getI18n()
  return (
    <nav
      aria-label={t('common.semesterTabs.label')}
      className="no-scrollbar flex w-fit max-w-full gap-1 overflow-x-auto rounded-full border bg-card p-1"
    >
      {semesters.map(s => (
        <Link
          key={s}
          href={`${base}?semester=${s}`}
          aria-current={s === current ? 'page' : undefined}
          className={cn(
            'shrink-0 rounded-full px-3.5 py-1.5 text-sm whitespace-nowrap transition-colors',
            s === current ? 'bg-primary text-primary-foreground' : 'text-muted-foreground hover:bg-muted hover:text-foreground',
          )}
        >
          {f.semester(s)} <span className="font-mono text-xs opacity-60">{s}</span>
        </Link>
      ))}
    </nav>
  )
}

/** The semester from `?semester=`, or the newest configured one. */
export function pickSemester(param: string | string[] | undefined, semesters: number[]) {
  const n = Number(Array.isArray(param) ? param[0] : param)
  return semesters.includes(n) ? n : (semesters.at(-1) ?? 0)
}
