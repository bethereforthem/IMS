'use client'

import { AccountDashboard } from '@/components/dashboards/AccountDashboard'

// The liaison desk lands on the same account dashboard as every other officer.
export default function InterpolDashboardPage() {
  return <AccountDashboard base="/interpol" />
}
