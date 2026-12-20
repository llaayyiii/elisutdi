'use server'
import { isTemplate } from '@elise/chain'
import { revalidatePath } from 'next/cache'
import { type ActionState, done, failed } from '@/lib/action-state'
import { requireUser } from '@/lib/auth'
import { explainProposal, governanceApi, governanceView } from '@/lib/governance'
import { getT } from '@/lib/i18n'
import { can } from '@/lib/permissions'

const STEPS = { approve: 'approve', 'revoke-approval': 'revokeApproval', execute: 'execute', cancel: 'cancel' } as const
const STATES = ['PENDING', 'QUEUED', 'READY', 'EXECUTED', 'CANCELLED'] as const
const isState = (s: string): s is (typeof STATES)[number] => (STATES as readonly string[]).includes(s)

/** The superadmin, checked here as well as by the governance service. */
async function superadmin() {
  const user = await requireUser()
  return can(user, 'governance.act') ? user : null
}
const notAllowed = async () => failed((await getT())('pemerintah.governance.error.notAllowed'))

function refresh() {
  revalidatePath('/pemerintah/tata-kelola')
  revalidatePath('/transparansi')
  revalidatePath('/beranda')
  // a registerProgram proposal shows up on the program onboarding page too
  revalidatePath('/pemerintah/prodi')
}

export async function proposeAction(_prev: ActionState, form: FormData): Promise<ActionState> {
  const user = await superadmin()
  if (!user) return notAllowed()
  const t = await getT()
  const template = String(form.get('template') ?? '')
  if (!isTemplate(template)) return failed(t('pemerintah.governance.error.pickTemplate'))
  const reason = String(form.get('reason') ?? '')
  const opt = (k: string) => {
    const v = String(form.get(k) ?? '').trim()
    return v || undefined
  }
  const days = opt('days')
  const res = await governanceApi(user).propose({
    template,
    program: opt('program'),
    newProgram: opt('newProgram'),
    account: opt('account'),
    days: days === undefined ? undefined : Number(days),
    reason,
  })
  if (!res.ok) {
    refresh()
    return failed(res.error)
  }
  // the plain-language explanation, from the decoded call only (never the reason); a failure never undoes the proposal
  const note = await explainProposal(user, { id: res.data.id, target: res.data.target, data: res.data.data })
  refresh()
  return done(
    note
      ? t('pemerintah.governance.done.proposedNoExplanation', { id: res.data.id, note })
      : t('pemerintah.governance.done.proposed', { id: res.data.id }),
  )
}

/** For a proposal that has no explanation yet (made before explanations existed, or while a service was down). */
export async function explainAction(_prev: ActionState, form: FormData): Promise<ActionState> {
  const user = await superadmin()
  if (!user) return notAllowed()
  const t = await getT()
  const id = Number(form.get('id'))
  const view = await governanceView()
  if (!view.ok) return failed(view.error)
  const p = view.report.proposals.find(x => x.id === id)
  if (!p) return failed(t('pemerintah.governance.error.notFound'))
  const note = await explainProposal(user, p)
  refresh()
  return note ? failed(t('pemerintah.governance.error.explanation', { note })) : done(t('pemerintah.governance.done.explained', { id }))
}

export async function stepAction(_prev: ActionState, form: FormData): Promise<ActionState> {
  const user = await superadmin()
  if (!user) return notAllowed()
  const t = await getT()
  const id = Number(form.get('id'))
  const step = String(form.get('step') ?? '') as keyof typeof STEPS
  if (!Number.isSafeInteger(id) || id < 0 || !Object.hasOwn(STEPS, step)) return failed(t('pemerintah.governance.error.unknownStep'))
  const res = await governanceApi(user).step(id, step)
  refresh()
  if (!res.ok) return failed(res.error)
  const stepDone = t(`pemerintah.governance.done.step.${STEPS[step]}`, { id })
  const state = res.data.state
  if (!state) return done(stepDone)
  return done(
    t('pemerintah.governance.done.nowState', { done: stepDone, state: isState(state) ? t(`pemerintah.governance.state.${state}`) : state }),
  )
}

export async function pauseAction(_prev: ActionState, form: FormData): Promise<ActionState> {
  const user = await superadmin()
  if (!user) return notAllowed()
  const t = await getT()
  const res = await governanceApi(user).pause(String(form.get('reason') ?? ''))
  refresh()
  if (!res.ok) return failed(res.error)
  return done(t('pemerintah.governance.done.paused'))
}
