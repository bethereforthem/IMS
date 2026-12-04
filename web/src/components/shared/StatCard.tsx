import clsx from 'clsx'
import type { LucideIcon } from 'lucide-react'
import { InfoDot, Tooltip } from './Tooltip'

interface Props {
  label: string
  value: string | number
  icon: LucideIcon
  variant?: 'default' | 'danger' | 'warn' | 'ok'
  sub?: string
  /**
   * What this number means, in plain language.
   *
   * Not the label again, and not the formula. Say what was counted and why the
   * reader should care: "People currently held in a facility. Anyone released or
   * transferred has already dropped out of this figure." A label like "Pre-Trial"
   * is complete only to someone who already knows the domain, and most people
   * reading this screen do not.
   *
   * Optional so the prop can be added screen by screen — a card without one
   * behaves exactly as it did before, with no hover affordance offered.
   */
  description?: string
}

// Hover is per-variant rather than one shared rule: a danger card that turned
// grey under the pointer would read as the alert clearing itself. Each variant
// deepens its own colour instead.
const variantMap = {
  default: 'border-slate-700 bg-slate-800/60 hover:border-slate-600 hover:bg-slate-700/50',
  danger:  'border-red-900 bg-red-950/40 hover:border-red-800 hover:bg-red-950/60',
  warn:    'border-amber-900 bg-amber-950/40 hover:border-amber-800 hover:bg-amber-950/60',
  ok:      'border-green-900 bg-green-950/40 hover:border-green-800 hover:bg-green-950/60',
}
const iconMap = {
  default: 'text-slate-400',
  danger:  'text-red-400',
  warn:    'text-amber-400',
  ok:      'text-green-400',
}

// Typography here is deliberately identical to the dashboard Tile — value 2xl,
// label sm, supporting line xs, all from the named scale. These two are the same
// object seen on two screens, and an operator moving between them should not
// have to re-learn which line is the label.
export function StatCard({
  label, value, icon: Icon, variant = 'default', sub, description,
}: Props) {
  const card = (
    <div className={clsx(
      'relative flex items-start gap-4 rounded-xl border p-5 shadow-card transition-colors',
      variantMap[variant],
    )}>
      <div className={clsx('mt-0.5 shrink-0', iconMap[variant])}>
        <Icon className="h-5 w-5" />
      </div>
      {/* pr-5 keeps the longest label clear of the info dot in the corner. */}
      <div className={clsx('min-w-0', description && 'pr-5')}>
        <p className="text-2xl font-bold tabular-nums text-fg">{value}</p>
        <p className="mt-1 text-sm font-medium text-fg-muted">{label}</p>
        {sub && <p className="mt-1 text-xs text-fg-subtle">{sub}</p>}
      </div>
      {description && (
        // The dot is the visible sign that an explanation exists — hover alone
        // is undiscoverable, and on a touch screen it does not happen at all.
        // It sits at rest rather than appearing on hover for the same reason.
        <InfoDot
          content={description}
          label={`What "${label}" means`}
          className="absolute right-2 top-2"
        />
      )}
    </div>
  )

  // The whole card is the hover target, so resting anywhere on it explains it —
  // the operator does not have to find the dot first.
  return description ? <Tooltip content={description}>{card}</Tooltip> : card
}
