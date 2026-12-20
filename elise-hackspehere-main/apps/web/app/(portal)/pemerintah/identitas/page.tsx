import { DataTable } from '@/components/data-table'
import { Card, Notice, PageHeader, Stat } from '@/components/elise'
import { requireUser } from '@/lib/auth'
import { registeredPrograms } from '@/lib/chain'
import { config, programName } from '@/lib/config'
import { getI18n, getT } from '@/lib/i18n'
import { identityApi } from '@/lib/identity'

export async function generateMetadata() {
  return { title: (await getT())('pemerintah.identity.metaTitle') }
}

export default async function IdentityStatsPage() {
  const user = await requireUser('/pemerintah/identitas')
  const { t } = await getI18n()
  const res = await identityApi(user).stats()
  let chainPrograms: string[] = []
  try {
    chainPrograms = registeredPrograms()
  } catch {}
  const stats = res.ok ? res.data : []
  // every program the portal knows, also those without any binding yet
  const programs = [...new Set([...chainPrograms, ...config().campuses.map(c => c.program), ...stats.map(s => s.program)])].sort()
  const rows = programs.map(p => stats.find(s => s.program === p) ?? { program: p, active: 0, revoked: 0 })
  const total = rows.reduce((n, r) => n + r.active, 0)

  return (
    <>
      <PageHeader label={t('pemerintah.identity.label')} title={t('pemerintah.identity.title')}>
        {t('pemerintah.identity.lead')}
      </PageHeader>
      {!res.ok && <Notice>{res.error}</Notice>}
      <div className="grid grid-cols-2 gap-3 md:gap-4 xl:grid-cols-4">
        <Stat
          label={t('pemerintah.identity.stat.verified')}
          value={<span data-stat="aktif">{total}</span>}
          hint={t('pemerintah.identity.stat.verifiedHint')}
        />
        <Stat
          label={t('pemerintah.identity.stat.programs')}
          value={rows.filter(r => r.active > 0).length}
          hint={t('pemerintah.identity.stat.programsHint', { count: rows.length })}
        />
        <Stat
          label={t('pemerintah.identity.stat.revoked')}
          value={rows.reduce((n, r) => n + r.revoked, 0)}
          hint={t('pemerintah.identity.stat.revokedHint')}
        />
      </div>
      <Card title={t('pemerintah.identity.table.title')} description={t('pemerintah.identity.table.lead')} flush contentClassName="pt-1">
        <DataTable
          name="identitas-prodi"
          placeholder={t('pemerintah.identity.table.search')}
          empty={t('pemerintah.identity.table.empty')}
          columns={[
            { key: 'program', label: t('pemerintah.identity.col.program'), sortable: true },
            { key: 'active', label: t('pemerintah.identity.col.active'), align: 'right', sortable: true },
            { key: 'revoked', label: t('pemerintah.identity.col.revoked'), align: 'right', sortable: true },
          ]}
          rows={rows.map(r => ({
            id: r.program,
            search: `${programName(r.program)} ${r.program}`,
            sort: { program: programName(r.program), active: r.active, revoked: r.revoked },
            cells: {
              program: <span className="block min-w-44">{programName(r.program)}</span>,
              active: <span className="tabular-nums">{r.active}</span>,
              revoked: <span className="tabular-nums text-muted-foreground">{r.revoked}</span>,
            },
          }))}
        />
      </Card>
    </>
  )
}
