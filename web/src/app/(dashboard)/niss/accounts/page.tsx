'use client'
/**
 * NISS team accounts.
 *
 * All five services render the same <TeamAccounts>; only the institution differs.
 * The `institution` prop is used for wording, never for access — the server scopes
 * the listing to the caller's own service and re-checks the clearance ceiling on
 * every write, so this page cannot widen anything by passing a different value.
 */
import { TeamAccounts } from '@/components/shared/TeamAccounts'

export default function NISSTeamAccountsPage() {
  return <TeamAccounts institution="NISS" />
}
