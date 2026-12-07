import {
  LayoutDashboard, Users, Crosshair, Network, Bell, Briefcase, FileText,
  ScanLine, Building2, Gavel, Route, UserX, ClipboardList, Map, Search,
  ShieldCheck, Users2, Globe, Flag,
  Radio,
} from 'lucide-react'
import { hasPermission } from '@/lib/rbac'
import type { NavItem } from '@/components/shared/DashboardShell'
import type { TranslationKey } from '@/lib/i18n'

// ---------------------------------------------------------------------------
// One nav, built the same way for every institution.
//
// The sidebar used to be six hand-written arrays that had drifted apart: the
// same page was "Intel Events" in one service and "Intelligence Feed" in
// another, the graph was "Intelligence Graph" here and nothing at all there,
// and several entries pointed at screens with no data behind them.
//
// This builds the nav from one ordered spine instead. Every user of every
// institution sees the same five things in the same order and by the same name:
//
//   Dashboard → Suspects → Field Incidents → Crime Mapping → Alerts
//
// after which each institution appends only the registers it actually operates.
// An officer moving between services should not have to re-learn the furniture.
//
// Every entry is gated on a permission the caller really holds, so a link is
// never shown that would 403 on arrival. `base` is the institution's route
// prefix — the pages are per-institution, the vocabulary is not.
// ---------------------------------------------------------------------------

export interface NavContext {
  role: string
  /** Route prefix for this institution's own pages, e.g. `/rib`. */
  base: string
}

/** A nav entry plus the permission required to see it. `null` = always shown. */
interface Spec {
  /** Translation key — see NavItem.labelKey for why this is not a string. */
  labelKey: TranslationKey
  path: string
  icon: NavItem['icon']
  permission?: string | null
  /** Shown only for these roles, when a permission is too coarse a gate. */
  roles?: string[]
  /** Absolute paths (the shared workspace) rather than institution-relative. */
  absolute?: boolean
}

/**
 * The five entries every dashboard carries, in this order.
 *
 * Alerts sits last of the five deliberately: it is where an operator goes when
 * something is wrong, not where they start, and putting it above the registers
 * made every dashboard read as an incident queue.
 */
const SPINE: Spec[] = [
  { labelKey: 'nav.dashboard',       path: '',             icon: LayoutDashboard },
  { labelKey: 'nav.suspects',        path: '/suspects',    icon: Users,    permission: 'suspects:read' },
  { labelKey: 'nav.fieldIncidents', path: '/incidents',   icon: Crosshair, permission: 'field_reports:read' },
  { labelKey: 'nav.crimeMapping',   path: '/intel',       icon: Network,  permission: 'intelligence:search', absolute: true },
  // Operations planning map — shared across institutions like Crime Mapping, so absolute.
  { labelKey: 'nav.operations',     path: '/operations',  icon: Flag,     permission: 'ops:read', absolute: true },
  // Live GPS trackers on officers and patrol vehicles — cross-institution, so absolute.
  { labelKey: 'nav.tracking',       path: '/tracking',    icon: Radio,    permission: 'tracking:read', absolute: true },
  { labelKey: 'nav.alerts',          path: '/alerts',      icon: Bell,     permission: 'alerts:read' },
]

/**
 * What each institution adds after the spine — the registers it actually runs.
 *
 * Nothing here is decorative. An entry earns its place by being a screen an
 * officer of that service opens to do their job, backed by a table this system
 * writes to.
 */
