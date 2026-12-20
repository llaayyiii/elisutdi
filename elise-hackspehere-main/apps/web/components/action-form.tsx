'use client'
import { CheckCircle2Icon, XCircleIcon } from 'lucide-react'
import { type ComponentProps, type ReactNode, startTransition, useActionState, useEffect, useRef } from 'react'
import { DocumentCheckPanel } from '@/components/document-check'
import { SubmitButton } from '@/components/submit-button'
import type { Button } from '@/components/ui/button'
import type { ActionState } from '@/lib/action-state'
import { cn } from '@/lib/utils'

type Props = {
  action: (prev: ActionState, form: FormData) => Promise<ActionState>
  submitLabel: string
  pendingLabel?: string
  variant?: ComponentProps<typeof Button>['variant']
  size?: ComponentProps<typeof Button>['size']
  className?: string
  children?: ReactNode
  /** id for tests and labels */
  name?: string
  /** keep what was typed and picked after the action answers (a form that may ask to be submitted again) */
  keepValues?: boolean
}

/** A form bound to a server action, with busy state and the action's message underneath. */
export function ActionForm({ action, submitLabel, pendingLabel, variant, size, className, children, name, keepValues }: Props) {
  const [state, formAction, busy] = useActionState(action, null)
  const ref = useRef<HTMLFormElement>(null)
  // kept values are only for a form asked to be submitted again; once it went through, start empty like the others
  useEffect(() => {
    if (keepValues && state?.ok) ref.current?.reset()
  }, [keepValues, state])
  // a form action resets the form when it returns; submitting by hand keeps the chosen file and fields
  const keep = keepValues
    ? {
        onSubmit: (e: React.FormEvent<HTMLFormElement>) => {
          e.preventDefault()
          const data = new FormData(e.currentTarget)
          startTransition(() => formAction(data))
        },
      }
    : { action: formAction }
  return (
    <form ref={ref} {...keep} className={cn('grid gap-3', className)} data-form={name}>
      {children}
      {state?.confirm && Object.entries(state.confirm).map(([k, v]) => <input key={k} type="hidden" name={k} value={v} />)}
      <div className="flex flex-wrap items-center gap-3">
        <SubmitButton pendingLabel={pendingLabel} variant={variant} size={size} busy={busy}>
          {submitLabel}
        </SubmitButton>
      </div>
      <FormMessage state={state} />
      {state?.check && <DocumentCheckPanel check={state.check} />}
    </form>
  )
}

export function FormMessage({ state }: { state: ActionState }) {
  if (!state) return null
  return (
    <p
      role={state.ok ? 'status' : 'alert'}
      data-result={state.ok ? 'ok' : 'error'}
      className={cn(
        'flex items-start gap-2.5 rounded-lg px-3.5 py-2.5 text-sm',
        state.ok ? 'bg-ok text-ok-foreground' : 'bg-bad text-bad-foreground',
      )}
    >
      {state.ok ? <CheckCircle2Icon className="mt-0.5 size-4 shrink-0" /> : <XCircleIcon className="mt-0.5 size-4 shrink-0" />}
      <span className="break-words">{state.message}</span>
    </p>
  )
}
