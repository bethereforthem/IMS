'use client'
import { Sun, Moon, Monitor } from 'lucide-react'
import clsx from 'clsx'
import { useTheme } from './ThemeProvider'
import type { ThemeChoice } from '@/lib/theme'
import type { LucideIcon } from 'lucide-react'

const OPTIONS: { value: ThemeChoice; label: string; icon: LucideIcon }[] = [
  { value: 'light',  label: 'Light',  icon: Sun },
  { value: 'dark',   label: 'Dark',   icon: Moon },
  { value: 'system', label: 'System', icon: Monitor },
]

/**
 * The single control for the whole application's appearance.
 *
 * `segmented` is the default and states all three options outright, which
 * matters because "System" is otherwise invisible — a user on a light OS who
 * cycles past it cannot tell it from having picked Light. `compact` is the
 * one-button form for space-constrained bars.
 */
export function ThemeToggle({
  variant = 'segmented',
  className,
}: {
  variant?: 'segmented' | 'compact'
  className?: string
}) {
  const { choice, theme, setTheme, cycleTheme, ready } = useTheme()

  if (variant === 'compact') {
    const active = OPTIONS.find(o => o.value === choice) ?? OPTIONS[1]
    const Icon = active.icon
    return (
      <button
        type="button"
        onClick={cycleTheme}
        aria-label={`Theme: ${active.label}. Switch appearance.`}
        title={`Appearance — ${active.label}${choice === 'system' ? ` (${theme})` : ''}`}
        className={clsx(
          'flex h-8 w-8 items-center justify-center rounded-lg border border-slate-800',
          'bg-slate-800/50 text-slate-400 transition-colors',
          'hover:bg-slate-700 hover:text-white',
          'focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500',
          className
        )}
      >
        {/* Rendered even before hydration settles, so the bar does not reflow;
            the icon is corrected in the same frame the theme is. */}
        <Icon className={clsx('h-4 w-4', !ready && 'opacity-60')} />
      </button>
    )
  }

  return (
    <div
      role="radiogroup"
      aria-label="Appearance"
      className={clsx(
        'inline-flex items-center gap-0.5 rounded-lg border border-slate-800 bg-slate-800/50 p-0.5',
        className
      )}
    >
      {OPTIONS.map(({ value, label, icon: Icon }) => {
        const selected = choice === value
        return (
          <button
            key={value}
            type="button"
            role="radio"
            aria-checked={selected}
            aria-label={label}
            title={value === 'system' ? `Match device (${theme})` : label}
            onClick={() => setTheme(value)}
            className={clsx(
              'flex h-7 items-center gap-1.5 rounded-md px-2 text-xs font-medium transition-colors',
              'focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500',
              selected
                ? 'bg-slate-700 text-white shadow-card'
                : 'text-slate-500 hover:text-slate-300'
            )}
          >
            <Icon className="h-3.5 w-3.5 shrink-0" />
            <span className="hidden md:inline">{label}</span>
          </button>
        )
      })}
    </div>
  )
}
