import { AlertTriangleIcon, EyeOffIcon, ReceiptTextIcon, RotateCcwIcon } from 'lucide-react'
import Link from 'next/link'
import { DataTable } from '@/components/data-table'
import { Banner, Card, Hash, Notice, PageHeader, Stat } from '@/components/elise'
import { ExportMenu } from '@/components/export-menu'
import { FlagBadge, LedgerBadge, RefundBadge } from '@/components/payment-badges'
import { Badge } from '@/components/ui/badge'
import { requireUser } from '@/lib/auth'
import { programName } from '@/lib/config'
import { getI18n, getT } from '@/lib/i18n'
import { countFinding, FINDINGS, findingsOf, isDoubleCharge } from '@/lib/payment-findings'
import { exportOptions } from '@/lib/reports/sources'
import { type AuditRow, FEE_TYPES, type FeeType, fundApi, fundServices, gatewayApi } from '@/lib/services'

export async function generateMetadata() {
  return { title: (await getT())('pemerintah.payments.title') }
}

const findingInput = (r: AuditRow) => ({ state: r.state, doubleCharged: r.doubleCharged, flags: r.flags, refunded: !!r.refund })

export default async function PaymentAuditPage() {
  const user = await requireUser('/pemerintah/pembayaran')
  const { t, f } = await getI18n()
  const feeLabel = (fee: string) => ((FEE_TYPES as readonly string[]).includes(fee) ? t(`pemerintah.payments.fee.${fee as FeeType}`) : fee)
  const [audit, funds] = await Promise.all([
    gatewayApi(user).audit(),
    Promise.all(fundServices().map(async f => ({ funder: f, res: await fundApi(user, f).funds() }))),
  ])
  // which fund (and funder) paid a receipt, from each funder's own service
  const fundName = new Map(
    funds.flatMap(({ funder, res }) => (res.ok ? res.data.map(x => [x.fund_id.toLowerCase(), `${x.name} · ${funder.name}`] as const) : [])),
  )
  const rows = audit.ok ? audit.data : []
  const count = (f: (r: AuditRow) => boolean) => rows.filter(f).length
  const inputs = rows.map(findingInput)
  const hidden = countFinding(inputs, 'TIDAK_DIBUKUKAN')
  const double = countFinding(inputs, 'BAYAR_GANDA')
  const openDouble = count(r => r.doubleCharged)

  return (
    <>
      <PageHeader
        label={t('pemerintah.area')}
        title={t('pemerintah.payments.title')}
        actions={
          <ExportMenu
            name="audit-pembayaran"
            action="/pemerintah/ekspor/audit-pembayaran"
            filters={[
              { name: 'prodi', label: t('common.word.program'), options: exportOptions().programs },
              { name: 'jenis', label: t('pemerintah.payments.export.fee'), options: exportOptions().fees },
              { name: 'temuan', label: t('pemerintah.payments.export.finding'), options: exportOptions().findings },
            ]}
          />
        }
      >
        {t('pemerintah.payments.lead')}
      </PageHeader>
      <div className="grid grid-cols-2 gap-3 md:gap-4 xl:grid-cols-4">
        <Stat
          label={t('pemerintah.payments.stat.receipts')}
          icon={<ReceiptTextIcon />}
          value={audit.ok ? rows.length : '-'}
          hint={t('pemerintah.payments.stat.receiptsHint', { count: new Set(rows.map(r => r.program)).size })}
        />
        <Stat
          label={t('pemerintah.payments.stat.hidden')}
          icon={<EyeOffIcon />}
          value={<span className={hidden ? 'text-bad-foreground' : ''}>{hidden}</span>}
          hint={t('pemerintah.payments.stat.hiddenHint')}
          data-count="tersembunyi"
        />
        <Stat
          label={t('pemerintah.payments.stat.double')}
          icon={<AlertTriangleIcon />}
          value={<span className={double ? 'text-bad-foreground' : ''}>{double}</span>}
          hint={openDouble ? t('pemerintah.payments.stat.doubleOpen', { count: openDouble }) : t('pemerintah.payments.stat.doubleResolved')}
          data-count="bayar-ganda"
        />
        <Stat
          label={t('pemerintah.payments.stat.refunds')}
          icon={<RotateCcwIcon />}
          value={countFinding(inputs, 'REFUND')}
          hint={t('pemerintah.payments.stat.refundsHint', {
            waiting: count(r => r.refund?.state === 'REFUND_RECORDED'),
            short: count(r => r.refund?.state === 'REFUND_DISPUTED'),
          })}
          data-count="refund"
        />
      </div>
      <Banner tone="muted">{t('pemerintah.payments.privacy')}</Banner>
      <Card title={t('pemerintah.payments.table.title')} description={t('pemerintah.payments.table.lead')} flush contentClassName="pt-1">
        {!audit.ok ? (
          <div className="px-5 pb-5">
            <Notice>{audit.error}</Notice>
          </div>
        ) : (
          <DataTable
            name="audit-pembayaran"
            placeholder={t('pemerintah.payments.table.search')}
            empty={t('pemerintah.payments.table.empty')}
            pageSize={15}
            initialSort={{ key: 'at', dir: 'desc' }}
            facets={[
              {
                key: 'fee',
                label: t('pemerintah.payments.facet.fee'),
                options: [...new Set(rows.map(r => r.feeType))].map(fee => ({ value: fee, label: feeLabel(fee) })),
              },
              {
                key: 'finding',
                label: t('pemerintah.payments.facet.finding'),
                options: FINDINGS.filter(x => x !== 'TANPA_BANK' || countFinding(inputs, x) > 0).map(x => ({
                  value: x,
                  label: t(`pemerintah.payments.finding.${x}`),
                })),
              },
            ]}
            columns={[
              { key: 'program', label: t('common.word.program'), sortable: true },
              { key: 'student', label: t('common.word.student') },
              { key: 'what', label: t('pemerintah.payments.col.payment') },
              { key: 'amount', label: t('common.word.amount'), align: 'right', sortable: true },
              { key: 'notes', label: t('pemerintah.payments.col.notes') },
            ]}
            rows={rows.map(r => ({
              id: r.receipt,
              search: `${programName(r.program)} ${r.nim ?? ''} ${r.semester ? f.semester(r.semester) : ''} ${r.feeType} ${feeLabel(r.feeType)}`,
              sort: { at: r.paidAt ?? r.bankAt ?? r.campusAt, program: programName(r.program), amount: r.amount ?? 0 },
              facets: { fee: r.feeType, finding: findingsOf(findingInput(r)) },
              cells: {
                program: (
                  <div className="min-w-36">
                    <div>{programName(r.program)}</div>
                    <div className="text-xs whitespace-nowrap text-muted-foreground">
                      {f.dateTime(r.paidAt ?? (r.bankAt || r.campusAt))}
                    </div>
                  </div>
                ),
                student: r.nim ? (
                  <span className="font-mono text-xs" data-nim={r.nim}>
                    {r.nim}
                  </span>
                ) : r.nimMasked ? (
                  <span className="font-mono text-xs text-muted-foreground" title={t('pemerintah.payments.maskedTitle')}>
                    {r.nimMasked}
                  </span>
                ) : (
                  <span className="text-xs text-muted-foreground">{t('pemerintah.payments.unknownStudent')}</span>
                ),
                what: (
                  <div className="min-w-40">
                    <div>
                      {feeLabel(r.feeType)} {r.semester ? f.semester(r.semester) : ''}
                    </div>
                    <div className="text-xs text-muted-foreground">
                      {r.kip
                        ? (fundName.get(r.fundId?.toLowerCase() ?? '') ?? t('pemerintah.payments.payer.fund'))
                        : r.clean
                          ? t('pemerintah.payments.payer.hidden')
                          : r.payer === 'KIP'
                            ? t('pemerintah.payments.payer.aid')
                            : t('pemerintah.payments.payer.student')}
                    </div>
                  </div>
                ),
                amount: <span className="whitespace-nowrap tabular-nums">{f.rupiah(r.amount)}</span>,
                notes: (
                  <div className="flex max-w-64 flex-wrap gap-1.5">
                    <LedgerBadge state={r.state} />
                    {r.clean && <Badge tone="outline">{t('pemerintah.payments.badge.clean')}</Badge>}
                    {isDoubleCharge(r) && <FlagBadge kind="BAYAR_GANDA" />}
                    {r.flags
                      .filter(f => f.kind !== 'BAYAR_GANDA')
                      .map(f => (
                        <FlagBadge key={f.kind} kind={f.kind} />
                      ))}
                    {r.refund && <RefundBadge state={r.refund.state} />}
                    {r.kip && <Badge tone="info">{t('pemerintah.payments.badge.scholarship')}</Badge>}
                    <Hash value={r.receipt} />
                    {r.bankAt > 0 && (
                      <Link
                        href={`/pemerintah/pembayaran/kwitansi/${r.receipt}`}
                        className="text-xs font-medium text-primary hover:underline"
                      >
                        {t('pemerintah.payments.receiptLink')}
                      </Link>
                    )}
                  </div>
                ),
              },
            }))}
          />
        )}
      </Card>
    </>
  )
}
