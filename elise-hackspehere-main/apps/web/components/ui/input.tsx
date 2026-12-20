import type { ComponentProps, ReactNode } from 'react'
import { cn } from '@/lib/utils'

const field =
  'w-full min-w-0 rounded-lg border border-input bg-card px-3 text-base transition-colors outline-none placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:opacity-50 aria-invalid:border-destructive md:text-sm dark:bg-input/30'

export const Input = ({ className, ...p }: ComponentProps<'input'>) => (
  <input data-slot="input" className={cn(field, 'h-9 py-1', className)} {...p} />
)
export const Textarea = ({ className, ...p }: ComponentProps<'textarea'>) => (
  <textarea data-slot="textarea" className={cn(field, 'min-h-20 py-2', className)} {...p} />
)
export const Select = ({ className, ...p }: ComponentProps<'select'>) => (
  <select data-slot="select" className={cn(field, 'h-9 py-1 pr-8', className)} {...p} />
)
export const Label = ({ className, htmlFor, children, ...p }: ComponentProps<'label'> & { htmlFor: string }) => (
  <label data-slot="label" htmlFor={htmlFor} className={cn('text-sm leading-none font-medium', className)} {...p}>
    {children}
  </label>
)

export function Field({
  label,
  hint,
  htmlFor,
  children,
  className,
}: {
  label: string
  hint?: string
  htmlFor: string
  children: ReactNode
  className?: string
}) {
  return (
    <div className={cn('grid gap-2', className)}>
      <Label htmlFor={htmlFor}>{label}</Label>
      {children}
      {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
    </div>
  )
}
