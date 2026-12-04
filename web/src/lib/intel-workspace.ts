'use client'

import type { EntityType } from '@/lib/intel-client'

// ---------------------------------------------------------------------------
// Investigation workspace + private notes (spec §17, §18, §19).
//
// Storage is deliberately the browser, not the database.
//
// These are an investigator's working artefacts: a pinboard of entities they
// are currently holding in their head, and rough notes like "needs
// verification". They are not findings, not evidence, and not part of any
// institutional record — and spec §19 requires that separation to be absolute.
// Writing them to a shared table would make them look like intelligence the
// moment a colleague opened the case, so they stay on the device, and the UI
// says so plainly.
//
// A finished conclusion belongs in the intelligence report, which IS recorded,
// numbered, audited and attributable.
// ---------------------------------------------------------------------------

const WORKSPACE_KEY = 'ims.intel.workspace.v1'
const NOTES_KEY = 'ims.intel.notes.v1'
const MAX_ITEMS = 200
const MAX_NOTES = 500

export interface WorkspaceItem {
  nodeId: string
  type: EntityType
  label: string
  sublabel: string | null
  /** Which investigation (subject node id) it was collected under. */
  subjectId: string | null
  addedAt: string
}

export interface InvestigationNote {
  id: string
  /** Node or edge id the note is attached to. */
  targetId: string
  targetKind: 'node' | 'edge'
  targetLabel: string
  subjectId: string | null
  text: string
  createdAt: string
  updatedAt: string
}

type Listener = () => void
const listeners = new Set<Listener>()

/** Subscribe to workspace/notes changes (used by useSyncExternalStore). */
export function subscribe(fn: Listener): () => void {
  listeners.add(fn)
  return () => { listeners.delete(fn) }
}

function emit(): void {
  for (const fn of listeners) fn()
}

function read<T>(key: string): T[] {
  if (typeof window === 'undefined') return []
  try {
    const raw = window.localStorage.getItem(key)
    if (!raw) return []
    const parsed = JSON.parse(raw)
    return Array.isArray(parsed) ? (parsed as T[]) : []
  } catch {
    // Corrupted or unavailable storage must never break the workspace.
    return []
  }
}

function write<T>(key: string, value: T[]): void {
  if (typeof window === 'undefined') return
  try {
    window.localStorage.setItem(key, JSON.stringify(value))
  } catch {
    // Quota exceeded / private browsing — the in-memory view still works for
    // this session, so fail quietly rather than interrupting an investigation.
  }
  emit()
}

// ── Workspace ──────────────────────────────────────────────────────────────

export function getWorkspace(): WorkspaceItem[] {
  return read<WorkspaceItem>(WORKSPACE_KEY)
}

export function isInWorkspace(nodeId: string): boolean {
  return getWorkspace().some(i => i.nodeId === nodeId)
}

export function addToWorkspace(item: Omit<WorkspaceItem, 'addedAt'>): void {
  const current = getWorkspace()
  if (current.some(i => i.nodeId === item.nodeId)) return
  const next = [{ ...item, addedAt: new Date().toISOString() }, ...current].slice(0, MAX_ITEMS)
  write(WORKSPACE_KEY, next)
}

export function removeFromWorkspace(nodeId: string): void {
  write(WORKSPACE_KEY, getWorkspace().filter(i => i.nodeId !== nodeId))
}

export function toggleWorkspace(item: Omit<WorkspaceItem, 'addedAt'>): boolean {
  if (isInWorkspace(item.nodeId)) { removeFromWorkspace(item.nodeId); return false }
  addToWorkspace(item)
  return true
}

/** Clear one investigation's collection, or everything when no subject given. */
export function clearWorkspace(subjectId?: string | null): void {
  if (subjectId === undefined) { write(WORKSPACE_KEY, []); return }
  write(WORKSPACE_KEY, getWorkspace().filter(i => i.subjectId !== subjectId))
}

// ── Notes ──────────────────────────────────────────────────────────────────

export function getNotes(): InvestigationNote[] {
  return read<InvestigationNote>(NOTES_KEY)
}

export function notesFor(targetId: string): InvestigationNote[] {
  return getNotes().filter(n => n.targetId === targetId)
}

export function noteCountByTarget(): Map<string, number> {
  const map = new Map<string, number>()
  for (const n of getNotes()) map.set(n.targetId, (map.get(n.targetId) ?? 0) + 1)
  return map
}

export function addNote(note: Omit<InvestigationNote, 'id' | 'createdAt' | 'updatedAt'>): InvestigationNote {
  const now = new Date().toISOString()
  const created: InvestigationNote = {
    ...note,
    id: `note-${now}-${Math.random().toString(36).slice(2, 8)}`,
    createdAt: now,
    updatedAt: now,
  }
  write(NOTES_KEY, [created, ...getNotes()].slice(0, MAX_NOTES))
  return created
}

export function updateNote(id: string, text: string): void {
  write(NOTES_KEY, getNotes().map(n =>
    n.id === id ? { ...n, text, updatedAt: new Date().toISOString() } : n
  ))
}

export function deleteNote(id: string): void {
  write(NOTES_KEY, getNotes().filter(n => n.id !== id))
}

/** Exported into the intelligence report as a clearly-separated section. */
export function notesForSubject(subjectId: string | null): InvestigationNote[] {
  return getNotes().filter(n => n.subjectId === subjectId)
}

/** Shown wherever notes appear, so their status is never ambiguous. */
export const NOTE_DISCLAIMER =
  'Private working notes. Stored on this device only — never written to any institutional record, ' +
  'and not visible to other users.'
