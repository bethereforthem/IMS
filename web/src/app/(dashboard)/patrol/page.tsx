'use client'

import { AccountDashboard } from '@/components/dashboards/AccountDashboard'

// Every institution lands on the same dashboard. What differs between them is
// the data the caller can see — which the server decides from their account,
// role and clearance — not the layout. See components/dashboards/AccountDashboard.
export default function PatrolDashboardPage() {
  return <AccountDashboard base="/patrol" />
}
