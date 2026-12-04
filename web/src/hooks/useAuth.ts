'use client'
import { createContext, useContext, useState, useEffect, useCallback } from 'react'
import { dashboardRouteForRole } from '@/lib/rbac'
import { authApi } from '@/lib/api'
import {
  setSessionCookies, clearSessionCookies, getAccessToken,
} from '@/lib/session'
import type { AuthUser, Institution, UserRole } from '@/types'

// ─── Types ────────────────────────────────────────────────────────────────────

interface AuthState {
  user: AuthUser | null
  loading: boolean
  /** Called by login page after verifyOtp succeeds — sets cookies and user state */
  login: (access_token: string, refresh_token: string, userPayload: AuthUser) => void
  logout: () => Promise<void>
}

// ─── JWT decode helper ────────────────────────────────────────────────────────

function parseJwt(token: string): AuthUser | null {
  try {
    const payload = token.split('.')[1]
    const decoded = JSON.parse(atob(payload.replace(/-/g, '+').replace(/_/g, '/')))
    return decoded as AuthUser
  } catch {
    return null
  }
}

// ─── Context ──────────────────────────────────────────────────────────────────

export const AuthContext = createContext<AuthState>({
  user: null,
  loading: true,
  login: () => {},
  logout: async () => {},
})

export function useAuth() {
  return useContext(AuthContext)
}

// ─── State provider hook ──────────────────────────────────────────────────────

export function useAuthState(): AuthState {
  const [user, setUser] = useState<AuthUser | null>(null)
  const [loading, setLoading] = useState(true)

  // Hydrate from cookie on mount
  useEffect(() => {
    const token = getAccessToken()
    if (token) {
      const parsed = parseJwt(token)
      if (parsed && parsed.exp * 1000 > Date.now()) {
        setUser(parsed)
      } else {
        // Both go: an access token this stale leaves a refresh token that the
        // interceptor would present and, on rejection, bounce the operator to
        // /login from wherever they were.
        clearSessionCookies()
      }
    }
    setLoading(false)
  }, [])

  /**
   * Sets JWT cookies and updates user state.
   * The two-step credential+OTP flow is handled entirely by the login page;
   * this function is only called once OTP verification succeeds.
   */
  const login = useCallback(
    (access_token: string, refresh_token: string, userPayload: AuthUser) => {
      setSessionCookies(access_token, refresh_token)
      setUser(userPayload)
    },
    []
  )

  const logout = useCallback(async () => {
    try { await authApi.logout() } catch { /* ignore */ }
    clearSessionCookies()
    setUser(null)
    window.location.href = '/login'
  }, [])

  return { user, loading, login, logout }
}

// ─── Utility helpers ──────────────────────────────────────────────────────────

/**
 * Where a role lands after signing in.
 *
 * <p>Delegates to {@link dashboardRouteForRole} rather than repeating the mapping.
 * This used to be a second copy of it, and the two silently stopped agreeing the
 * moment a role was added: the login page pushed the new role's users to the
 * fallback — back to `/login` — so they authenticated successfully and then
 * bounced straight to the sign-in screen, which reads as "login does not work".
 * One map, one place to change.
 */
export function dashboardRoute(role: UserRole): string {
  return dashboardRouteForRole(role)
}
