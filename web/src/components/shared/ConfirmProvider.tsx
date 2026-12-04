'use client'

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'
import { AlertTriangle, Download, ShieldCheck, Trash2, X } from 'lucide-react'
import { Button } from './Button'
import { useTranslation } from './I18nProvider'
import clsx from 'clsx'

// ---------------------------------------------------------------------------
// "Are you sure?", once, for the whole system.
//
// Every action that writes a record, sends something outward, or removes
// anything now passes through here first. The point is not ceremony — it is
// that an operator in this system is filing evidence about a real person, and a
// misclick that registers a suspect or issues a warrant is not a mistake they
// can quietly undo.
//
// Promise-based, so a call site reads in the order it happens:
//
//     const confirm = useConfirm()
//     if (!await confirm({ title: 'Register this suspect?', … })) return
//     await save()
//
// The alternative — an `open` flag plus an `onConfirm` callback per action —
// splits one decision across three pieces of state, and is how half the buttons
// end up wired to the wrong handler.
//
// `window.confirm()` was the other option and is not usable here: it is
// unstyled, untranslatable, blocks the whole tab, and several browsers let a
// user tick "prevent this page from creating more dialogs", which silently
// turns every confirmation in the application into an automatic yes.
// ---------------------------------------------------------------------------

/** Which flavour of action is being confirmed — sets the icon and button colour. */
export type ConfirmTone = 'default' | 'danger' | 'download'

export interface ConfirmOptions {
  title: string
  /** One or two sentences on what will happen. Plain language, no jargon. */
  message?: string
  /** Extra lines shown as a bulleted recap — the values about to be committed. */
  details?: string[]
  /** Defaults to the translated "Confirm". */
  confirmLabel?: string
  cancelLabel?: string
  tone?: ConfirmTone
}

type Resolver = (ok: boolean) => void

const ConfirmContext = createContext<((o: ConfirmOptions) => Promise<boolean>) | null>(null)

/**
 * Ask for confirmation. Resolves `true` if the operator confirmed.
 *
 * Safe to call outside the provider — it resolves `true` rather than throwing,
 * so a component rendered in isolation (a test, a storybook) still works. The
 * provider is mounted at the root, so in the real application it is always
 * present.
 */
export function useConfirm(): (o: ConfirmOptions) => Promise<boolean> {
  const ctx = useContext(ConfirmContext)
  return ctx ?? (async () => true)
}

const TONE: Record<ConfirmTone, {
  icon: typeof AlertTriangle
  iconClass: string
  ring: string
  variant: 'primary' | 'danger'
}> = {
  default:  { icon: ShieldCheck,   iconClass: 'text-accent-400', ring: 'border-line-strong',   variant: 'primary' },
  danger:   { icon: Trash2,        iconClass: 'text-red-400',    ring: 'border-red-900',       variant: 'danger'  },
  download: { icon: Download,      iconClass: 'text-blue-400',   ring: 'border-line-strong',   variant: 'primary' },
}

export function ConfirmProvider({ children }: { children: React.ReactNode }) {
  const { t } = useTranslation()
  const [options, setOptions] = useState<ConfirmOptions | null>(null)
  const resolver = useRef<Resolver | null>(null)
  const confirmButton = useRef<HTMLButtonElement>(null)

  const confirm = useCallback((o: ConfirmOptions) => {
    // A second request while one is open answers the first as "cancelled"
    // rather than orphaning its promise — an awaited call that never settles
    // would leave the calling handler wedged forever.
    resolver.current?.(false)
    setOptions(o)
    return new Promise<boolean>(resolve => { resolver.current = resolve })
  }, [])

  const settle = useCallback((ok: boolean) => {
    resolver.current?.(ok)
    resolver.current = null
    setOptions(null)
  }, [])

  // Escape cancels; Enter confirms. Bound while open only.
  useEffect(() => {
    if (!options) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { e.preventDefault(); settle(false) }
      if (e.key === 'Enter')  { e.preventDefault(); settle(true) }
    }
    document.addEventListener('keydown', onKey)
    // Focus the confirm button so the dialog is operable from the keyboard the
    // moment it appears, and so a screen reader announces what it is for.
    const id = window.setTimeout(() => confirmButton.current?.focus(), 30)
    return () => { document.removeEventListener('keydown', onKey); window.clearTimeout(id) }
  }, [options, settle])

  const value = useMemo(() => confirm, [confirm])
  const tone = TONE[options?.tone ?? 'default']
  const Icon = tone.icon

  return (
    <ConfirmContext.Provider value={value}>
      {children}

      {options && (
        <div
          className="fixed inset-0 z-[100] flex items-center justify-center bg-black/60 p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="confirm-title"
          // Clicking the backdrop cancels. It never confirms — a stray click
          // outside a dialog must not be able to commit anything.
          onMouseDown={e => { if (e.target === e.currentTarget) settle(false) }}
        >
          <div className={clsx(
            'w-full max-w-md rounded-xl border bg-surface p-5 shadow-popover',
            tone.ring,
          )}>
            <div className="flex items-start gap-3">
              <Icon className={clsx('mt-0.5 h-5 w-5 shrink-0', tone.iconClass)} />
              <div className="min-w-0 flex-1">
                <h2 id="confirm-title" className="text-base font-bold text-fg">
                  {options.title}
                </h2>
                {options.message && (
                  <p className="mt-1.5 text-sm leading-relaxed text-fg-muted">{options.message}</p>
                )}
              </div>
              <button
                onClick={() => settle(false)}
                aria-label={t('action.cancel')}
                className="shrink-0 rounded-lg p-1 text-fg-faint transition-colors hover:bg-surface-raised hover:text-fg-body"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {options.details && options.details.length > 0 && (
              <ul className="mt-3 space-y-1 rounded-lg border border-line bg-surface-raised px-3 py-2.5">
                {options.details.map((d, i) => (
                  <li key={i} className="flex gap-2 text-xs text-fg-body">
                    <span className="text-fg-faint">·</span>
                    <span className="min-w-0 break-words">{d}</span>
                  </li>
                ))}
              </ul>
            )}

            <div className="mt-5 flex justify-end gap-2">
              <Button variant="subtle" onClick={() => settle(false)}>
                {options.cancelLabel ?? t('action.cancel')}
              </Button>
              <Button
                ref={confirmButton}
                variant={tone.variant}
                onClick={() => settle(true)}
              >
                {options.confirmLabel ?? t('action.confirm')}
              </Button>
            </div>
          </div>
        </div>
      )}
    </ConfirmContext.Provider>
  )
}
