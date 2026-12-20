'use client'
import { useActionState, useState } from 'react'
import { FormMessage } from '@/components/action-form'
import { SubmitButton } from '@/components/submit-button'
import { Field, Input, Select } from '@/components/ui/input'
import type { ActionState } from '@/lib/action-state'
import { useI18n } from '@/lib/i18n/client'

export type Candidate = { nim: string; name: string; semester: number; gpa: string; wallet: string | null }

export function IssueForm({
  action,
  candidates,
}: {
  action: (prev: ActionState, form: FormData) => Promise<ActionState>
  candidates: Candidate[]
}) {
  const { t, f } = useI18n()
  const [state, formAction] = useActionState(action, null)
  const [nim, setNim] = useState('')
  const [holder, setHolder] = useState('')
  return (
    <form action={formAction} className="grid gap-3" data-form="terbitkan-ijazah">
      <Field label={t('kampus.diplomas.form.graduate')} htmlFor="issue-nim">
        <Select
          id="issue-nim"
          name="nim"
          required
          value={nim}
          onChange={e => {
            setNim(e.target.value)
            setHolder(candidates.find(c => c.nim === e.target.value)?.wallet ?? '')
          }}
        >
          <option value="" disabled>
            {t('kampus.diplomas.form.pick')}
          </option>
          {candidates.map(c => (
            <option key={c.nim} value={c.nim}>
              {t('kampus.diplomas.form.option', { nim: c.nim, name: c.name, gpa: f.gpa(c.gpa) })}
            </option>
          ))}
        </Select>
      </Field>
      <Field label={t('kampus.diplomas.form.wallet')} htmlFor="holder" hint={t('kampus.diplomas.form.walletHint')}>
        <Input
          id="holder"
          name="holder"
          required
          value={holder}
          onChange={e => setHolder(e.target.value)}
          placeholder="0x…"
          pattern="0x[0-9a-fA-F]{40}"
          className="font-mono text-xs"
        />
      </Field>
      <div>
        <SubmitButton pendingLabel={t('kampus.diplomas.form.pending')}>{t('kampus.diplomas.form.submit')}</SubmitButton>
      </div>
      <FormMessage state={state} />
    </form>
  )
}
