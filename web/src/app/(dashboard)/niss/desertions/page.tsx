'use client'
/**
 * NISS desertion register (mandate 2a-2e).
 *
 * All five institutions render the same <DesertionRegister>; only the
 * institution differs. The read scope is decided server-side — NISS and RNP see
 * every institution's records here, everyone else sees their own — so this page
 * cannot widen access by passing a different value.
 */
import { useAuth } from '@/hooks/useAuth'
import { DesertionRegister } from '@/components/shared/DesertionRegister'
import { canRecordDesertionFor } from '@/lib/rbac'

export default function NISSDesertionsPage() {
  const { user } = useAuth()
  return (
    <DesertionRegister
      institution="NISS"
      canWrite={canRecordDesertionFor(user, 'NISS')}
    />
  )
}
