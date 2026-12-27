'use server'
import { WALLET_CONTEXTS, type WalletContext } from '@elise/hashing/contexts'
import { revalidatePath } from 'next/cache'
import { getAddress, isAddress, isHex, verifyMessage } from 'viem'
import { type ActionState, done, failed } from '@/lib/action-state'
import { portalDb, requireUser } from '@/lib/auth'
import { getI18n, getT } from '@/lib/i18n'
import { can } from '@/lib/permissions'
import { bankApi, campusApi, FEE_TYPES, type FeeType, fundApi, fundService, gatewayApi } from '@/lib/services'
import { contextWalletMessage, WALLET_MESSAGE_TTL_SEC, walletMessage } from '@/lib/wallet'

const HEX32 = /^0x[0-9a-fA-F]{64}$/
const SIGNATURE = /^0x[0-9a-fA-F]{130}$/
const str = (form: FormData, key: string) => String(form.get(key) ?? '').trim()

async function student() {
  const user = await requireUser()
  return can(user, 'student.self') ? user : null
}
const denied = async () => failed((await getT())('mahasiswa.denied'))

export type ContextRegistration = { context: WalletContext; address: string; signature: string }

/**
 * Registers the wallet the student holds and one address per context derived from it: the browser signs a message
 * naming the account and the address with the wallet, and one naming the context and its address with each context's
 * key. The server checks every signature (no key ever reaches the portal) and keeps only the addresses; which
 * addresses belong together is known only here, never on-chain.
 */
export async function registerWallet(input: {
  address: string
  signature: string
  issuedAt: number
  contexts: ContextRegistration[]
}): Promise<ActionState> {
  const user = await student()
  if (!user) return denied()
  const t = await getT()
  const { address, signature, issuedAt, contexts } = input ?? {}
  if (typeof address !== 'string' || !isAddress(address, { strict: false })) return failed(t('mahasiswa.wallet.error.address'))
  if (typeof signature !== 'string' || !isHex(signature)) return failed(t('mahasiswa.wallet.error.signature'))
  const now = Math.floor(Date.now() / 1000)
  if (!Number.isInteger(issuedAt) || Math.abs(now - issuedAt) > WALLET_MESSAGE_TTL_SEC) return failed(t('mahasiswa.wallet.error.expired'))
  const wallet = getAddress(address)
  const ok = await verifyMessage({ address: wallet, message: walletMessage(user.login, wallet, issuedAt), signature }).catch(() => false)
  if (!ok) return failed(t('mahasiswa.wallet.error.mismatch'))
  const byContext = new Map((Array.isArray(contexts) ? contexts : []).map(c => [c?.context, c]))
  const addresses = {} as Record<WalletContext, string>
  for (const ctx of WALLET_CONTEXTS) {
    const c = byContext.get(ctx)
    if (
      !c ||
      typeof c.address !== 'string' ||
      !isAddress(c.address, { strict: false }) ||
      typeof c.signature !== 'string' ||
      !isHex(c.signature)
    )
      return failed(t('mahasiswa.wallet.error.contexts'))
    const at = getAddress(c.address)
    const signed = await verifyMessage({
      address: at,
      message: contextWalletMessage(user.login, ctx, at, issuedAt),
      signature: c.signature,
    }).catch(() => false)
    if (!signed) return failed(t('mahasiswa.wallet.error.contexts'))
    addresses[ctx] = at
  }
  if (new Set([wallet, ...Object.values(addresses)]).size !== WALLET_CONTEXTS.length + 1)
    return failed(t('mahasiswa.wallet.error.contexts'))
  await (await portalDb()).registerWallets(user.id, wallet, addresses)
  revalidatePath('/mahasiswa', 'layout')
  return done(t('mahasiswa.wallet.done', { address: wallet }))
}

/** Pays a bill (any fee type) through the bank's virtual account, at the tariff the campus published. */
export async function payBill(_prev: ActionState, form: FormData): Promise<ActionState> {
  const user = await student()
  if (!user) return denied()
  const t = await getT()
  const [feeTypeIn, semesterIn, golonganIn] = str(form, 'bill').split(':')
  const feeType = feeTypeIn as FeeType
  const semester = Number(semesterIn)
  const golongan = Number(golonganIn)
  if (!FEE_TYPES.includes(feeType) || !Number.isInteger(semester) || semester <= 0 || !Number.isInteger(golongan) || golongan < 0)
    return failed(t('mahasiswa.payments.error.chooseBill'))
  const fees = await campusApi(user).fees()
  if (!fees.ok) return failed(fees.error)
  const tariff = fees.data.find(t => t.feeType === feeType && t.academicYear === Math.floor(semester / 10) && t.golongan === golongan)
  if (!tariff?.current) return failed(t('mahasiswa.payments.error.noRate'))
  const paid = await bankApi(user).pay(feeType, semester, golongan, tariff.current.amount)
  revalidatePath('/mahasiswa', 'layout')
  if (!paid.ok) return failed(paid.error)
  const { f } = await getI18n()
  return done(
    t('mahasiswa.payments.done.paid', {
      amount: f.rupiah(paid.data.amount),
      fee: t(`mahasiswa.payments.fee.${feeType}`),
      semester: f.semester(semester),
    }),
  )
}

/** Relays the refund confirmation the student's wallet signed in the browser. */
export async function confirmRefund(_prev: ActionState, form: FormData): Promise<ActionState> {
  const user = await student()
  if (!user) return denied()
  const t = await getT()
  const receipt = str(form, 'receipt')
  const receivedHash = str(form, 'receivedHash')
  const signature = str(form, 'signature')
  if (!HEX32.test(receipt) || !HEX32.test(receivedHash) || !SIGNATURE.test(signature))
    return failed(t('mahasiswa.payments.error.incomplete'))
  const res = await gatewayApi(user).confirmRefund(receipt, receivedHash, signature)
  revalidatePath('/mahasiswa', 'layout')
  if (!res.ok) return failed(res.error)
  return res.data.onChain === 'REFUND_CONFIRMED'
    ? done(t('mahasiswa.payments.done.refundFull'))
    : failed(t('mahasiswa.payments.error.refundShort'))
}

/** Relays the fund acknowledgement the student's wallet signed in the browser, to the funder's own service. */
export async function acknowledgeFund(_prev: ActionState, form: FormData): Promise<ActionState> {
  const user = await student()
  if (!user) return denied()
  const t = await getT()
  const funder = fundService(str(form, 'funder'))
  if (!funder) return failed(t('mahasiswa.payments.error.unknownFunder'))
  const fundId = str(form, 'fundId')
  const semester = Number(form.get('semester'))
  const receivedHash = str(form, 'receivedHash')
  const signature = str(form, 'signature')
  if (!HEX32.test(fundId) || !Number.isInteger(semester) || !HEX32.test(receivedHash) || !SIGNATURE.test(signature))
    return failed(t('mahasiswa.payments.error.incomplete'))
  const res = await fundApi(user, funder).acknowledge({ fundId, semester, nim: user.nim as string }, receivedHash, signature)
  revalidatePath('/mahasiswa', 'layout')
  if (!res.ok) return failed(res.error)
  return res.data.state === 'ACKNOWLEDGED'
    ? done(t('mahasiswa.payments.done.fundFull'))
    : failed(t('mahasiswa.payments.error.fundShort', { funder: funder.name }))
}
