'use client'
import { Loader2Icon } from 'lucide-react'
import type { ComponentProps } from 'react'
import { useFormStatus } from 'react-dom'
import { Button } from '@/components/ui/button'
import { useT } from '@/lib/i18n/client'

/** Submit with a visible busy state: chain writes take a few seconds. */
export function SubmitButton({
  children,
  pendingLabel,
  disabled,
  busy = false,
  ...props
}: ComponentProps<typeof Button> & { pendingLabel?: string; busy?: boolean }) {
  const t = useT()
  const status = useFormStatus()
  const pending = status.pending || busy
  return (
    <Button type="submit" disabled={pending || disabled} aria-busy={pending} {...props}>
      {pending ? (
        <>
          <Loader2Icon className="animate-spin" />
          {pendingLabel ?? t('common.action.processing')}
        </>
      ) : (
        children
      )}
    </Button>
  )
}
