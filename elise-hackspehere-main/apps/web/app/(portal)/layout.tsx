import { cookies } from 'next/headers'
import type { ReactNode } from 'react'
import { AppSidebar } from '@/components/app-sidebar'
import { LanguageToggle } from '@/components/language-toggle'
import { PageCrumb } from '@/components/page-crumb'
import { PersonaSwitch } from '@/components/persona-switch'
import { ThemeToggle } from '@/components/theme'
import { Separator } from '@/components/ui/separator'
import { SIDEBAR_COOKIE, SidebarInset, SidebarProvider, SidebarTrigger } from '@/components/ui/sidebar'
import { requireUser } from '@/lib/auth'
import { campusOf, config } from '@/lib/config'
import { getT, type T } from '@/lib/i18n'
import { AGENCY_LABEL, CRUMB_KEYS, isSuperadmin, navGroupsFor, type PortalUser, personaOf } from '@/lib/permissions'
import { logout, switchPersona } from './actions'

function orgOf(user: PortalUser, t: T) {
  if (user.role === 'pemerintah')
    return { name: user.agency ? AGENCY_LABEL[user.agency] : t('shell.org.government'), detail: t('shell.org.government') }
  const c = campusOf(user.program)
  return { name: c ? c.campus : (user.program ?? t('shell.org.campus')), detail: c ? c.prodi : t('shell.org.unconfigured') }
}

export default async function PortalLayout({ children }: { children: ReactNode }) {
  const user = await requireUser()
  const t = await getT()
  const sidebarOpen = (await cookies()).get(SIDEBAR_COOKIE)?.value !== 'false'
  const org = orgOf(user, t)
  const role =
    user.role === 'pemerintah' && user.agency
      ? `${t('shell.role.pemerintah')} · ${AGENCY_LABEL[user.agency]}${isSuperadmin(user) ? ' · superadmin' : ''}`
      : user.role === 'mahasiswa'
        ? `${t('shell.role.mahasiswa')} · ${user.nim}`
        : t(`shell.role.${user.role}`)

  return (
    <SidebarProvider data-app-shell defaultOpen={sidebarOpen}>
      <AppSidebar
        org={org}
        groups={navGroupsFor(user).map(g => ({
          label: t(g.key),
          items: g.items.map(i => ({ title: t(i.key), href: i.href, icon: i.icon })),
        }))}
        user={{ name: user.name, login: user.login, role }}
        verifierUrl={config().verifierUrl}
        labels={{
          menu: t('shell.nav.group.menu'),
          menuHint: org.name,
          toggle: t('shell.nav.toggle'),
          close: t('shell.nav.toggle'),
          public: t('shell.nav.group.public'),
          verify: t('shell.nav.verify'),
          account: t('shell.nav.account'),
          settings: t('shell.nav.settings'),
          logout: t('shell.nav.logout'),
        }}
        logout={logout}
      />
      <SidebarInset>
        <header className="sticky top-0 z-20 flex h-14 shrink-0 items-center gap-2 border-b bg-background/85 backdrop-blur-md">
          <div className="flex min-w-0 items-center gap-2 px-4">
            <SidebarTrigger className="-ml-1" label={t('shell.nav.toggle')} />
            <Separator orientation="vertical" className="mr-1 data-vertical:h-4 data-vertical:self-auto" />
            <PageCrumb root={org.name} titles={Object.fromEntries(Object.entries(CRUMB_KEYS).map(([k, v]) => [k, t(v)]))} />
          </div>
          <div className="ml-auto flex items-center gap-3 px-4">
            {config().demo && (
              <PersonaSwitch
                action={switchPersona}
                current={personaOf(user.role)}
                label={t('shell.demo.viewAs')}
                options={{ kampus: t('shell.demo.kampus'), pemerintah: t('shell.demo.pemerintah'), mahasiswa: t('shell.demo.mahasiswa') }}
              />
            )}
            <LanguageToggle />
            <ThemeToggle label={t('shell.theme.toggle')} />
          </div>
        </header>
        <main className="mx-auto grid w-full max-w-7xl flex-1 content-start gap-6 px-4 py-8 md:px-8">{children}</main>
      </SidebarInset>
    </SidebarProvider>
  )
}
