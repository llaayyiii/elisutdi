'use client'
import { KeyRoundIcon } from 'lucide-react'
import { type ComponentProps, type ReactNode, useActionState, useEffect, useState } from 'react'
import { FormMessage } from '@/components/action-form'
import { CopyButton } from '@/components/copy-button'
import { SubmitButton } from '@/components/submit-button'
import type { Button } from '@/components/ui/button'
import { useT } from '@/lib/i18n/client'
import { cn } from '@/lib/utils'

/** A form whose action may hand back a one-time password link (shown once, never stored by the portal). */
export type LinkState = { ok: boolean; message: string; link?: string; expiresAt?: number } | null

/** The form, its message, and the one-time link to pass on, with the portal's own address in front. */
export function OneTimeLinkForm({
  action,
  submitLabel,
  pendingLabel,
  name,
  variant,
  size,
  className,
  children,
}: {
  action: (prev: LinkState, form: FormData) => Promise<LinkState>
  submitLabel: string
  pendingLabel?: string
  name: string
  variant?: ComponentProps<typeof Button>['variant']
  size?: ComponentProps<typeof Button>['size']
  className?: string
  children?: ReactNode
}) {
  const t = useT()
  const [state, run, busy] = useActionState(action, null)
  const [origin, setOrigin] = useState('')
  useEffect(() => setOrigin(window.location.origin), [])
  const url = state?.link ? `${origin}${state.link}` : null
  return (
    <form action={run} className={cn('grid gap-3', className)} data-form={name}>
      {children}
      <div>
        <SubmitButton pendingLabel={pendingLabel} busy={busy} variant={variant} size={size}>
          {submitLabel}
        </SubmitButton>
      </div>
      <FormMessage state={state ? { ok: state.ok, message: state.message } : null} />
      {url && (
        <div className="grid gap-2 rounded-lg border bg-card p-3" data-one-time-link={url}>
          <p className="flex items-center gap-2 text-sm font-medium [&_svg]:size-4">
            <KeyRoundIcon aria-hidden />
            {t('common.oneTimeLink.title')}
          </p>
          <code className="block overflow-x-auto rounded bg-muted px-2 py-1.5 font-mono text-xs break-all">{url}</code>
          <div className="flex flex-wrap items-center gap-3">
            <CopyButton value={url} label={t('common.copyLink')} />
            <span className="text-xs text-muted-foreground">{t('common.oneTimeLink.hint')}</span>
          </div>
        </div>
      )}
    </form>
  )
}
