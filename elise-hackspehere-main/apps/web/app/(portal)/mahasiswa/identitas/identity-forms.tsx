'use client'
// NIK binding signed in the browser: the salt is made here, the commitment keccak256("ELISE/nik/v1", NIK, salt) is
// computed here, and the student's wallet signs EthereumDIDRegistry's SetAttribute over it. The server gets the NIK
// only to have the identity operator check it with Dukcapil; the salt stays in this browser (the student's package).
import { isNik, NIK_ATTRIBUTE, NIK_VALIDITY_SEC, nikCommitment } from '@elise/hashing'
import { DownloadIcon, FingerprintIcon } from 'lucide-react'
import { useActionState, useEffect, useState } from 'react'
import { type Hex, toHex } from 'viem'
import { FormMessage } from '@/components/action-form'
import { SubmitButton } from '@/components/submit-button'
import { Button } from '@/components/ui/button'
import { Field, Input } from '@/components/ui/input'
import { useSignerFor } from '@/components/wallet'
import { type ActionState, failed } from '@/lib/action-state'
import { useT } from '@/lib/i18n/client'
import { rich } from '@/lib/i18n/rich'
import { nikBinding, nikRevocation } from '@/lib/signing'

type Target = { chainId: number; registry: Hex }
type Action = (prev: ActionState, form: FormData) => Promise<ActionState>

/** What the student keeps: enough to show someone later that the on-chain commitment is their NIK. */
type IdentityPackage = { did: string; nik: string; salt: Hex; commitment: Hex; boundAt: string }
const packageKey = (login: string) => `elise.identitas.v1.${login}`
const readPackage = (login: string): IdentityPackage | null => {
  try {
    const raw = window.localStorage.getItem(packageKey(login))
    return raw ? (JSON.parse(raw) as IdentityPackage) : null
  } catch {
    return null
  }
}
const writePackage = (login: string, p: IdentityPackage | null) => {
  try {
    if (p) window.localStorage.setItem(packageKey(login), JSON.stringify(p))
    else window.localStorage.removeItem(packageKey(login))
  } catch {}
}

export function BindNikForm({
  login,
  name,
  did,
  wallet,
  target,
  nonce,
  action,
}: {
  login: string
  name: string
  did: string
  wallet: Hex
  target: Target
  nonce: string
  action: Action
}) {
  const signer = useSignerFor(wallet)
  const t = useT()
  const [nik, setNik] = useState('')
  const valid = isNik(nik)

  const [state, formAction] = useActionState(async (prev: ActionState, form: FormData): Promise<ActionState> => {
    if (!signer.sign) return failed(signer.problem ?? t('mahasiswa.wallet.notReady'))
    if (!valid) return failed(t('mahasiswa.identity.error.nik'))
    const salt = toHex(crypto.getRandomValues(new Uint8Array(32)))
    const commitment = nikCommitment(nik, salt)
    let signature: Hex
    try {
      signature = await signer.sign(
        nikBinding(target, { identity: wallet, name: NIK_ATTRIBUTE, value: commitment, validity: NIK_VALIDITY_SEC, nonce }),
      )
    } catch (e) {
      return failed(t('mahasiswa.signFailed', { message: (e as Error).message }))
    }
    form.set('salt', salt)
    form.set('signature', signature)
    const result = await action(prev, form)
    if (result?.ok) writePackage(login, { did, nik: nik.replace(/[\s.]/g, ''), salt, commitment, boundAt: new Date().toISOString() })
    return result
  }, null)

  return (
    <form action={formAction} className="grid gap-4" data-form="ikat-nik">
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label={t('mahasiswa.identity.form.nik')} htmlFor="nik" hint={t('mahasiswa.identity.form.nikHint')}>
          <Input
            id="nik"
            name="nik"
            inputMode="numeric"
            autoComplete="off"
            maxLength={19}
            value={nik}
            onChange={e => setNik(e.target.value.replace(/[^\d\s]/g, ''))}
            className="font-mono"
            required
          />
        </Field>
        <Field label={t('mahasiswa.identity.form.birthDate')} htmlFor="birthDate" hint={t('mahasiswa.identity.form.birthDateHint')}>
          <Input id="birthDate" name="birthDate" type="date" required />
        </Field>
      </div>
      <p className="text-sm text-muted-foreground">
        {rich(t('mahasiswa.identity.form.name', { name }), { b: c => <span className="font-medium text-foreground">{c}</span> })}
      </p>
      {signer.problem && <p className="text-sm text-bad-foreground">{signer.problem}</p>}
      <div>
        <SubmitButton disabled={!signer.sign || !valid} pendingLabel={t('mahasiswa.identity.form.pending')}>
          <FingerprintIcon /> {t('mahasiswa.identity.form.submit')}
        </SubmitButton>
      </div>
      <FormMessage state={state} />
    </form>
  )
}

export function RevokeNikForm({
  login,
  wallet,
  target,
  nonce,
  commitment,
  action,
}: {
  login: string
  wallet: Hex
  target: Target
  nonce: string
  commitment: Hex
  action: Action
}) {
  const signer = useSignerFor(wallet)
  const t = useT()
  const [state, formAction] = useActionState(async (prev: ActionState, form: FormData): Promise<ActionState> => {
    if (!signer.sign) return failed(signer.problem ?? t('mahasiswa.wallet.notReady'))
    if (!window.confirm(t('mahasiswa.identity.form.revokeConfirm'))) return prev
    let signature: Hex
    try {
      signature = await signer.sign(nikRevocation(target, { identity: wallet, name: NIK_ATTRIBUTE, value: commitment, nonce }))
    } catch (e) {
      return failed(t('mahasiswa.signFailed', { message: (e as Error).message }))
    }
    form.set('signature', signature)
    const result = await action(prev, form)
    if (result?.ok) writePackage(login, null)
    return result
  }, null)
  return (
    <form action={formAction} className="grid gap-3" data-form="cabut-nik">
      {signer.problem && <p className="text-sm text-bad-foreground">{signer.problem}</p>}
      <div>
        <SubmitButton variant="outline" disabled={!signer.sign} pendingLabel={t('mahasiswa.identity.form.revokePending')}>
          {t('mahasiswa.identity.form.revoke')}
        </SubmitButton>
      </div>
      <FormMessage state={state} />
    </form>
  )
}

/** The student's package in this browser, if it matches the commitment on-chain, with a download. */
export function IdentityPackageNote({ login, commitment }: { login: string; commitment: Hex }) {
  const t = useT()
  const [pkg, setPkg] = useState<IdentityPackage | null | undefined>(undefined)
  useEffect(() => setPkg(readPackage(login)), [login])
  if (pkg === undefined) return null
  const matches = pkg?.commitment.toLowerCase() === commitment.toLowerCase()
  if (!pkg || !matches)
    return (
      <p className="text-sm text-muted-foreground" data-identity-package="absent">
        {t('mahasiswa.identity.package.absent')}
      </p>
    )
  const download = () => {
    const blob = new Blob([`${JSON.stringify(pkg, null, 2)}\n`], { type: 'application/json' })
    const a = document.createElement('a')
    a.href = URL.createObjectURL(blob)
    a.download = 'paket-identitas-elise.json'
    a.click()
    URL.revokeObjectURL(a.href)
  }
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border p-3 text-sm" data-identity-package="present">
      <p className="text-muted-foreground">{t('mahasiswa.identity.package.present')}</p>
      <Button size="sm" variant="outline" onClick={download}>
        <DownloadIcon /> {t('mahasiswa.identity.package.download')}
      </Button>
    </div>
  )
}
