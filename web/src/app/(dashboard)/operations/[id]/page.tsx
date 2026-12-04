'use client'
import { useParams } from 'next/navigation'
import { OpsWorkspace } from '@/components/ops/OpsWorkspace'

export default function OperationPage() {
  const params = useParams<{ id: string }>()
  return <OpsWorkspace key={params.id} operationId={params.id} />
}
