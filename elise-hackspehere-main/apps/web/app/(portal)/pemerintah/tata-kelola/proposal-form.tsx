'use client'
import { useState } from 'react'
import { ActionForm } from '@/components/action-form'
import { Field, Input, Select, Textarea } from '@/components/ui/input'
import type { ActionState } from '@/lib/action-state'
import { useI18n } from '@/lib/i18n/client'
import type { PlainKey } from '@/lib/i18n/messages'

export type TemplateOption = {
  id: string
  title: string
  description: string
  fields: readonly ('program' | 'newProgram' | 'account' | 'days')[]
}

const ACCOUNT_LABEL: Record<string, PlainKey> = {
  registerProgram: 'pemerintah.governance.form.account.registerProgram',
  rotateIssuer: 'pemerintah.governance.form.account.rotateIssuer',
  grantBank: 'pemerintah.governance.form.account.bank',
  revokeBank: 'pemerintah.governance.form.account.bank',
  grantFunder: 'pemerintah.governance.form.account.funder',
  revokeFunder: 'pemerintah.governance.form.account.funder',
}

/** One form for every template: only the inputs the chosen template needs, and always a reason. */
export function ProposalForm({
  action,
  templates,
  programs,
  delay,
  initial,
}: {
  action: (prev: ActionState, form: FormData) => Promise<ActionState>
  templates: TemplateOption[]
  programs: { code: string; name: string }[]
  delay: string
  /** template chosen when the page opens (e.g. ?templat=registerProgram from the onboarding page) */
  initial?: string
}) {
  const { t } = useI18n()
  const [id, setId] = useState(templates.find(x => x.id === initial)?.id ?? templates[0]?.id ?? '')
  const tpl = templates.find(x => x.id === id)
  return (
    <ActionForm
      action={action}
      submitLabel={t('pemerintah.governance.form.submit')}
      pendingLabel={t('pemerintah.governance.step.pending')}
      name="usulan"
    >
      <Field label={t('pemerintah.governance.form.template')} htmlFor="template" hint={tpl?.description}>
        <Select id="template" name="template" value={id} onChange={e => setId(e.target.value)}>
          {templates.map(x => (
            <option key={x.id} value={x.id}>
              {x.title}
            </option>
          ))}
        </Select>
      </Field>
      {tpl?.fields.includes('program') && (
        <Field label={t('pemerintah.governance.form.program')} htmlFor="program">
          <Select id="program" name="program" required>
            {programs.map(p => (
              <option key={p.code} value={p.code}>
                {p.name}
              </option>
            ))}
          </Select>
        </Field>
      )}
      {tpl?.fields.includes('newProgram') && (
        <Field
          label={t('pemerintah.governance.form.newProgram')}
          htmlFor="newProgram"
          hint={t('pemerintah.governance.form.newProgramHint')}
        >
          <Input
            id="newProgram"
            name="newProgram"
            required
            maxLength={64}
            pattern="[A-Za-z0-9]{2,12}/[A-Za-z0-9]+(-[A-Za-z0-9]+)*"
            autoComplete="off"
            spellCheck={false}
          />
        </Field>
      )}
      {tpl?.fields.includes('account') && (
        <Field
          label={t(ACCOUNT_LABEL[id] ?? 'pemerintah.governance.form.account.other')}
          htmlFor="account"
          hint={id === 'registerProgram' ? t('pemerintah.governance.form.accountHintCampus') : t('pemerintah.governance.form.accountHint')}
        >
          <Input id="account" name="account" required placeholder="0x…" pattern="0x[0-9a-fA-F]{40}" autoComplete="off" spellCheck={false} />
        </Field>
      )}
      {tpl?.fields.includes('days') && (
        <Field
          label={id === 'pauseUntil' ? t('pemerintah.governance.form.pauseDays') : t('pemerintah.governance.form.validityDays')}
          htmlFor="days"
        >
          <Input
            id="days"
            name="days"
            type="number"
            required
            min={id === 'pauseUntil' ? 1 : 30}
            max={id === 'pauseUntil' ? 60 : 1460}
            defaultValue={id === 'pauseUntil' ? 7 : 365}
          />
        </Field>
      )}
      <Field label={t('pemerintah.governance.reasonLabel')} htmlFor="reason" hint={t('pemerintah.governance.form.reasonHint', { delay })}>
        <Textarea id="reason" name="reason" required minLength={10} maxLength={2000} />
      </Field>
    </ActionForm>
  )
}
