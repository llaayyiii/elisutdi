'use client'
import Link from 'next/link'
import { Mark } from '@/components/elise'
import { type NavLink, NavMain } from '@/components/nav-main'
import { NavUser, type ShellUser } from '@/components/nav-user'
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarRail,
} from '@/components/ui/sidebar'

export type ShellLabels = {
  menu: string
  menuHint: string
  toggle: string
  close: string
  public: string
  verify: string
  account: string
  settings: string
  logout: string
}

/** The account's own institution in the header (an account belongs to exactly one campus or agency), nav groups, user menu. */
export function AppSidebar({
  org,
  groups,
  user,
  labels,
  verifierUrl,
  logout,
}: {
  org: { name: string; detail: string }
  groups: { label: string; items: NavLink[] }[]
  user: ShellUser
  labels: ShellLabels
  verifierUrl: string
  logout: () => Promise<void>
}) {
  return (
    <Sidebar title={labels.menu} description={labels.menuHint} closeLabel={labels.close}>
      <SidebarHeader>
        <SidebarMenu>
          <SidebarMenuItem>
            <SidebarMenuButton size="lg" asChild tooltip="ELISE">
              <Link href="/beranda">
                <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-sidebar-primary text-sidebar-primary-foreground">
                  <Mark tone="light" alt="" className="h-3" />
                </span>
                <span className="grid min-w-0 flex-1 text-left text-sm leading-tight">
                  <span className="truncate font-semibold">{org.name}</span>
                  <span className="truncate font-mono text-[10px] tracking-wide text-sidebar-foreground/60 uppercase">{org.detail}</span>
                </span>
              </Link>
            </SidebarMenuButton>
          </SidebarMenuItem>
        </SidebarMenu>
      </SidebarHeader>
      <SidebarContent>
        {groups.map(g => (
          <NavMain key={g.label} label={g.label} items={g.items} />
        ))}
        <NavMain label={labels.public} items={[{ title: labels.verify, href: verifierUrl, icon: 'verify', external: true }]} />
      </SidebarContent>
      <SidebarFooter>
        <NavUser user={user} labels={labels} logout={logout} />
      </SidebarFooter>
      <SidebarRail label={labels.toggle} />
    </Sidebar>
  )
}