const PER_INSTITUTION: Record<string, Spec[]> = {
  // No audit-log entry here. The audit trail is oversight data — it exists so
  // that someone other than the actor can review what was done — and it is
  // reached through /admin/audit, which is SYSTEM_ADMIN's. Putting it on the
  // NISS sidebar made it look like one more register an officer keeps.
  '/niss': [
    { labelKey: 'nav.cases',      path: '/cases',      icon: Briefcase, permission: 'cases:read' },
    { labelKey: 'nav.desertions', path: '/desertions', icon: UserX,     permission: 'desertion:read' },
  ],
  '/rnp': [
    { labelKey: 'nav.cases',           path: '/cases',      icon: Briefcase, permission: 'cases:read' },
    { labelKey: 'nav.wantedPersons',  path: '/wanted',     icon: Search,    permission: 'suspects:read' },
    { labelKey: 'nav.warrants',        path: '/warrants',   icon: FileText,  permission: 'suspects:read' },
    { labelKey: 'nav.patrolMap',      path: '/map',        icon: Map,       permission: 'location:read:limited' },
    { labelKey: 'nav.transit',         path: '/transit',    icon: Route,     permission: 'transit:read' },
    { labelKey: 'nav.desertions',      path: '/desertions', icon: UserX,     permission: 'desertion:read' },
  ],
  '/rib': [
    { labelKey: 'nav.cases',        path: '/cases',        icon: Briefcase, permission: 'cases:read' },
    { labelKey: 'nav.convocations', path: '/convocations', icon: Gavel,     permission: 'convocation:read' },
    { labelKey: 'nav.desertions',   path: '/desertions',   icon: UserX,     permission: 'desertion:read' },
    { labelKey: 'nav.analysts',     path: '/team',         icon: Users2,    roles: ['RIB_INVESTIGATOR'] },
  ],
  '/rdf': [
    { labelKey: 'nav.idVerification', path: '/verify',     icon: ScanLine, permission: 'border:verify' },
    { labelKey: 'nav.borderMap',      path: '/map',        icon: Map,      permission: 'location:read:border' },
    { labelKey: 'nav.desertions',      path: '/desertions', icon: UserX,    permission: 'desertion:read' },
  ],
  '/rcs': [
    { labelKey: 'nav.inmates',         path: '/inmates',     icon: Building2, permission: 'corrections:read' },
    { labelKey: 'nav.custodyRecords', path: '/corrections', icon: FileText,  permission: 'corrections:read' },
    { labelKey: 'nav.custodyEvents',  path: '/events',      icon: ClipboardList, permission: 'corrections:read' },
    { labelKey: 'nav.desertions',      path: '/desertions',  icon: UserX,     permission: 'desertion:read' },
  ],
  // The INTERPOL liaison desk. `Register Subject` sits directly under Suspects
  // because filing a foreign record IS the job — everything else on this nav
  // exists to check what was already filed.
  '/interpol': [
    { labelKey: 'nav.registerSubject', path: '/register', icon: Globe, permission: 'suspects:write' },
    { labelKey: 'nav.cases',            path: '/cases',    icon: Briefcase, permission: 'cases:read' },
  ],
  // The village leader has no registry, no cases and no graph — the spine's
  // permission gates strip those automatically, leaving the three screens the
  // role actually uses.
  '/patrol': [
    { labelKey: 'nav.personCheck',  path: '/check',    icon: ScanLine,      permission: 'nid:scan:result_only' },
    { labelKey: 'nav.fileReport', path: '/report',   icon: ClipboardList, permission: 'intel:report' },
    { labelKey: 'nav.myReports',    path: '/reports',  icon: FileText,      permission: 'intel:report' },
    { labelKey: 'nav.myVillage',    path: '/village',  icon: Users,         permission: 'intel:report' },
    { labelKey: 'nav.activityLog',  path: '/activity', icon: ClipboardList, permission: 'intel:report' },
  ],
}

/**
 * Delegated account administration — the leader ranks of the five services.
 *
 * Appended last, after every register: enrolling a colleague is an occasional
 * administrative act, not part of the operational round.
 *
 * `/accounts`, not `/team` — RIB already uses `/rib/team` for its analyst roster,
 * and two different screens behind one path is how a nav starts lying.
 *
 * **The one entry that can be shown and still not be usable.** Every other spec
 * here is gated on a permission alone, which is enough because a permission is
 * static. This one also depends on the system administrator having switched
 * delegation on for the institution, which is a database row and cannot be read
 * from a synchronous nav builder. Rather than 403 on arrival, the page renders an
 * explanatory "not delegated" state — so the link is honest about why it is there
 * and what is missing.
 */
const TEAM_ACCOUNTS: Spec = {
  labelKey: 'nav.teamAccounts', path: '/accounts', icon: Users2,
  permission: 'admin:users:own_institution',
}

/**
 * Amendments queue — only for the command ranks that actually review them.
 *
 * Appended near the top rather than at the bottom because it is a work queue
 * with people waiting on it, not a reference screen.
 */
const AMENDMENTS: Spec = {
  labelKey: 'nav.approvals', path: '/suspects/approvals', icon: ShieldCheck,
  permission: 'suspects:amend:approve',
}

function allowed(spec: Spec, role: string): boolean {
  if (spec.roles && !spec.roles.includes(role)) return false
  if (!spec.permission) return true
  return hasPermission(role, spec.permission)
}

function toItem(spec: Spec, base: string): NavItem {
  return {
    labelKey: spec.labelKey,
    href: spec.absolute ? spec.path : `${base}${spec.path}`,
    icon: spec.icon,
  }
}

/**
 * Build the sidebar for one signed-in user.
 *
 * @param base the institution's route prefix, e.g. `/rib` — no trailing slash
 */
export function buildNav({ role, base }: NavContext): NavItem[] {
  const specs: Spec[] = [...SPINE]

  // Straight after Suspects, because it is about suspect records.
  if (allowed(AMENDMENTS, role)) {
    specs.splice(2, 0, AMENDMENTS)
  }

  specs.push(...(PER_INSTITUTION[base] ?? []))
  specs.push(TEAM_ACCOUNTS)

  const out: NavItem[] = []
  const seen = new Set<string>()
  for (const spec of specs) {
    if (!allowed(spec, role)) continue
    const item = toItem(spec, base)
    if (seen.has(item.href)) continue
    seen.add(item.href)
    out.push(item)
  }
  return out
}
