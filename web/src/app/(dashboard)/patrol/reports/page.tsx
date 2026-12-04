'use client'
/**
 * The village leader's register surface (P07, mandate 2f).
 *
 * The same component the other five institutions get, over the reports this
 * leader filed. Scope is the server's: `GET /community-reports` narrows an
 * `intel:report`-only caller to their own rows in SQL, so this page passes no
 * filter of its own and cannot widen one.
 */
import { CommunityThreatRegister } from '@/components/shared/CommunityThreatRegister'

export default function PatrolReportsPage() {
  return (
    <CommunityThreatRegister
      title="My Community Reports"
      subtitle="Everything you have reported, and what became of it"
    />
  )
}
