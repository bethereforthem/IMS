'use client'
import { Toaster } from 'react-hot-toast'
import { useTheme } from './ThemeProvider'

/**
 * react-hot-toast styles each toast with an inline `style` object, which no
 * stylesheet can re-theme after the fact. Reading the resolved theme here and
 * passing colours down is the only way toasts follow the rest of the UI.
 *
 * The values are literals rather than `var(--c-…)` because the toaster is
 * portalled to <body>, where an accent guard could otherwise leak into it.
 */
const PALETTE = {
  dark: {
    background: '#1e293b',
    color: '#e2e8f0',
    border: '1px solid #334155',
    shadow: '0 10px 30px -8px rgba(0,0,0,0.7)',
  },
  light: {
    background: '#ffffff',
    color: '#0f172a',
    border: '1px solid #cbd5e1',
    shadow: '0 10px 30px -8px rgba(15,23,42,0.18)',
  },
} as const

export function ThemedToaster() {
  const { theme } = useTheme()
  const p = PALETTE[theme]

  return (
    <Toaster
      position="top-right"
      toastOptions={{
        style: {
          background: p.background,
          color: p.color,
          border: p.border,
          boxShadow: p.shadow,
        },
        success: { iconTheme: { primary: '#16A34A', secondary: p.background } },
        error: {
          iconTheme: { primary: '#DC2626', secondary: '#FEE2E2' },
          style: {
            background: p.background,
            color: p.color,
            border: theme === 'dark' ? '1px solid #7f1d1d' : '1px solid #fecaca',
            boxShadow: p.shadow,
          },
        },
        loading: { iconTheme: { primary: '#3b82f6', secondary: p.background } },
      }}
    />
  )
}
