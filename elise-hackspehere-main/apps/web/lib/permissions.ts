// Who sees which page and may press which button. The services decide again with the signed token; this only keeps
// the portal from offering what would be refused. Pure.
import type { PlainKey } from './i18n/messages/index.ts'
export const ROLES = ['admin', 'dosen', 'mahasiswa', 'pemerintah'] as const
export type Role = (typeof ROLES)[number]
export type Persona = 'kampus' | 'pemerintah' | 'mahasiswa'
export const AGENCIES = ['KEMDIKTI', 'PDDIKTI', 'LLDIKTI', 'PUSLAPDIK', 'PEMPROV'] as const
export type Agency = (typeof AGENCIES)[number]

export type PortalUser = {
  id: number
  login: string
  name: string
  role: Role
  program: string | null
  nim: string | null
  agency: Agency | null
  wallet: string | null
  /** the governance superadmin (a Kemdikti account): acts on the GovernanceCouncil and does PDDikti's processing */
  superadmin: boolean
}

export const personaOf = (role: Role): Persona => (role === 'admin' || role === 'dosen' ? 'kampus' : role)

export const AGENCY_LABEL: Record<Agency, string> = {
  KEMDIKTI: 'Kemdikti',
  PDDIKTI: 'PDDikti',
  LLDIKTI: 'LLDIKTI',
  PUSLAPDIK: 'Puslapdik',
  PEMPROV: 'Pemprov',
}

/** Only a government account can be the superadmin; the flag on any other account is ignored. */
export const isSuperadmin = (user: PortalUser) => user.role === 'pemerintah' && user.superadmin === true

export type Action =
  | 'campus.read'
  | 'campus.report'
  | 'campus.reveal'
  | 'campus.graduate'
  | 'diploma.issue'
  | 'diploma.revoke'
  | 'card.issue'
  | 'card.revoke'
  | 'documents.manage'
  | 'queue.read'
  | 'queue.process'
  | 'status.read'
  | 'student.self'
  | 'payments.read'
  | 'payments.book'
  | 'fees.publish'
  | 'refund.request'
  | 'audit.read'
  | 'funds.read'
  | 'objection.read'
  | 'objection.respond'
  | 'identity.stats'
  | 'governance.read'
  | 'governance.act'
  | 'staff.manage'
  | 'grades.import'
  | 'photo.review'
  | 'programs.onboard'
  | 'verifyapi.read'
  | 'verifyapi.manage'

export function can(user: PortalUser, action: Action): boolean {
  const campusStaff = (user.role === 'admin' || user.role === 'dosen') && !!user.program
  const campusAdmin = user.role === 'admin' && !!user.program
  switch (action) {
    case 'campus.read':
      return campusStaff
    case 'campus.report':
    case 'campus.reveal':
    case 'campus.graduate':
    case 'diploma.issue':
    case 'diploma.revoke':
    case 'card.issue':
    case 'card.revoke':
    case 'documents.manage':
      return campusAdmin
    case 'queue.read':
    case 'status.read':
      return user.role === 'pemerintah'
    case 'queue.process':
      return user.role === 'pemerintah' && (user.agency === 'PDDIKTI' || isSuperadmin(user))
    case 'student.self':
      return user.role === 'mahasiswa' && !!user.program && !!user.nim
    case 'payments.read':
      return campusStaff
    case 'payments.book':
    case 'fees.publish':
    case 'refund.request':
      return campusAdmin
    case 'audit.read':
    case 'funds.read':
    case 'identity.stats':
      return user.role === 'pemerintah'
    case 'objection.read':
      return campusStaff
    case 'objection.respond':
      return campusAdmin
    case 'governance.read':
      return user.role === 'pemerintah'
    case 'governance.act':
      return isSuperadmin(user)
    // a campus admin manages the staff accounts of its own program, imports grades into its SIAKAD, reviews pas foto
    case 'staff.manage':
    case 'grades.import':
    case 'photo.review':
      return campusAdmin
    case 'verifyapi.read':
      return user.role === 'pemerintah'
    // onboarding a new program (council proposal + its first admin account) is the superadmin's
    case 'programs.onboard':
    case 'verifyapi.manage':
      return isSuperadmin(user)
  }
}

/** A funder's batches and payouts are run by its own agency's officers (Puslapdik for KIP Kuliah, Pemprov for its
 * provincial scholarship); others only read. */
export const canManageFund = (user: PortalUser, fund: { agency: string | null }) =>
  user.role === 'pemerintah' && !!fund.agency && user.agency === fund.agency

export type NavIcon =
  | 'home'
  | 'grades'
  | 'report'
  | 'graduation'
  | 'diploma'
  | 'card'
  | 'queue'
  | 'status'
  | 'proof'
  | 'payment'
  | 'kip'
  | 'document'
  | 'objection'
  | 'identity'
  | 'governance'
  | 'assistant'
  | 'ask'
  | 'security'
  | 'staff'
  | 'programs'
  | 'api'
  | 'access'
/** `action`: shown (and the page open) only to accounts that may do it; the page checks again on every request. */
export type NavItem = { href: string; key: PlainKey; icon: NavIcon; action?: Action }
export type NavGroup = { key: PlainKey; items: NavItem[] }

const HOME: NavItem = { href: '/beranda', key: 'shell.nav.home', icon: 'home' }

