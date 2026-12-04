'use client'

import { AmendmentQueue } from '@/components/suspects/AmendmentQueue'

// Only roles holding `suspects:amend:approve` reach this — the nav hides it
// otherwise and the endpoint refuses it regardless.
export default function NISSApprovalsPage() {
  return <AmendmentQueue />
}
