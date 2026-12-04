import { redirect } from 'next/navigation'

/**
 * The API reference used to live here, inside the (dashboard) group, which made
 * it unreachable without signing in first. It now lives at /api/docs as a
 * standalone public page; this redirect keeps the old URL and the sidebar link
 * working rather than leaving two copies to drift apart.
 */
export default function LegacyApiDocsRedirect() {
  redirect('/api/docs')
}