export const NAV: Record<Persona, NavGroup[]> = {
  kampus: [
    {
      key: 'shell.nav.group.academic',
      items: [
        HOME,
        { href: '/kampus/nilai', key: 'shell.nav.grades', icon: 'grades' },
        { href: '/kampus/pelaporan', key: 'shell.nav.reporting', icon: 'report' },
        { href: '/kampus/yudisium', key: 'shell.nav.graduation', icon: 'graduation' },
        { href: '/kampus/ijazah', key: 'shell.nav.diploma', icon: 'diploma' },
        { href: '/kampus/ktm', key: 'shell.nav.ktm', icon: 'card' },
        { href: '/kampus/dokumen', key: 'shell.nav.documents', icon: 'document' },
        { href: '/kampus/keberatan', key: 'shell.nav.objections', icon: 'objection' },
      ],
    },
    {
      key: 'shell.nav.group.finance',
      items: [
        { href: '/kampus/pembayaran', key: 'shell.nav.payments', icon: 'payment' },
        { href: '/kampus/beasiswa', key: 'shell.nav.scholarshipApplications', icon: 'kip' },
      ],
    },
    { key: 'shell.nav.group.manage', items: [{ href: '/kampus/pengguna', key: 'shell.nav.staff', icon: 'staff', action: 'staff.manage' }] },
  ],
  pemerintah: [
    { key: 'shell.nav.group.menu', items: [HOME] },
    {
      key: 'shell.nav.group.review',
      items: [
        { href: '/pemerintah/antrean', key: 'shell.nav.queue', icon: 'queue' },
        { href: '/pemerintah/status', key: 'shell.nav.status', icon: 'status' },
        { href: '/pemerintah/identitas', key: 'shell.nav.identityStats', icon: 'identity' },
        { href: '/pemerintah/tata-kelola', key: 'shell.nav.governance', icon: 'governance' },
        { href: '/pemerintah/prodi', key: 'shell.nav.programs', icon: 'programs', action: 'programs.onboard' },
        { href: '/pemerintah/tanya', key: 'shell.nav.ask', icon: 'ask' },
      ],
    },
    {
      key: 'shell.nav.group.finance',
      items: [
        { href: '/pemerintah/pembayaran', key: 'shell.nav.audit', icon: 'payment' },
        { href: '/pemerintah/beasiswa', key: 'shell.nav.funds', icon: 'kip' },
      ],
    },
    {
      key: 'shell.nav.group.security',
      items: [
        { href: '/pemerintah/keamanan', key: 'shell.nav.security', icon: 'security' },
        { href: '/pemerintah/api', key: 'shell.nav.verifyApi', icon: 'api' },
      ],
    },
  ],
  mahasiswa: [
    {
      key: 'shell.nav.group.student',
      items: [
        HOME,
        { href: '/mahasiswa/nilai', key: 'shell.nav.studentGrades', icon: 'proof' },
        { href: '/mahasiswa/keberatan', key: 'shell.nav.myObjections', icon: 'objection' },
        { href: '/mahasiswa/ijazah', key: 'shell.nav.myDiploma', icon: 'diploma' },
        { href: '/mahasiswa/ktm', key: 'shell.nav.myKtm', icon: 'card' },
        { href: '/mahasiswa/akses', key: 'shell.nav.access', icon: 'access' },
        { href: '/mahasiswa/identitas', key: 'shell.nav.identity', icon: 'identity' },
        { href: '/mahasiswa/pembayaran', key: 'shell.nav.payments', icon: 'payment' },
        { href: '/mahasiswa/beasiswa', key: 'shell.nav.funds', icon: 'kip' },
        { href: '/mahasiswa/asisten', key: 'shell.nav.assistant', icon: 'assistant' },
      ],
    },
  ],
}

const SECTION: Record<string, Persona> = { kampus: 'kampus', pemerintah: 'pemerintah', mahasiswa: 'mahasiswa' }

/** Shared pages for every signed-in user; persona sections only for that persona. */
export function canView(user: PortalUser, pathname: string): boolean {
  const first = pathname.split('/')[1] ?? ''
  if (first === 'beranda' || first === 'akun' || first === 'pengaturan') return true
  const persona = SECTION[first]
  if (!persona || persona !== personaOf(user.role)) return false
  const gated = NAV[persona].flatMap(g => g.items).find(i => i.action && (pathname === i.href || pathname.startsWith(`${i.href}/`)))
  if (gated?.action && !can(user, gated.action)) return false
  if (persona === 'kampus') return can(user, 'campus.read')
  if (persona === 'mahasiswa') return can(user, 'student.self')
  return true
}

/** Breadcrumb title of every portal page, by path prefix: each menu entry of every persona, plus account and settings.
 * Sub-pages (a kwitansi, a proof of receipt) take the title of the menu entry they live under. */
export const CRUMB_KEYS: Record<string, PlainKey> = {
  ...Object.fromEntries(Object.values(NAV).flatMap(groups => groups.flatMap(g => g.items.map(i => [i.href, i.key] as const)))),
  '/akun': 'shell.nav.account',
  '/pengaturan': 'shell.nav.settings',
}

export const navGroupsFor = (user: PortalUser) =>
  NAV[personaOf(user.role)]
    .map(g => ({ ...g, items: g.items.filter(i => !i.action || can(user, i.action)) }))
    .filter(g => g.items.length > 0)
export const navFor = (user: PortalUser) => navGroupsFor(user).flatMap(g => g.items)
