'use client'
import { useFormStatus } from 'react-dom'
import type { Persona } from '@/lib/permissions'
import { cn } from '@/lib/utils'

function Option({ value, label, current }: { value: Persona; label: string; current: boolean }) {
  const { pending, data } = useFormStatus()
  const loading = pending && data?.get('persona') === value
  return (
    <button
      type="submit"
      name="persona"
      value={value}
      disabled={current || pending}
      aria-pressed={current}
      className={cn(
        'h-7 rounded-full px-3 text-xs font-medium transition-colors disabled:cursor-default',
        current ? 'bg-primary text-primary-foreground' : 'text-muted-foreground hover:bg-muted hover:text-foreground',
        loading && 'animate-pulse',
      )}
    >
      {label}
    </button>
  )
}

/** Demo only: jump between the demo personas without a password. */
export function PersonaSwitch({
  action,
  current,
  label,
  options,
}: {
  action: (form: FormData) => Promise<void>
  current: Persona
  label: string
  options: Record<Persona, string>
}) {
  return (
    <form action={action} className="hidden items-center gap-2 sm:flex" data-form="lihat-sebagai">
      <span className="text-xs text-muted-foreground">{label}</span>
      <div className="flex rounded-full border bg-card p-0.5">
        {(Object.keys(options) as Persona[]).map(p => (
          <Option key={p} value={p} label={options[p]} current={p === current} />
        ))}
      </div>
    </form>
  )
}
