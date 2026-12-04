import { api } from '@/lib/api'
import type {
  CreateOperationInput, ObjectInput, OpAction, Operation, OpsMeta, Phase, Plan, SaveResult,
  VersionInfo, VersionSnapshot, ChecklistEntry, Classification, OpsInstitution,
} from './types'

/** Client for /api/v1/operations (OperationController.java). */
export const opsApi = {
  meta: () => api.get<OpsMeta>('/operations/meta'),

  list: (status?: string) =>
    api.get<{ operations: Operation[] }>('/operations', { params: status ? { status } : undefined }),

  create: (input: CreateOperationInput) => api.post<Plan>('/operations', input),

  get: (id: string) => api.get<Plan>(`/operations/${id}`),

  update: (id: string, body: Partial<{
    code_name: string
    participating_institutions: OpsInstitution[]
    classification: Classification
    mission: string
    starts_at: string | null
    ends_at: string | null
    checklist: ChecklistEntry[]
    reason: string
  }>) => api.patch<Plan>(`/operations/${id}`, body),

  phases: (id: string, phases: Pick<Phase, 'id' | 'name' | 'starts_at' | 'ends_at' | 'description'>[], reason?: string) =>
    api.put<Plan>(`/operations/${id}/phases`, { phases, reason }),

  saveObjects: (id: string, body: { upserts?: ObjectInput[]; deletes?: string[]; reason?: string; change?: string }) =>
    api.post<SaveResult>(`/operations/${id}/objects/batch`, body),

  transition: (id: string, action: OpAction, reason?: string) =>
    api.post<Plan>(`/operations/${id}/transition`, { action, reason }),

  versions: (id: string) => api.get<{ versions: VersionInfo[] }>(`/operations/${id}/versions`),

  version: (id: string, version: number) => api.get<VersionSnapshot>(`/operations/${id}/versions/${version}`),

  restore: (id: string, version: number, reason?: string) =>
    api.post<Plan>(`/operations/${id}/versions/${version}/restore`, { reason }),
}
