'use client'
// "I received this much": the student types the amount that actually arrived, the student's wallet signs the commitment
// keccak256(abi.encode(amount, salt)) as EIP-712 typed data, and only the commitment and signature go to the server,
// which hands them to the service that relays them on-chain. Equal to what was committed → confirmed; different →
// disputed, visibly, without any amount on-chain.
import { amountCommitment } from '@elise/hashing'
import { AlertTriangleIcon } from 'lucide-react'
import { useActionState, useState } from 'react'
import type { Hex } from 'viem'
import { FormMessage } from '@/components/action-form'
import { SubmitButton } from '@/components/submit-button'
import { Field, Input } from '@/components/ui/input'
import { useSignerFor } from '@/components/wallet'
import { type ActionState, failed } from '@/lib/action-state'
import { useI18n } from '@/lib/i18n/client'
import { fundAcknowledgement, refundConfirmation } from '@/lib/signing'

export type SignTarget =
  | {
      kind: 'refund'
      chainId: number
      contract: Hex
      message: { programId: Hex; receipt: Hex; refundReceipt: Hex }
    }
  | {
      kind: 'kip'
      chainId: number
      contract: Hex
      message: { fundId: Hex; semesterId: number; nimHash: Hex }
    }

export function ConfirmAmountForm({
  name,
  target,
  recipient,
  committed,
  suggested,
  salt,
  fields,
  action,
  submitLabel,
}: {
  name: string
  target: SignTarget
  /** the wallet the commitment was recorded for; only it can sign */
  recipient: string
  /** the amount the bank (refund) or the funder (KIP) committed to */
  committed: number
  /** what the bank statement shows arrived, as the default */
  suggested: number | null
  salt: Hex
  /** hidden fields for the server action (receipt, fund, semester) */
  fields: Record<string, string>
  action: (prev: ActionState, form: FormData) => Promise<ActionState>
  submitLabel: string
}) {
  const { t, f } = useI18n()
  const signer = useSignerFor(recipient)
  const [amount, setAmount] = useState(String(suggested ?? committed))
  const value = Number(amount)
  const valid = Number.isInteger(value) && value >= 0
  const differs = valid && value !== committed

  const [state, formAction] = useActionState(async (prev: ActionState, form: FormData): Promise<ActionState> => {
    if (!signer.sign) return failed(signer.problem ?? t('common.payments.confirm.error.wallet'))
    if (!valid) return failed(t('common.payments.confirm.error.amount'))
    const receivedHash = amountCommitment(BigInt(value), salt)
    let signature: Hex
    try {
      signature = await signer.sign(
        target.kind === 'refund' ? refundConfirmation(target, receivedHash) : fundAcknowledgement(target, receivedHash),
      )
    } catch (e) {
      return failed(t('common.payments.confirm.error.signature', { detail: (e as Error).message }))
    }
    form.set('receivedHash', receivedHash)
    form.set('signature', signature)
    return action(prev, form)
  }, null)

  return (
    <form action={formAction} className="grid gap-3" data-form={name}>
      {Object.entries(fields).map(([k, v]) => (
        <input key={k} type="hidden" name={k} value={v} />
      ))}
      <Field
        label={t('common.payments.confirm.amount')}
        htmlFor={`${name}-amount`}
        hint={
          suggested !== null
            ? t('common.payments.confirm.promisedWithStatement', { amount: f.rupiah(committed), received: f.rupiah(suggested) })
            : t('common.payments.confirm.promised', { amount: f.rupiah(committed) })
        }
      >
        <Input
          id={`${name}-amount`}
          name="amount"
          inputMode="numeric"
          value={amount}
          onChange={e => setAmount(e.target.value.replace(/[^\d]/g, ''))}
          className="max-w-60 font-mono"
          required
        />
      </Field>
      {differs && (
        <p className="flex items-start gap-2 rounded-lg bg-warn px-3 py-2 text-sm text-warn-foreground" data-differs="">
          <AlertTriangleIcon className="mt-0.5 size-4 shrink-0" />
          {t('common.payments.confirm.differs', { amount: f.rupiah(committed) })}
        </p>
      )}
      {signer.problem && <p className="text-sm text-bad-foreground">{signer.problem}</p>}
      <div>
        <SubmitButton
          disabled={!signer.sign}
          pendingLabel={t('common.payments.confirm.pending')}
          variant={differs ? 'destructive' : 'default'}
        >
          {differs ? t('common.payments.confirm.submitShort') : submitLabel}
        </SubmitButton>
      </div>
      <FormMessage state={state} />
    </form>
  )
}
