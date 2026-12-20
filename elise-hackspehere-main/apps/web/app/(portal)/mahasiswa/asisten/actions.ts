'use server'
import { headers } from 'next/headers'
import { type AssistantAnswer, aiApi, studentFacts } from '@/lib/ai'
import { requireUser } from '@/lib/auth'
import { getI18n } from '@/lib/i18n'
import { can } from '@/lib/permissions'

export type AskState = { n: number; question: string; answer: AssistantAnswer | null; error: string | null } | null

/**
 * One question to the assistant. The records sent along are the signed-in student's own, read with their own token;
 * the NIM comes from the session, never from the form.
 */
export async function askAssistant(prev: AskState, form: FormData): Promise<AskState> {
  const n = (prev?.n ?? 0) + 1
  const user = await requireUser()
  const i18n = await getI18n()
  const { t } = i18n
  const question = String(form.get('question') ?? '')
    .trim()
    .slice(0, 600)
  if (!can(user, 'student.self')) return { n, question, answer: null, error: t('mahasiswa.assistant.error.studentOnly') }
  if (!question) return { n, question, answer: null, error: t('mahasiswa.assistant.error.empty') }
  const h = await headers()
  const origin = `${h.get('x-forwarded-proto') ?? 'http'}://${h.get('host') ?? '127.0.0.1'}`
  const facts = await studentFacts(user, origin, i18n)
  if (!facts.ok) return { n, question, answer: null, error: facts.error }
  const res = await aiApi(user).ask(question, facts.facts, i18n.locale)
  return res.ok ? { n, question, answer: res.data, error: null } : { n, question, answer: null, error: res.error }
}
