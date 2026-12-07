'use client'
import { useParams } from 'next/navigation'
import { VerifyView } from '@/components/verify/VerifyView'

/** What the QR code on an exported PDF opens: /verify/<code>. Public. */
export default function VerifyCodePage() {
  const { code } = useParams<{ code: string }>()
  return <VerifyView code={decodeURIComponent(code ?? '')} />
}
