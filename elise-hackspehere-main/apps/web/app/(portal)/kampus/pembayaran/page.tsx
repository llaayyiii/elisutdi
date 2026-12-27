import { AlertTriangleIcon, CheckCircle2Icon, EyeOffIcon, ReceiptTextIcon } from 'lucide-react'
import type { Metadata } from 'next'
import Link from 'next/link'
import { ActionForm } from '@/components/action-form'
import { DataTable } from '@/components/data-table'
import { Card, Empty, Hash, Notice, PageHeader, Stat } from '@/components/elise'
import { ExportMenu } from '@/components/export-menu'
import { FlagBadge, LedgerBadge, RefundBadge } from '@/components/payment-badges'
import { Badge } from '@/components/ui/badge'
import { Field, Input, Select } from '@/components/ui/input'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { portalDb, requireUser } from '@/lib/auth'
import { config, programName } from '@/lib/config'
import { getI18n, getT } from '@/lib/i18n'
import { countFinding, findingLabel, findingsOf, isDoubleCharge } from '@/lib/payment-findings'
import { feeLabel, golonganSuffix, payerLabel } from '@/lib/payment-labels'
import { can } from '@/lib/permissions'
import { exportOptions } from '@/lib/reports/sources'
import { campusApi, FEE_TYPES, gatewayApi } from '@/lib/services'
import { bookPayment, publishFee, requestRefund } from '../actions'

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getT())('kampus.payments.metaTitle') }
}

