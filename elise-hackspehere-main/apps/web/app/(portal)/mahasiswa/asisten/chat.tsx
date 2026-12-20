'use client'
import { BotIcon, ExternalLinkIcon, SendIcon, ShieldCheckIcon, UserIcon } from 'lucide-react'
import Link from 'next/link'
import { useActionState, useEffect, useRef, useState } from 'react'
import { CopyButton } from '@/components/copy-button'
import { SubmitButton } from '@/components/submit-button'
import { Badge } from '@/components/ui/badge'
import { buttonVariants } from '@/components/ui/button'
import { Textarea } from '@/components/ui/input'
import type { AssistantAnswer } from '@/lib/ai'
import { useT } from '@/lib/i18n/client'
import { type AskState, askAssistant } from './actions'

type DraftTarget = NonNullable<AssistantAnswer['draft']>['target']
const SEND_TO: Record<DraftTarget, string> = {
  keberatan_nilai: '/mahasiswa/nilai',
  lldikti: 'https://www.lapor.go.id/',
  ombudsman: 'https://ombudsman.go.id/',
  puslapdik: 'https://kip-kuliah.kemdikbud.go.id/',
}

type Turn = { n: number; question: string; answer: AssistantAnswer | null; error: string | null }

export function AssistantChat({ examples, configured }: { examples: string[]; configured: boolean }) {
  const [state, action] = useActionState<AskState, FormData>(askAssistant, null)
  const [turns, setTurns] = useState<Turn[]>([])
  const [text, setText] = useState('')
  const t = useT()
  const end = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!state) return
    setTurns(t => (t.some(x => x.n === state.n) ? t : [...t, state]))
    setText('')
  }, [state])
  const count = turns.length
  useEffect(() => {
    if (count) end.current?.scrollIntoView({ block: 'nearest' })
  }, [count])

  return (
    <div className="grid gap-4" data-assistant>
      {turns.length === 0 && (
        <div className="flex flex-wrap gap-2">
          {examples.map(q => (
            <button
              key={q}
              type="button"
              className="rounded-full border px-3 py-1.5 text-left text-xs hover:bg-accent"
              onClick={() => setText(q)}
              data-example
            >
              {q}
            </button>
          ))}
        </div>
      )}
      <ol className="grid gap-4">
        {turns.map(t => (
          <li key={t.n} className="grid gap-2" data-turn={t.n}>
            <p className="flex items-start gap-2 justify-self-end rounded-lg bg-secondary px-3 py-2 text-sm">
              <UserIcon className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
              <span className="whitespace-pre-line break-words">{t.question}</span>
            </p>
            {t.error ? (
              <p role="alert" className="rounded-lg bg-bad px-3 py-2 text-sm text-bad-foreground">
                {t.error}
              </p>
            ) : t.answer ? (
              <Answer a={t.answer} />
            ) : null}
          </li>
        ))}
      </ol>
      <div ref={end} />
      <form action={action} className="grid gap-2" data-form="tanya-asisten">
        <Textarea
          name="question"
          value={text}
          onChange={e => setText(e.target.value)}
          maxLength={600}
          rows={3}
          placeholder={configured ? t('mahasiswa.assistant.placeholder') : t('mahasiswa.assistant.placeholderOff')}
          required
        />
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-xs text-muted-foreground">{t('mahasiswa.assistant.readOnly')}</p>
          <SubmitButton pendingLabel={t('mahasiswa.assistant.pending')}>
            <SendIcon /> {t('mahasiswa.assistant.ask')}
          </SubmitButton>
        </div>
      </form>
    </div>
  )
}

function Answer({ a }: { a: AssistantAnswer }) {
  const t = useT()
  const send = a.draft ? { href: SEND_TO[a.draft.target], label: t(`mahasiswa.assistant.send.${a.draft.target}`) } : undefined
  return (
    <div className="grid gap-3 rounded-lg border px-3.5 py-3 text-sm" data-answer={a.kind} data-origin={a.origin}>
      <p className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
        <BotIcon className="size-4" />
        <Badge tone={a.kind === 'ditolak' || a.kind === 'tidak_tersedia' ? 'outline' : 'info'}>
          {t(`mahasiswa.assistant.kind.${a.kind}`)}
        </Badge>
        <span className="inline-flex items-center gap-1">
          <ShieldCheckIcon className="size-3.5" /> {t(`mahasiswa.assistant.origin.${a.origin}`)}
        </span>
      </p>
      <p className="whitespace-pre-line break-words" data-answer-text>
        {a.answer}
      </p>
      {a.draft && (
        <div className="grid gap-2 rounded-md bg-secondary/60 p-3" data-draft={a.draft.target}>
          <p className="font-medium">{a.draft.title}</p>
          <p className="whitespace-pre-line break-words text-sm">{a.draft.body}</p>
          <div className="flex flex-wrap items-center gap-2">
            <CopyButton value={`${a.draft.title}\n\n${a.draft.body}`} label={t('mahasiswa.assistant.copyDraft')} />
            {send &&
              (send.href.startsWith('/') ? (
                <Link href={send.href} className={buttonVariants({ variant: 'outline', size: 'sm' })}>
                  {send.label}
                </Link>
              ) : (
                <a href={send.href} target="_blank" rel="noreferrer" className={buttonVariants({ variant: 'outline', size: 'sm' })}>
                  {send.label} <ExternalLinkIcon />
                </a>
              ))}
          </div>
          <p className="text-xs text-muted-foreground">{t('mahasiswa.assistant.draftNote')}</p>
        </div>
      )}
      {a.sources.length > 0 && (
        <div className="grid gap-1 text-xs text-muted-foreground" data-sources>
          <span className="font-medium">{t('mahasiswa.assistant.sources')}</span>
          <ul className="flex flex-wrap gap-x-3 gap-y-1">
            {a.sources.map(s => (
              <li key={s.id} data-source={s.id}>
                {s.url ? (
                  <a href={s.url} target="_blank" rel="noreferrer" className="text-primary hover:underline">
                    {s.label}
                  </a>
                ) : (
                  s.label
                )}
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  )
}
