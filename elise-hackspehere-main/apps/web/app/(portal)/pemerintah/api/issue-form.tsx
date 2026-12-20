'use client'
import { KeyRoundIcon, XCircleIcon } from 'lucide-react'
import { useActionState } from 'react'
import { CopyButton } from '@/components/copy-button'
import { SubmitButton } from '@/components/submit-button'
import { Field, Input } from '@/components/ui/input'
import { useT } from '@/lib/i18n/client'
import type { IssueState } from './actions'

/** Issue a key; the key is shown here once, right after it is made. */
export function IssueForm({ action }: { action: (prev: IssueState, form: FormData) => Promise<IssueState> }) {
  const [state, formAction, busy] = useActionState(action, null)
  const t = useT()
  return (
    <form action={formAction} className="grid gap-3" data-form="kunci-baru">
      <Field label={t('pemerintah.api.new.label')} htmlFor="key-label">
        <Input id="key-label" name="label" required minLength={3} maxLength={80} placeholder={t('pemerintah.api.new.placeholder')} />
      </Field>
      <div>
        <SubmitButton pendingLabel={t('pemerintah.api.new.pending')} busy={busy}>
          {t('pemerintah.api.new.submit')}
        </SubmitButton>
      </div>
      {state && !state.ok && (
        <p role="alert" className="flex items-start gap-2.5 rounded-lg bg-bad px-3.5 py-2.5 text-sm text-bad-foreground">
          <XCircleIcon className="mt-0.5 size-4 shrink-0" />
          {state.message}
        </p>
      )}
      {state?.ok && state.key && (
        <div role="status" className="grid gap-2 rounded-lg bg-ok px-3.5 py-3 text-sm text-ok-foreground" data-new-key>
          <p className="flex items-start gap-2.5">
            <KeyRoundIcon className="mt-0.5 size-4 shrink-0" />
            {state.message}
          </p>
          <div className="flex flex-wrap items-center gap-2">
            <code className="rounded bg-background px-2 py-1 font-mono text-xs break-all text-foreground" data-key>
              {state.key}
            </code>
            <CopyButton value={state.key} />
          </div>
        </div>
      )}
    </form>
  )
}