export default async function CampusPaymentsPage() {
  const user = await requireUser('/kampus/pembayaran')
  const i18n = await getI18n()
  const { t, f } = i18n
  const options = exportOptions()
  const api = campusApi(user)
  const gateway = gatewayApi(user)
  const c = config()
  const [ledger, settlements, refunds, fees, ...grades] = await Promise.all([
    api.payments(),
    gateway.settlements(),
    gateway.refunds(),
    api.fees(),
    ...c.semesters.map(s => api.grades(s)),
  ])
  const admin = can(user, 'payments.book')
  const db = await portalDb()
  const names = new Map<string, string>()
  for (const g of grades) if (g.ok) for (const x of g.data.grades) names.set(x.nim, x.name)
  const bank = new Map((settlements.ok ? settlements.data : []).filter(s => s.receipt).map(s => [s.receipt as string, s]))
  const refundOf = new Map((refunds.ok ? refunds.data : []).map(r => [r.receipt, r]))
  const rows = ledger.ok ? ledger.data : []
  const paymentNims = [...new Set(rows.map(r => r.record?.nim ?? bank.get(r.receipt)?.nim ?? null).filter((n): n is string => !!n))]
  const paymentWallets = new Map(
    await Promise.all(paymentNims.map(async n => [n, user.program ? await db.walletOf(user.program, n, 'payment') : null] as const)),
  )
  const count = (f: (r: (typeof rows)[number]) => boolean) => rows.filter(f).length
  // the same finding definitions as the government audit (lib/payment-findings)
  const findingInput = (r: (typeof rows)[number]) => ({
    state: r.state,
    doubleCharged: r.doubleCharged,
    flags: bank.get(r.receipt)?.flags ?? [],
    refunded: !!(r.refund || refundOf.get(r.receipt)),
  })
  const inputs = rows.map(findingInput)
  const double = countFinding(inputs, 'BAYAR_GANDA')
  const openDouble = count(r => r.doubleCharged)
  const year = Math.floor((c.semesters.at(-1) ?? 20251) / 10)

  return (
    <>
      <PageHeader
        label={programName(user.program ?? '')}
        title={t('kampus.payments.title')}
        actions={
          <ExportMenu
            name="buku-pembayaran"
            action="/kampus/ekspor/buku-pembayaran"
            filters={[
              { name: 'jenis', label: t('kampus.payments.export.fee'), options: options.fees },
              { name: 'status', label: t('common.word.status'), options: options.ledgerStates },
            ]}
          />
        }
      >
        {t('kampus.payments.lead')}
      </PageHeader>
      <div className="grid grid-cols-2 gap-3 md:gap-4 xl:grid-cols-4">
        <Stat
          label={t('kampus.payments.stat.recorded')}
          icon={<ReceiptTextIcon />}
          value={ledger.ok ? rows.length : '-'}
          hint={t('kampus.payments.stat.recordedHint')}
        />
        <Stat
          label={t('kampus.payments.stat.matched')}
          icon={<CheckCircle2Icon />}
          value={count(r => r.state === 'COCOK')}
          hint={t('kampus.payments.stat.matchedHint')}
        />
        <Stat
          label={t('kampus.payments.stat.notBooked')}
          icon={<EyeOffIcon />}
          value={
            <span className={count(r => r.state === 'TIDAK DICATAT KAMPUS') ? 'text-bad-foreground' : ''}>
              {count(r => r.state === 'TIDAK DICATAT KAMPUS')}
            </span>
          }
          hint={t('kampus.payments.stat.notBookedHint')}
          data-count="belum-dibukukan"
        />
        <Stat
          label={t('kampus.payments.stat.double')}
          icon={<AlertTriangleIcon />}
          value={<span className={openDouble ? 'text-bad-foreground' : ''}>{double}</span>}
          hint={openDouble ? t('kampus.payments.stat.doubleOpen', { count: openDouble }) : t('kampus.payments.stat.doubleSettled')}
          data-count="bayar-ganda"
        />
      </div>

      <Card title={t('kampus.payments.book.title')} description={t('kampus.payments.book.lead')} flush contentClassName="pt-1">
        {!ledger.ok ? (
          <div className="px-5 pb-5">
            <Notice>{ledger.error}</Notice>
          </div>
        ) : (
          <>
            {!settlements.ok && (
              <div className="px-5 pb-4">
                <Notice>{settlements.error}</Notice>
              </div>
            )}
            <DataTable
              name="buku-pembayaran"
              placeholder={t('kampus.payments.book.search')}
              empty={t('kampus.payments.book.empty')}
              initialSort={{ key: 'at', dir: 'desc' }}
              facets={[
                {
                  key: 'fee',
                  label: t('kampus.payments.facet.fee'),
                  options: [...new Set(rows.map(r => r.feeType))].map(x => ({ value: x, label: feeLabel(t, x) })),
                },
                {
                  key: 'state',
                  label: t('common.word.status'),
                  options: [
                    { value: 'COCOK', label: t('kampus.payments.facet.matched') },
                    { value: 'TIDAK DICATAT KAMPUS', label: t('kampus.payments.facet.notBooked') },
                    { value: 'LAIN', label: t('kampus.payments.facet.other') },
                  ],
                },
                {
                  key: 'finding',
                  label: t('kampus.payments.facet.finding'),
                  options: (['BAYAR_GANDA', 'REFUND', 'TARIF'] as const).map(x => ({ value: x, label: findingLabel(t, x) })),
                },
              ]}
              columns={[
                { key: 'at', label: t('kampus.payments.col.time'), sortable: true },
                { key: 'student', label: t('kampus.payments.col.student') },
                { key: 'what', label: t('kampus.payments.col.payment') },
                { key: 'amount', label: t('kampus.payments.col.amount'), align: 'right', sortable: true },
                { key: 'state', label: t('common.word.status') },
                { key: 'notes', label: t('kampus.payments.col.notes') },
                ...(admin ? [{ key: 'action', label: '' }] : []),
              ]}
              rows={rows.map(r => {
                const s = bank.get(r.receipt)
                const nim = r.record?.nim ?? s?.nim ?? null
                const semester = r.record?.semester ?? s?.semester ?? null
                const payer = r.record?.payer ?? s?.payer ?? null
                const amount = r.record?.amount ?? s?.amount ?? null
                const at = r.record?.paidAt ?? s?.at ?? r.bankAt
                const refund = refundOf.get(r.receipt)
                const canBook =
                  admin &&
                  r.campusAt === 0 &&
                  !r.refund &&
                  !refund &&
                  (r.record?.bookState === 'received' || r.record?.bookState === 'failed')
                const canRefund = admin && r.doubleCharged && !r.refund && !refund && payer === 'MAHASISWA'
                const wallet = nim ? (paymentWallets.get(nim) ?? null) : null
                return {
                  id: r.receipt,
                  search: `${nim ?? ''} ${nim ? (names.get(nim) ?? '') : ''} ${semester ? f.semester(semester) : ''} ${r.feeType}`,
                  sort: { at, amount: amount ?? 0 },
                  facets: {
                    fee: r.feeType,
                    state: r.state === 'COCOK' || r.state === 'TIDAK DICATAT KAMPUS' ? r.state : 'LAIN',
                    finding: findingsOf(findingInput(r)),
                  },
                  cells: {
                    at: <span className="whitespace-nowrap">{f.dateTime(at)}</span>,
                    student: nim ? (
                      <div className="min-w-36">
                        <div className="font-medium whitespace-nowrap">{names.get(nim) ?? nim}</div>
                        <div className="font-mono text-xs text-muted-foreground">{nim}</div>
                      </div>
                    ) : (
                      <span className="text-muted-foreground">{t('kampus.payments.notInBook')}</span>
                    ),
                    what: (
                      <div className="whitespace-nowrap">
                        <div>
                          {feeLabel(t, r.feeType)} {semester ? f.semester(semester) : ''}
                        </div>
                        <div className="text-xs text-muted-foreground">
                          {payerLabel(t, payer)}
                          {golonganSuffix(t, r.record?.golongan)}
                        </div>
                      </div>
                    ),
                    amount: <span className="whitespace-nowrap tabular-nums">{f.rupiah(amount)}</span>,
                    state: <LedgerBadge state={r.state} />,
                    notes: (
                      <div className="flex max-w-64 flex-wrap gap-1.5">
                        {isDoubleCharge(findingInput(r)) && <FlagBadge kind="BAYAR_GANDA" />}
                        {(s?.flags ?? [])
                          .filter(f => f.kind !== 'BAYAR_GANDA')
                          .map(f => (
                            <FlagBadge key={f.kind} kind={f.kind} />
                          ))}
                        {(r.refund || refund) && (
                          <RefundBadge state={r.refund?.state ?? (refund?.onChain === 'NONE' || !refund ? 'REQUESTED' : refund.onChain)} />
                        )}
                        <Hash value={r.receipt} />
                        {s && (
                          <Link
                            href={`/kampus/pembayaran/kwitansi/${r.receipt}`}
                            className="text-xs font-medium text-primary hover:underline"
                            data-kwitansi-for={r.receipt}
                          >
                            {t('kampus.payments.receipt')}
                          </Link>
                        )}
                        {s && r.refund && r.refund.state !== 'REFUND_RECORDED' && (
                          <Link
                            href={`/kampus/pembayaran/kwitansi/${r.receipt}?jenis=refund`}
                            className="text-xs font-medium text-primary hover:underline"
                            data-kwitansi-refund={r.receipt}
                          >
                            {t('kampus.payments.refundReceipt')}
                          </Link>
                        )}
                      </div>
                    ),
                    ...(admin
                      ? {
                          action:
                            canBook || canRefund ? (
                              <div className="grid min-w-44 gap-2">
                                {canBook && (
                                  <ActionForm
                                    action={bookPayment}
                                    submitLabel={t('kampus.payments.book.submit')}
                                    pendingLabel={t('kampus.payments.book.pending')}
                                    size="sm"
                                    name={`bukukan-${r.receipt.slice(2, 10)}`}
                                  >
                                    <input type="hidden" name="receipt" value={r.receipt} />
                                  </ActionForm>
                                )}
                                {canRefund &&
                                  (wallet ? (
                                    <ActionForm
                                      action={requestRefund}
                                      submitLabel={t('kampus.payments.refund.submit')}
                                      pendingLabel={t('kampus.payments.refund.pending')}
                                      size="sm"
                                      variant="outline"
                                      name={`refund-${r.receipt.slice(2, 10)}`}
                                    >
                                      <input type="hidden" name="receipt" value={r.receipt} />
                                    </ActionForm>
                                  ) : (
                                    <span className="text-xs text-muted-foreground">{t('kampus.payments.refund.noWallet')}</span>
                                  ))}
                              </div>
                            ) : null,
                        }
                      : {}),
                  },
                }
              })}
            />
          </>
        )}
      </Card>

      <div className="grid items-start gap-6 xl:grid-cols-[minmax(0,1fr)_24rem]">
        <Card title={t('kampus.payments.fees.title')} description={t('kampus.payments.fees.lead')} flush>
          {!fees.ok ? (
            <div className="px-5 pb-5">
              <Notice>{fees.error}</Notice>
            </div>
          ) : fees.data.length === 0 ? (
            <div className="px-5 pb-5">
              <Empty title={t('kampus.payments.fees.emptyTitle')}>{t('kampus.payments.fees.empty')}</Empty>
            </div>
          ) : (
            <Table data-table="tarif">
              <TableHeader>
                <TableRow className="hover:bg-transparent">
                  <TableHead>{t('kampus.payments.fees.col.year')}</TableHead>
                  <TableHead>{t('kampus.payments.fees.col.type')}</TableHead>
                  <TableHead>{t('kampus.payments.fees.col.golongan')}</TableHead>
                  <TableHead className="text-right">{t('kampus.payments.fees.col.current')}</TableHead>
                  <TableHead>{t('kampus.payments.fees.col.version')}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {fees.data.map(fee => {
                  const last = fee.versions.at(-1)
                  return (
                    <TableRow key={`${fee.academicYear}:${fee.feeType}:${fee.golongan}`} data-row={`${fee.feeType}:${fee.golongan}`}>
                      <TableCell className="whitespace-nowrap">
                        {fee.academicYear}/{fee.academicYear + 1}
                      </TableCell>
                      <TableCell>{feeLabel(t, fee.feeType)}</TableCell>
                      <TableCell>{fee.golongan || '-'}</TableCell>
                      <TableCell className="text-right whitespace-nowrap tabular-nums">
                        {fee.current ? f.rupiah(fee.current.amount) : <Badge tone="warn">{t('kampus.payments.fees.notInEffect')}</Badge>}
                      </TableCell>
                      <TableCell>
                        <div className="text-xs whitespace-nowrap">v{fee.versions.length}</div>
                        {last?.reason && <div className="max-w-56 text-xs text-muted-foreground">{last.reason}</div>}
                      </TableCell>
                    </TableRow>
                  )
                })}
              </TableBody>
            </Table>
          )}
        </Card>
        <Card title={t('kampus.payments.publish.title')} description={t('kampus.payments.publish.lead')} contentClassName="grid gap-3">
          {!can(user, 'fees.publish') ? (
            <p className="text-sm text-muted-foreground">{t('kampus.payments.publish.adminOnly')}</p>
          ) : (
            <ActionForm
              action={publishFee}
              submitLabel={t('kampus.payments.publish.submit')}
              pendingLabel={t('kampus.payments.publish.pending')}
              name="terbitkan-tarif"
            >
              <div className="grid grid-cols-2 gap-3">
                <Field label={t('kampus.payments.publish.year')} htmlFor="fee-year">
                  <Select id="fee-year" name="academicYear" defaultValue={year}>
                    {[year - 1, year, year + 1].map(y => (
                      <option key={y} value={y}>
                        {y}/{y + 1}
                      </option>
                    ))}
                  </Select>
                </Field>
                <Field label={t('kampus.payments.publish.type')} htmlFor="fee-type">
                  <Select id="fee-type" name="feeType" defaultValue="UKT">
                    {FEE_TYPES.map(x => (
                      <option key={x} value={x}>
                        {feeLabel(t, x)}
                      </option>
                    ))}
                  </Select>
                </Field>
                <Field
                  label={t('kampus.payments.publish.golongan')}
                  htmlFor="fee-golongan"
                  hint={t('kampus.payments.publish.golonganHint')}
                >
                  <Input id="fee-golongan" name="golongan" type="number" min={0} max={255} defaultValue={1} required />
                </Field>
                <Field label={t('kampus.payments.publish.amount')} htmlFor="fee-amount">
                  <Input id="fee-amount" name="amount" inputMode="numeric" placeholder="4800000" required className="font-mono" />
                </Field>
              </div>
              <Field label={t('kampus.payments.publish.reason')} htmlFor="fee-reason" hint={t('kampus.payments.publish.reasonHint')}>
                <Input id="fee-reason" name="reason" maxLength={1000} />
              </Field>
            </ActionForm>
          )}
        </Card>
      </div>
    </>
  )
}
