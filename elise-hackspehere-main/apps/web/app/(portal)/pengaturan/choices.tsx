'use client'
import { MonitorIcon, MoonIcon, SunIcon } from 'lucide-react'
import { useTheme } from 'next-themes'
import { type ReactNode, useSyncExternalStore } from 'react'
import { cn } from '@/lib/utils'

const card =
  'flex cursor-pointer flex-col gap-1 rounded-lg border bg-card p-4 transition-colors hover:border-primary/50 has-checked:border-primary has-checked:bg-accent has-checked:text-accent-foreground has-focus-visible:ring-2 has-focus-visible:ring-ring'

/** A radio drawn as a selectable card; submits with the surrounding form. */
export function Choice({ name, value, checked, children }: { name: string; value: string; checked: boolean; children: ReactNode }) {
  return (
    <label className={card}>
      <input type="radio" name={name} value={value} defaultChecked={checked} className="sr-only" />
      {children}
    </label>
  )
}

const noop = () => () => {}

/** The theme switches immediately (next-themes), without saving. */
export function ThemeChoice({ labels }: { labels: { light: string; dark: string; system: string } }) {
  const { theme, setTheme } = useTheme()
  // the theme is only known in the browser; render unselected on the server to avoid a hydration mismatch
  const mounted = useSyncExternalStore(
    noop,
    () => true,
    () => false,
  )
  const current = mounted ? (theme ?? 'system') : undefined
  const opts = [
    { v: 'light', label: labels.light, icon: <SunIcon className="size-4" /> },
    { v: 'dark', label: labels.dark, icon: <MoonIcon className="size-4" /> },
    { v: 'system', label: labels.system, icon: <MonitorIcon className="size-4" /> },
  ]
  return (
    <div className="grid gap-3 sm:grid-cols-3">
      {opts.map(o => (
        <button
          key={o.v}
          type="button"
          aria-pressed={current === o.v}
          onClick={() => setTheme(o.v)}
          className={cn(
            card,
            'flex-row items-center gap-2 text-left',
            current === o.v && 'border-primary bg-accent text-accent-foreground',
          )}
        >
          {o.icon}
          {o.label}
        </button>
      ))}
    </div>
  )
}
