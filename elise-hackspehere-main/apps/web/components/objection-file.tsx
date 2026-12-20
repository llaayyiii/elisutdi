'use client'
// "File an objection" on one grade: the student writes why, the campus prepares the FileObjection message, the student's
// wallet signs it HERE (EIP-712, ObjectionRegistry's domain) and only the signature goes back to be relayed on-chain.
import { MessageSquareWarningIcon } from 'lucide-react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { type ReactNode, useState, useTransition } from 'react'
import { FormMessage } from '@/components/action-form'
import { Button } from '@/components/ui/button'
import { Field, Textarea } from '@/components/ui/input'
import { Sheet, SheetContent, SheetDescription, SheetTitle } from '@/components/ui/sheet'
import { useSignerFor } from '@/components/wallet'
import { type ActionState, failed } from '@/lib/action-state'
import { useI18n } from '@/lib/i18n/client'
import type { DraftResult, FilingInput } from '@/lib/objections'
import { objectionFiling } from '@/lib/signing'

type Props = {
  semester: number
  semesterText: string
  course: { code: string; name: string; letter: string; score: string }
  /** the wallet registered on the account; only it may sign */
  registered: string | null
  target: { chainId: number; registry: `0x${string}` }
  /** what the row shows of an earlier objection on this grade */
  current?: ReactNode
  /** false while an objection on this grade is open: the row shows its state instead of the button */
  canFile: boolean
  draft: (input: FilingInput) => Promise<DraftResult>
  file: (input: FilingInput & { statementSalt: string; nonce: string; signature: string }) => Promise<ActionState>
}

const MIN = 10
const MAX = 2000

export function FileObjectionButton({ semester, semesterText, course, registered, target, current, canFile, draft, file }: Props) {
  const { t } = useI18n()
  const [open, setOpen] = useState(false)
  const [text, setText] = useState('')
  const [state, setState] = useState<ActionState>(null)
  const [pending, start] = useTransition()
  const { sign, problem } = useSignerFor(registered)
  const router = useRouter()
  const length = text.trim().length

  const submit = () =>
    start(async () => {
      if (!sign) return setState(failed(problem ?? t('common.objections.file.walletNotReady')))
      const input = { semester, course: course.code, text }
      const d = await draft(input)
      if (!d.ok) return setState(failed(d.message))
      let signature: string
      try {
        signature = await sign(objectionFiling(target, d.draft.message))
      } catch (e) {
        return setState(failed(t('common.objections.file.signFailed', { error: (e as Error).message })))
      }
      const res = await file({ ...input, statementSalt: d.draft.statementSalt, nonce: d.draft.message.nonce, signature })
      setState(res)
      if (res?.ok) {
        setText('')
        router.refresh()
      }
    })

  return (
    <Sheet
      open={open}
      onOpenChange={o => {
        setOpen(o)
        if (!o) setState(null)
      }}
    >
      <div className="flex items-center gap-2 whitespace-nowrap">
        {current}
        {canFile && (
          <Button size="sm" variant="ghost" onClick={() => setOpen(true)} data-objection-open={course.code}>
            <MessageSquareWarningIcon /> {t('common.objections.file.open')}
          </Button>
        )}
      </div>
      <SheetContent side="right" className="w-full gap-5 overflow-y-auto p-6 sm:max-w-md" data-objection-sheet={course.code}>
        <div className="grid gap-1.5 pr-8">
          <SheetTitle>{t('common.objections.file.title')}</SheetTitle>
          <SheetDescription>
            {t('common.objections.file.course', {
              code: course.code,
              name: course.name,
              semester: semesterText,
              letter: course.letter,
              score: course.score,
            })}
          </SheetDescription>
        </div>
        <p className="text-sm text-muted-foreground">{t('common.objections.file.lead')}</p>
        <Field
          label={t('common.objections.file.reason')}
          htmlFor={`keberatan-${course.code}`}
          hint={t('common.objections.file.hint', { length, max: MAX, min: MIN })}
        >
          <Textarea
            id={`keberatan-${course.code}`}
            name="text"
            value={text}
            onChange={e => setText(e.target.value)}
            maxLength={MAX}
            rows={6}
            placeholder={t('common.objections.file.placeholder')}
          />
        </Field>
        {problem && (
          <p className="text-sm text-bad-foreground" data-wallet-problem="">
            {problem}{' '}
            <Link href="/mahasiswa/keberatan" className="underline">
              {t('common.objections.file.walletLink')}
            </Link>
          </p>
        )}
        <div>
          <Button onClick={submit} disabled={pending || !sign || length < MIN} aria-busy={pending} data-objection-submit="">
            {pending ? t('common.objections.file.pending') : t('common.objections.file.submit')}
          </Button>
        </div>
        <FormMessage state={state} />
      </SheetContent>
    </Sheet>
  )
}
