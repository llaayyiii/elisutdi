import { UserCheckIcon, UserPlusIcon, UserXIcon } from 'lucide-react'
import type { Metadata } from 'next'
import { DataTable } from '@/components/data-table'
import { Card, PageHeader, Stat } from '@/components/elise'
import { OneTimeLinkForm } from '@/components/one-time-link'
import { RowAction } from '@/components/row-action'
import { Badge } from '@/components/ui/badge'
import { Field, Input, Select } from '@/components/ui/input'
import { portalDb, requireUser } from '@/lib/auth'
import { programName } from '@/lib/config'
import { getI18n, getT } from '@/lib/i18n'
import { STAFF_ROLES, staffRoleLabel } from '@/lib/staff'
import { addStaff, resetPassword, setStaffActive } from './actions'

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getT())('kampus.staff.metaTitle') }
}

export default async function StaffPage() {
  const user = await requireUser('/kampus/pengguna')
  const { t, f } = await getI18n()
  const db = await portalDb()
  const staff = await db.staffOf(user.program ?? '')
  const pending = new Map(await Promise.all(staff.map(async s => [s.id, await db.openLinkOf(s.id)] as const)))
  const active = staff.filter(s => s.active)

  return (
    <>
      <PageHeader label={programName(user.program ?? '')} title={t('kampus.staff.title')}>
        {t('kampus.staff.lead')}
      </PageHeader>
      <div className="grid grid-cols-2 gap-3 md:gap-4 xl:grid-cols-3">
        <Stat
          label={t('kampus.staff.stat.active')}
          icon={<UserCheckIcon />}
          value={active.length}
          hint={t('kampus.staff.stat.activeHint', { count: active.filter(s => s.role === 'admin').length })}
        />
        <Stat
          label={t('kampus.staff.stat.pending')}
          icon={<UserPlusIcon />}
          value={staff.filter(s => s.active && pending.get(s.id)).length}
          hint={t('kampus.staff.stat.pendingHint')}
        />
        <Stat
          label={t('kampus.staff.stat.inactive')}
          icon={<UserXIcon />}
          value={staff.length - active.length}
          hint={t('kampus.staff.stat.inactiveHint')}
        />
      </div>

      <div className="grid items-start gap-6 xl:grid-cols-[minmax(0,1fr)_24rem]">
        <Card title={t('kampus.staff.list.title')} description={t('kampus.staff.list.count', { count: staff.length })} flush>
          <DataTable
            name="pengguna"
            placeholder={t('kampus.staff.list.search')}
            initialSort={{ key: 'name', dir: 'asc' }}
            facets={[
              {
                key: 'role',
                label: t('kampus.staff.facet.role'),
                options: STAFF_ROLES.map(r => ({ value: r, label: t(`kampus.staff.roleShort.${r}`) })),
              },
              {
                key: 'state',
                label: t('common.word.status'),
                options: (['aktif', 'menunggu', 'nonaktif'] as const).map(v => ({ value: v, label: t(`kampus.staff.state.${v}`) })),
              },
            ]}
            columns={[
              { key: 'name', label: t('kampus.staff.col.name'), sortable: true },
              { key: 'role', label: t('kampus.staff.col.role') },
              { key: 'state', label: t('common.word.status') },
              { key: 'created', label: t('kampus.staff.col.created'), sortable: true },
              { key: 'actions', label: '', align: 'right' },
            ]}
            rows={staff.map(s => {
              const link = pending.get(s.id)
              const state = (!s.active ? 'nonaktif' : link ? 'menunggu' : 'aktif') as 'nonaktif' | 'menunggu' | 'aktif'
              const self = s.id === user.id
              return {
                id: String(s.id),
                search: `${s.name} ${s.login}`,
                sort: { name: s.name, created: s.created_at },
                facets: { role: s.role, state },
                cells: {
                  name: (
                    <div className="min-w-40" data-login={s.login}>
                      <div className="font-medium whitespace-nowrap">
                        {s.name}
                        {self && <span className="ml-2 text-xs text-muted-foreground">{t('kampus.staff.you')}</span>}
                      </div>
                      <div className="font-mono text-xs text-muted-foreground">{s.login}</div>
                    </div>
                  ),
                  role: <span className="whitespace-nowrap">{staffRoleLabel(t, s.role as 'admin' | 'dosen')}</span>,
                  state: (
                    <div className="grid gap-1" data-state={state}>
                      <Badge tone={state === 'aktif' ? 'ok' : state === 'menunggu' ? 'warn' : 'outline'}>
                        {t(`kampus.staff.state.${state}`)}
                      </Badge>
                      {link && s.active && (
                        <span className="text-xs text-muted-foreground">
                          {t('kampus.staff.linkValid', { date: f.dateTime(link.expires_at) })}
                        </span>
                      )}
                    </div>
                  ),
                  created: (
                    <div className="text-xs whitespace-nowrap text-muted-foreground">
                      {f.dateTime(s.created_at)}
                      {s.created_by && <div>{t('kampus.staff.createdBy', { login: s.created_by })}</div>}
                    </div>
                  ),
                  actions: self ? null : (
                    <div className="flex flex-col items-end gap-2 text-left">
                      {s.active && (
                        <RowAction label={t('kampus.staff.reset')}>
                          <OneTimeLinkForm
                            action={resetPassword}
                            submitLabel={t('kampus.staff.reset.submit')}
                            pendingLabel={t('kampus.staff.reset.pending')}
                            size="sm"
                            className="mt-2 w-72"
                            name={`reset-${s.login}`}
                          >
                            <input type="hidden" name="id" value={s.id} />
                            <p className="text-xs text-muted-foreground">{t('kampus.staff.reset.note')}</p>
                          </OneTimeLinkForm>
                        </RowAction>
                      )}
                      <OneTimeLinkForm
                        action={setStaffActive}
                        submitLabel={t(s.active ? 'kampus.staff.deactivate' : 'kampus.staff.reactivate')}
                        pendingLabel={t('common.action.saving')}
                        variant={s.active ? 'destructive' : 'outline'}
                        size="sm"
                        className="justify-items-end"
                        name={`${s.active ? 'nonaktifkan' : 'aktifkan'}-${s.login}`}
                      >
                        <input type="hidden" name="id" value={s.id} />
                        <input type="hidden" name="active" value={s.active ? '0' : '1'} />
                      </OneTimeLinkForm>
                    </div>
                  ),
                },
              }
            })}
          />
        </Card>

        <Card title={t('kampus.staff.add.title')} description={t('kampus.staff.add.lead')}>
          <OneTimeLinkForm
            action={addStaff}
            submitLabel={t('kampus.staff.add.submit')}
            pendingLabel={t('kampus.staff.add.pending')}
            name="tambah-pengguna"
          >
            <Field label={t('kampus.staff.add.name')} htmlFor="staff-name">
              <Input id="staff-name" name="name" required minLength={2} maxLength={100} autoComplete="off" />
            </Field>
            <Field label={t('kampus.staff.add.login')} htmlFor="staff-login" hint={t('kampus.staff.add.loginHint')}>
              <Input
                id="staff-login"
                name="login"
                required
                minLength={3}
                maxLength={40}
                pattern="[a-z0-9][a-z0-9._\-]{2,39}"
                autoComplete="off"
                spellCheck={false}
              />
            </Field>
            <Field label={t('kampus.staff.add.role')} htmlFor="staff-role" hint={t('kampus.staff.add.roleHint')}>
              <Select id="staff-role" name="role" defaultValue="dosen">
                {STAFF_ROLES.map(r => (
                  <option key={r} value={r}>
                    {staffRoleLabel(t, r)}
                  </option>
                ))}
              </Select>
            </Field>
          </OneTimeLinkForm>
        </Card>
      </div>
    </>
  )
}
