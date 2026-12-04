'use client'
import { useEffect } from 'react'
import { useRouter } from 'next/navigation'
import { useAuth } from '@/hooks/useAuth'

/**
 * Keeps an operator out of the system until they have chosen their own password.
 *
 * An account opened or reset by an administrator holds a password that person also
 * knows, and which the server spends on its first successful sign-in. The session
 * reading this is that one login. If it ends without a password being set, the
 * holder cannot get back in without another administrator reset — so the change is
 * not offered, it is required.
 *
 * <p>The flag is a JWT claim rather than a lookup, which is what makes this a gate
 * and not a suggestion: it survives a reload, and it survives a token refresh. There
 * is deliberately no cache and no "checked once" ref — unlike the policy gate this
 * costs no round trip, and re-evaluating on every render is what closes the hole of
 * navigating away from /set-password with the browser's back button.
 *
 * <p>Note the ordering against {@link usePolicyGate}: this runs first. Someone who
 * has not yet secured their account should not be reading policy documents on a
 * credential that is already spent.
 */
export function useCredentialGate() {
  const { user, loading } = useAuth()
  const router = useRouter()

  useEffect(() => {
    if (loading || !user) return
    // Undefined, not just false, counts as "no requirement": a token minted before
    // this claim existed does not carry it, and reading that as a requirement would
    // trap every operator holding one behind a screen asking for a password they
    // already chose.
    if (user.must_change_password === true) {
      router.replace('/set-password')
    }
  }, [loading, user, router])
}
