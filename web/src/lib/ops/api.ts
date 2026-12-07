import { api } from '@/lib/api'
import type {
  CreateOperationInput, ObjectInput, OpAction, Operation, OpsMeta, Phase, Plan, SaveResult,
  VersionInfo, VersionSnapshot, ChecklistEntry, Classification, OpsInstitution,
  Candidate, CollabRole, CreatedLink, MyInvitation, Presence, Sharing,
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

  // ── Sharing and collaboration (CollaborationController.java) ──────────────
  /** The plan again after someone else saved, without another audited view. */
  live: (id: string) => api.get<Plan>(`/operations/${id}/live`),

  presence: (id: string, body: { lat?: number | null; lng?: number | null; selected_id?: string | null }) =>
    api.post<Presence>(`/operations/${id}/presence`, body),

  sharing: (id: string) => api.get<Sharing>(`/operations/${id}/sharing`),

  candidates: (id: string, q: string) =>
    api.get<Candidate[]>(`/operations/${id}/sharing/candidates`, { params: { q } }),

  invite: (id: string, body: { user_id: string; role: CollabRole; message?: string }) =>
    api.post<Sharing>(`/operations/${id}/invitations`, body),

  revokeInvitation: (id: string, inviteId: string) =>
    api.delete<Sharing>(`/operations/${id}/invitations/${inviteId}`),

  createLink: (id: string, body: { role: CollabRole; label?: string; expires_in_hours: number; max_uses: number }) =>
    api.post<CreatedLink>(`/operations/${id}/links`, body),

  revokeLink: (id: string, linkId: string) => api.delete<Sharing>(`/operations/${id}/links/${linkId}`),

  setCollaboratorRole: (id: string, userId: string, role: CollabRole) =>
    api.patch<Sharing>(`/operations/${id}/collaborators/${userId}`, { role }),

  /** Remove someone; pass your own id to leave the plan. */
  removeCollaborator: (id: string, userId: string) =>
    api.delete<Sharing | ''>(`/operations/${id}/collaborators/${userId}`),

  myInvitations: () => api.get<MyInvitation[]>('/operations/invitations'),

  respondInvitation: (inviteId: string, accept: boolean) =>
    api.post<{ operation_id: string; role: CollabRole | null }>(`/operations/invitations/${inviteId}/${accept ? 'accept' : 'decline'}`),

  join: (token: string, key: string) =>
    api.post<{ operation_id: string; role: CollabRole | 'MEMBER' }>('/operations/join', { token, key }),
}
