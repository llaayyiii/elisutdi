import { programIdOf } from '@elise/chain'
import { ReceiptTextIcon, RotateCcwIcon, WalletIcon } from 'lucide-react'
import type { Metadata } from 'next'
import Link from 'next/link'
import { ActionForm } from '@/components/action-form'
import { ConfirmAmountForm } from '@/components/confirm-amount'
import { DataTable } from '@/components/data-table'
import { Banner, Card, Empty, Notice, PageHeader, Stat } from '@/components/elise'
import { FlagBadge, LedgerBadge, RefundBadge } from '@/components/payment-badges'
import { StudentWallet } from '@/components/student-wallet'
import { Badge } from '@/components/ui/badge'
import { buttonVariants } from '@/components/ui/button'
import { Field, Select } from '@/components/ui/input'
import { WalletCard } from '@/components/wallet'
import { requireUser } from '@/lib/auth'
import { signingTargets } from '@/lib/chain'
import { config } from '@/lib/config'
import { getI18n, getT } from '@/lib/i18n'
import { bankApi, campusApi, type FeeType, gatewayApi } from '@/lib/services'
import { confirmRefund, payBill, registerWallet } from '../actions'

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getT())('mahasiswa.payments.metaTitle') }
}

export default async function StudentPaymentsPage() {
  const user = await requireUser('/mahasiswa/pembayaran')
  const nim = user.nim as string
  const { t, f } = await getI18n()
  const fee = (x: FeeType) => t(`mahasiswa.payments.fee.${x}`)
  const group = (g: number | null | undefined) => (g ? t('mahasiswa.payments.group', { group: String(g) }) : '')
  const campus = campusApi(user)
  const gateway = gatewayApi(user)
  const [fees, settlements, refunds, ledger, statement] = await Promise.all([
    campus.fees(),
    gateway.settlements(),
    gateway.refunds(),
    campus.payments(nim),
    bankApi(user).statement(),
  ])
  const targets = signingTargets()
  const c = config()

  // bills: every published tariff (any fee type) in force for a semester shown, whose academic year it covers
  const bills = c.semesters.flatMap(semester =>
    (fees.ok ? fees.data : [])
      .filter(t => t.academicYear === Math.floor(semester / 10) && t.current)
      .map(t => ({ semester, feeType: t.feeType, golongan: t.golongan, amount: t.current?.amount ?? 0 })),
  )
  const payments = settlements.ok ? settlements.data.filter(s => s.kind === 'PAYMENT') : []
  const own = payments.filter(p => p.payer === 'MAHASISWA')
  const paidKey = (feeType: string | null, semester: number) => `${feeType}:${semester}`
  const paid = new Set(payments.map(p => paidKey(p.fee_type, p.semester)))
  const billTypes = [...new Set(bills.map(b => b.feeType))]
  const onChain = new Map((ledger.ok ? ledger.data : []).map(r => [r.receipt, r]))
  const refundOf = new Map((refunds.ok ? refunds.data : []).map(r => [r.receipt, r]))
  const pending = (refunds.ok ? refunds.data : []).filter(r => r.onChain === 'REFUND_RECORDED')
  const credits = statement.ok ? statement.data : []
  const errors = [fees, settlements, refunds, ledger].filter(r => !r.ok).map(r => (r.ok ? '' : r.error))

  return (
    <StudentWallet user={user}>
      <PageHeader label={t('mahasiswa.label', { nim })} title={t('mahasiswa.payments.title')}>
        {t('mahasiswa.payments.lead')}
      </PageHeader>
      {errors.length > 0 && <Notice>{[...new Set(errors)].join(' · ')}</Notice>}
      <div className="grid grid-cols-2 gap-3 md:gap-4 xl:grid-cols-3">
        <Stat
          label={t('mahasiswa.payments.stat.self')}
          icon={<WalletIcon />}
          value={f.rupiah(own.reduce((n, p) => n + p.amount, 0))}
          hint={t('mahasiswa.payments.stat.receipts', { count: own.length })}
        />
        <Stat
          label={t('mahasiswa.payments.stat.scholarship')}
          icon={<ReceiptTextIcon />}
          value={f.rupiah(payments.filter(p => p.payer === 'KIP').reduce((n, p) => n + p.amount, 0))}
          hint={t('mahasiswa.payments.stat.scholarshipHint')}
        />
        <Stat
          label={t('mahasiswa.payments.stat.refunds')}
          icon={<RotateCcwIcon />}
          value={pending.length}
          hint={pending.length ? t('mahasiswa.payments.stat.refundsSign') : t('mahasiswa.payments.stat.none')}
          data-count="refund-menunggu"
        />
      </div>

      <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_24rem]">
        <div className="grid gap-6">
          {(refunds.ok ? refunds.data : [])
            .filter(r => r.onChain !== 'NONE')
            .map(r => (
              <Card
                key={r.receipt}
                title={r.onChain === 'REFUND_RECORDED' ? t('mahasiswa.payments.refund.waitingTitle') : t('mahasiswa.payments.refund.title')}
                description={
                  r.semester
                    ? t('mahasiswa.payments.refund.leadFor', { amount: f.rupiah(r.amount), semester: f.semester(r.semester) })
                    : t('mahasiswa.payments.refund.lead', { amount: f.rupiah(r.amount) })
                }
                data-section="refund"
                data-receipt={r.receipt}
              >
                {r.onChain !== 'REFUND_RECORDED' ? (
                  <div className="grid gap-3">
                    {r.onChain === 'REFUND_CONFIRMED' ? (
                      <Banner tone="ok" data-outcome={r.onChain}>
                        {t('mahasiswa.payments.refund.confirmed')}
                      </Banner>
                    ) : (
                      <Banner tone="bad" data-outcome={r.onChain}>
                        {t('mahasiswa.payments.refund.disputed')}
                      </Banner>
                    )}
                    <div>
                      <Link
                        href={`/mahasiswa/pembayaran/kwitansi/${r.receipt}?jenis=refund`}
                        className={buttonVariants({ variant: 'outline', size: 'sm' })}
                      >
                        {t('mahasiswa.payments.refund.receipt')}
                      </Link>
                    </div>
                  </div>
                ) : !targets ? (
                  <Notice>{t('mahasiswa.payments.refund.noChain')}</Notice>
                ) : !r.salt || !r.refundReceipt || r.amount === null ? (
                  <Notice>{t('mahasiswa.payments.refund.incomplete')}</Notice>
                ) : (
                  <ConfirmAmountForm
                    name={`konfirmasi-refund-${r.receipt.slice(2, 10)}`}
                    target={{
                      kind: 'refund',
                      chainId: targets.chainId,
                      contract: targets.payments,
                      message: {
                        programId: programIdOf(r.program),
                        receipt: r.receipt as `0x${string}`,
                        refundReceipt: r.refundReceipt as `0x${string}`,
                      },
                    }}
                    recipient={r.recipient}
                    committed={r.amount}
                    suggested={credits.filter(x => x.kind === 'REFUND').at(-1)?.credited ?? null}
                    salt={r.salt as `0x${string}`}
                    fields={{ receipt: r.receipt }}
                    action={confirmRefund}
                    submitLabel={t('mahasiswa.payments.refund.submit')}
                  />
                )}
              </Card>
            ))}

          <Card title={t('mahasiswa.payments.bills.title')} description={t('mahasiswa.payments.bills.lead')} data-section="bayar">
            {bills.length === 0 ? (
              <Empty title={t('mahasiswa.payments.bills.empty')}>{t('mahasiswa.payments.bills.emptyBody')}</Empty>
            ) : (
              <ActionForm
                action={payBill}
                submitLabel={t('mahasiswa.payments.bills.submit')}
                pendingLabel={t('mahasiswa.payments.bills.pending')}
                name="bayar-tagihan"
              >
                <Field label={t('mahasiswa.payments.bills.label')} htmlFor="bill" hint={t('mahasiswa.payments.bills.hint')}>
                  <Select id="bill" name="bill" required defaultValue="">
                    <option value="" disabled>
                      {t('mahasiswa.payments.bills.choose')}
                    </option>
                    {billTypes.map(bt => (
                      <optgroup key={bt} label={fee(bt)}>
                        {bills
                          .filter(b => b.feeType === bt)
                          .map(b => (
                            <option key={`${bt}:${b.semester}:${b.golongan}`} value={`${bt}:${b.semester}:${b.golongan}`}>
                              {fee(bt)} {f.semester(b.semester)}
                              {group(b.golongan)} · {f.rupiah(b.amount)}
                              {paid.has(paidKey(bt, b.semester)) ? t('mahasiswa.payments.bills.paid') : ''}
                            </option>
                          ))}
                      </optgroup>
                    ))}
                  </Select>
                </Field>
                {bills.some(b => paid.has(paidKey(b.feeType, b.semester))) && (
                  <Banner tone="warn">{t('mahasiswa.payments.bills.paidWarning')}</Banner>
                )}
              </ActionForm>
            )}
          </Card>
        </div>
        <WalletCard
          login={user.login}
          register={registerWallet}
          purpose={t('mahasiswa.payments.wallet.purpose')}
          registeredNote={t('mahasiswa.payments.wallet.registered')}
        />
      </div>

      <Card
        title={t('mahasiswa.payments.receipts.title')}
        description={t('mahasiswa.payments.receipts.lead')}
        flush
        contentClassName="pt-1"
      >
        {!settlements.ok ? (
          <div className="px-5 pb-5">
            <Notice>{settlements.error}</Notice>
          </div>
        ) : (
          <DataTable
            name="struk-saya"
            placeholder={t('mahasiswa.payments.receipts.search')}
            empty={t('mahasiswa.payments.receipts.empty')}
            initialSort={{ key: 'at', dir: 'desc' }}
            columns={[
              { key: 'at', label: t('mahasiswa.payments.col.time'), sortable: true },
              { key: 'what', label: t('mahasiswa.payments.col.payment') },
              { key: 'amount', label: t('mahasiswa.payments.col.amount'), align: 'right', sortable: true },
              { key: 'chain', label: t('mahasiswa.payments.col.status') },
              { key: 'notes', label: t('mahasiswa.payments.col.notes') },
            ]}
            rows={settlements.data
              .filter(s => s.kind !== 'TRANSFER')
              .map(s => {
                const row = s.receipt ? onChain.get(s.receipt) : undefined
                const refund = s.receipt ? refundOf.get(s.receipt) : undefined
                const isRefund = s.kind === 'REFUND'
                return {
                  id: s.receipt ?? String(s.bank_id),
                  search: `${s.fee_type ?? ''} ${s.fee_type ? fee(s.fee_type) : ''} ${f.semester(s.semester)} ${s.payer ?? ''} ${isRefund ? 'refund' : ''}`,
                  sort: { at: s.at, amount: s.amount },
                  cells: {
                    at: <span className="whitespace-nowrap">{f.dateTime(s.at)}</span>,
                    what: (
                      <div className="min-w-40">
                        <div className="font-medium">
                          {isRefund
                            ? t('mahasiswa.payments.receipts.refundOf', {
                                fee: s.fee_type ? fee(s.fee_type) : '-',
                                semester: f.semester(s.semester),
                              })
                            : `${s.fee_type ? fee(s.fee_type) : '-'} ${f.semester(s.semester)}`}
                        </div>
                        <div className="text-xs text-muted-foreground">
                          {isRefund
                            ? t('mahasiswa.payments.receipts.refundFrom')
                            : s.payer === 'KIP'
                              ? t('mahasiswa.payments.receipts.paidByFund')
                              : t('mahasiswa.payments.receipts.paidByYou')}
                          {isRefund ? '' : group(s.golongan)}
                        </div>
                      </div>
                    ),
                    amount: <span className="whitespace-nowrap tabular-nums">{f.rupiah(s.amount)}</span>,
                    chain: isRefund ? (
                      <Badge tone="info">{t('mahasiswa.payments.receipts.refund')}</Badge>
                    ) : s.state === 'pending' ? (
                      <Badge tone="warn">{t('mahasiswa.payments.receipts.pending')}</Badge>
                    ) : s.state === 'failed' || s.state === 'rejected' ? (
                      <Badge tone="bad">{t('mahasiswa.payments.receipts.failed')}</Badge>
                    ) : row ? (
                      <LedgerBadge state={row.state} />
                    ) : (
                      <Badge tone="info">{t('mahasiswa.payments.receipts.bank')}</Badge>
                    ),
                    notes: (
                      <div className="flex flex-wrap items-center gap-1.5">
                        {s.flags.map(f => (
                          <FlagBadge key={f.kind} kind={f.kind} />
                        ))}
                        {refund && <RefundBadge state={refund.onChain === 'NONE' ? 'REQUESTED' : refund.onChain} />}
                        {s.receipt && s.kind === 'PAYMENT' && s.state === 'settled' && (
                          <Link
                            href={`/mahasiswa/pembayaran/kwitansi/${s.receipt}`}
                            className="text-xs font-medium text-primary hover:underline"
                            data-kwitansi-for={s.receipt}
                          >
                            {t('mahasiswa.payments.receipts.kwitansi')}
                          </Link>
                        )}
                        {s.receipt && refund && (refund.onChain === 'REFUND_CONFIRMED' || refund.onChain === 'REFUND_DISPUTED') && (
                          <Link
                            href={`/mahasiswa/pembayaran/kwitansi/${s.receipt}?jenis=refund`}
                            className="text-xs font-medium text-primary hover:underline"
                            data-kwitansi-refund={s.receipt}
                          >
                            {t('mahasiswa.payments.refund.receipt')}
                          </Link>
                        )}
                      </div>
                    ),
                  },
                }
              })}
          />
        )}
      </Card>
    </StudentWallet>
  )
}
