'use client'
import {
  AwardIcon,
  BadgeCheckIcon,
  BotIcon,
  Building2Icon,
  EyeIcon,
  FileCheck2Icon,
  FingerprintIcon,
  FolderLockIcon,
  GraduationCapIcon,
  HandCoinsIcon,
  HouseIcon,
  IdCardIcon,
  InboxIcon,
  KeyRoundIcon,
  LandmarkIcon,
  MessageCircleQuestionIcon,
  MessageSquareWarningIcon,
  RadarIcon,
  ReceiptTextIcon,
  ScaleIcon,
  ScrollTextIcon,
  SendIcon,
  UsersIcon,
} from 'lucide-react'
import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { SidebarGroup, SidebarGroupLabel, SidebarMenu, SidebarMenuButton, SidebarMenuItem } from '@/components/ui/sidebar'
import type { NavIcon } from '@/lib/permissions'

const ICONS: Record<NavIcon, typeof HouseIcon> = {
  home: HouseIcon,
  grades: FileCheck2Icon,
  report: SendIcon,
  graduation: GraduationCapIcon,
  diploma: AwardIcon,
  card: IdCardIcon,
  queue: InboxIcon,
  status: LandmarkIcon,
  proof: ScrollTextIcon,
  payment: ReceiptTextIcon,
  kip: HandCoinsIcon,
  document: FolderLockIcon,
  objection: MessageSquareWarningIcon,
  identity: FingerprintIcon,
  governance: ScaleIcon,
  assistant: BotIcon,
  ask: MessageCircleQuestionIcon,
  security: RadarIcon,
  staff: UsersIcon,
  programs: Building2Icon,
  api: KeyRoundIcon,
  access: EyeIcon,
}

export type NavLink = { title: string; href: string; icon: NavIcon | 'verify'; external?: boolean }

export function NavMain({ label, items }: { label: string; items: NavLink[] }) {
  const path = usePathname()
  return (
    <SidebarGroup>
      <SidebarGroupLabel>{label}</SidebarGroupLabel>
      <SidebarMenu>
        {items.map(item => {
          const Icon = item.icon === 'verify' ? BadgeCheckIcon : ICONS[item.icon]
          const active = !item.external && (path === item.href || (item.href !== '/beranda' && path.startsWith(`${item.href}/`)))
          return (
            <SidebarMenuItem key={item.href}>
              <SidebarMenuButton asChild tooltip={item.title} isActive={active} className="text-sidebar-foreground/85">
                {item.external ? (
                  <a href={item.href} target="_blank" rel="noreferrer">
                    <Icon />
                    <span>{item.title}</span>
                  </a>
                ) : (
                  <Link href={item.href} aria-current={active ? 'page' : undefined}>
                    <Icon />
                    <span>{item.title}</span>
                  </Link>
                )}
              </SidebarMenuButton>
            </SidebarMenuItem>
          )
        })}
      </SidebarMenu>
    </SidebarGroup>
  )
}
