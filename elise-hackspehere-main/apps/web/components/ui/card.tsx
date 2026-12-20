import type { ComponentProps } from 'react'
import { cn } from '@/lib/utils'

export const Card = ({ className, ...p }: ComponentProps<'section'>) => (
  <section
    data-slot="card"
    className={cn(
      'group/card flex min-w-0 flex-col gap-(--card-spacing) rounded-xl bg-card py-(--card-spacing) text-sm text-card-foreground ring-1 ring-foreground/10 [--card-spacing:--spacing(5)]',
      className,
    )}
    {...p}
  />
)
export const CardHeader = ({ className, ...p }: ComponentProps<'div'>) => (
  <div
    data-slot="card-header"
    className={cn(
      'grid auto-rows-min items-start gap-1 px-(--card-spacing) has-data-[slot=card-action]:grid-cols-[1fr_auto] [.border-b]:pb-(--card-spacing)',
      className,
    )}
    {...p}
  />
)
export const CardTitle = ({ className, ...p }: ComponentProps<'h2'>) => (
  <h2 data-slot="card-title" className={cn('font-heading text-base leading-snug font-medium', className)} {...p} />
)
export const CardDescription = ({ className, ...p }: ComponentProps<'div'>) => (
  <div data-slot="card-description" className={cn('text-sm text-muted-foreground', className)} {...p} />
)
export const CardAction = ({ className, ...p }: ComponentProps<'div'>) => (
  <div data-slot="card-action" className={cn('col-start-2 row-span-2 row-start-1 self-start justify-self-end', className)} {...p} />
)
export const CardContent = ({ className, ...p }: ComponentProps<'div'>) => (
  <div data-slot="card-content" className={cn('px-(--card-spacing)', className)} {...p} />
)
