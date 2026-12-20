'use server'
import { aiApi, type TanyaAnswer, tanyaDataset } from '@/lib/ai'
import { requireUser } from '@/lib/auth'
import { getI18n } from '@/lib/i18n'

export type DataState = { n: number; question: string; answer: TanyaAnswer | null; gaps: string[]; error: string | null } | null

/**
 * A plain-language question (or a query picked from the list) over the data this officer can already see. The data is
 * fetched here with the officer's own tokens; the AI service only chooses the query and writes a checked summary.
 */
export async function askData(prev: DataState, form: FormData): Promise<DataState> {
  const n = (prev?.n ?? 0) + 1
  const user = await requireUser()
  const i18n = await getI18n()
  const { t } = i18n
  if (user.role !== 'pemerintah') return { n, question: '', answer: null, gaps: [], error: t('pemerintah.ask.error.notGovernment') }
  const manual = form.get('mode') === 'manual'
  const question = manual
    ? ''
    : String(form.get('question') ?? '')
        .trim()
        .slice(0, 500)
  if (!manual && !question) return { n, question, answer: null, gaps: [], error: t('pemerintah.ask.error.empty') }
  const plan = manual
    ? {
        query: String(form.get('query') ?? ''),
        program: String(form.get('program') ?? '') || null,
        semester: String(form.get('semester') ?? '') || null,
        feeType: String(form.get('feeType') ?? '') || null,
      }
    : undefined
  const ai = aiApi(user)
  if (!ai.configured) return { n, question, answer: null, gaps: [], error: t('pemerintah.ask.notice.noService') }
  const { dataset, gaps } = await tanyaDataset(user, i18n)
  const res = await ai.tanya(manual ? { plan } : { question }, dataset, i18n.locale)
  return res.ok ? { n, question, answer: res.data, gaps, error: null } : { n, question, answer: null, gaps, error: res.error }
}
