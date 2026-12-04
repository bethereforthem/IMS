'use client'

import { SuspectRegister } from '@/components/suspects/SuspectRegister'

// The register is the same screen in every institution — what differs is which
// records the caller's clearance and role permit, which the server decides.
export default function NISSSuspectsPage() {
  return <SuspectRegister base="/niss" />
}
