'use client'

import { useMemo, useState } from 'react'
import {
  ENTITY_COLOR, ENTITY_LABEL, dateTime, type EntityType, type GraphNode,
} from '@/lib/intel-client'
import { pluralType, FINDING_META } from '@/lib/intel-graph-view'
import {
  type WorkspaceItem, type InvestigationNote,
  removeFromWorkspace, clearWorkspace, addNote, updateNote, deleteNote,
  NOTE_DISCLAIMER,
} from '@/lib/intel-workspace'
import { Star, StickyNote, Trash2, X, Plus, Lock } from 'lucide-react'
import clsx from 'clsx'
import { useConfirm } from '@/components/shared/ConfirmProvider'

// ---------------------------------------------------------------------------
// Investigation workspace + private notes (spec §17, §18).
//
// A pinboard for the entities an investigator is currently holding in their
// head, plus their own working notes. Both are device-local by design — see
// lib/intel-workspace.ts for why that is the right call and not a shortcut.
//
// The visual language keeps the §19 separation explicit: notes carry the violet
// "Investigator note" treatment used nowhere else in the system, so a note can
// never be mistaken for something an institution recorded.
// ---------------------------------------------------------------------------

interface Props {
  items: WorkspaceItem[]
  notes: InvestigationNote[]
  subjectId: string | null
  /** Node currently selected, so a note can be attached to it in one click. */
  selectedNode: GraphNode | null
  onOpenEntity: (nodeId: string) => void
}

const TYPE_ORDER: EntityType[] = [
  'person', 'case', 'crime', 'location', 'vehicle', 'phone',
  'email', 'nid', 'organization', 'document', 'event', 'officer',
]

export function WorkspacePanel({ items, notes, subjectId, selectedNode, onOpenEntity }: Props) {
  const confirm = useConfirm()
  const [tab, setTab] = useState<'items' | 'notes'>('items')
  const [draft, setDraft] = useState('')
  const [editingId, setEditingId] = useState<string | null>(null)
  const [editText, setEditText] = useState('')

  const grouped = useMemo(() => {
    const map = new Map<EntityType, WorkspaceItem[]>()
    for (const item of items) {
      const list = map.get(item.type)
      if (list) list.push(item)
      else map.set(item.type, [item])
    }
    return TYPE_ORDER
      .filter(t => map.has(t))
      .map(t => [t, map.get(t)!] as [EntityType, WorkspaceItem[]])
  }, [items])

  const submitNote = () => {
    const text = draft.trim()
    if (!text || !selectedNode) return
    addNote({
      targetId: selectedNode.id,
      targetKind: 'node',
      targetLabel: selectedNode.label,
      subjectId,
      text,
    })
    setDraft('')
  }

  return (
    <div className="flex h-full flex-col overflow-hidden rounded-xl border border-slate-800 bg-slate-900">
      <div className="flex gap-1 border-b border-slate-800 p-1.5">
        <Tab active={tab === 'items'} onClick={() => setTab('items')}>
          <Star className="h-3 w-3" /> Collected ({items.length})
        </Tab>
        <Tab active={tab === 'notes'} onClick={() => setTab('notes')}>
          <StickyNote className="h-3 w-3" /> Notes ({notes.length})
        </Tab>
      </div>

      {tab === 'items' ? (
        <div className="flex-1 overflow-y-auto p-2.5">
          {items.length === 0 ? (
            <div className="py-8 text-center">
              <Star className="mx-auto h-6 w-6 text-slate-700" />
              <p className="mt-2 text-[13px] text-slate-500">No entities collected yet.</p>
              <p className="mx-auto mt-1 max-w-[220px] text-[12px] leading-snug text-slate-600">
                Click any node and choose <span className="text-slate-400">Add to Workspace</span> to
                keep it here while you work through the investigation.
              </p>
            </div>
          ) : (
            <>
              {grouped.map(([type, list]) => (
                <div key={type} className="mb-3 last:mb-0">
                  <p className="mb-1 flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-slate-500">
                    <span className="h-2 w-2 rounded-full" style={{ background: ENTITY_COLOR[type] }} />
                    {pluralType(type, list.length)} ({list.length})
                  </p>
                  <div className="space-y-1">
                    {list.map(item => (
                      <div
                        key={item.nodeId}
                        className="group flex items-center gap-1.5 rounded-lg border border-slate-800 bg-slate-950 px-2 py-1.5"
                      >
                        <button
                          onClick={() => onOpenEntity(item.nodeId)}
                          className="min-w-0 flex-1 text-left"
                        >
                          <p className="truncate text-[13px] font-medium text-slate-200 group-hover:text-white">
                            {item.label}
                          </p>
                          {item.sublabel && (
                            <p className="truncate font-mono text-[11px] text-slate-500">{item.sublabel}</p>
                          )}
                        </button>
                        <button
                          onClick={() => removeFromWorkspace(item.nodeId)}
                          title="Remove from workspace"
                          className="shrink-0 rounded p-1 text-slate-600 transition hover:bg-slate-800 hover:text-red-400"
                        >
                          <X className="h-3 w-3" />
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              ))}
              <button
                onClick={async () => {
                  if (await confirm({
                    title: 'Clear the workspace?',
                    message: 'Every entity you have gathered here is removed. The records '
                      + 'themselves are untouched.',
                    confirmLabel: 'Clear',
                    tone: 'danger',
                  })) clearWorkspace(undefined)
                }}
                className="mt-2 text-[12px] font-medium text-slate-600 transition hover:text-red-400"
              >
                Clear workspace
              </button>
            </>
          )}
        </div>
      ) : (
        <div className="flex flex-1 flex-col overflow-hidden">
          <div className={clsx('m-2.5 mb-0 rounded-lg border px-2.5 py-2', FINDING_META.NOTE.cls)}>
            <p className="flex items-center gap-1.5 text-[12px] font-bold uppercase tracking-wide">
              <Lock className="h-3 w-3" /> {FINDING_META.NOTE.label}
            </p>
            <p className="mt-1 text-[11px] leading-snug opacity-80">{NOTE_DISCLAIMER}</p>
          </div>

          <div className="flex-1 overflow-y-auto p-2.5">
            {notes.length === 0 && (
              <p className="py-6 text-center text-[13px] text-slate-500">
                No notes yet. Select a node and write below.
              </p>
            )}
            <div className="space-y-1.5">
              {notes.map(note => (
                <div key={note.id} className="rounded-lg border border-violet-900/50 bg-violet-950/20 p-2">
                  <div className="flex items-start justify-between gap-2">
                    <button
                      onClick={() => onOpenEntity(note.targetId)}
                      className="truncate text-[12px] font-semibold text-violet-300 hover:text-violet-200"
                    >
                      {note.targetLabel}
                    </button>
                    <div className="flex shrink-0 gap-0.5">
                      <button
                        onClick={() => { setEditingId(note.id); setEditText(note.text) }}
                        className="rounded p-0.5 text-slate-600 transition hover:text-slate-300"
                        title="Edit"
                      >
                        <StickyNote className="h-3 w-3" />
                      </button>
                      <button
                        onClick={() => deleteNote(note.id)}
                        className="rounded p-0.5 text-slate-600 transition hover:text-red-400"
                        title="Delete note"
                      >
                        <Trash2 className="h-3 w-3" />
                      </button>
                    </div>
                  </div>

                  {editingId === note.id ? (
                    <div className="mt-1">
                      <textarea
                        value={editText}
                        onChange={e => setEditText(e.target.value)}
                        rows={3}
                        className="w-full resize-y rounded border border-slate-700 bg-slate-900 px-2 py-1 text-[13px] text-slate-200 outline-none focus:border-violet-600"
                      />
                      <div className="mt-1 flex gap-1">
                        <button
                          onClick={() => { updateNote(note.id, editText.trim()); setEditingId(null) }}
                          className="rounded bg-violet-800 px-2 py-0.5 text-[12px] font-medium text-white hover:bg-violet-700"
                        >
                          Save
                        </button>
                        <button
                          onClick={() => setEditingId(null)}
                          className="rounded px-2 py-0.5 text-[12px] text-slate-400 hover:text-white"
                        >
                          Cancel
                        </button>
                      </div>
                    </div>
                  ) : (
                    <p className="mt-1 whitespace-pre-wrap text-[13px] leading-snug text-slate-300">
                      {note.text}
                    </p>
                  )}

                  <p className="mt-1 text-[11px] text-slate-600">{dateTime(note.updatedAt)}</p>
                </div>
              ))}
            </div>
          </div>

          <div className="border-t border-slate-800 p-2.5">
            {selectedNode ? (
              <>
                <p className="mb-1 truncate text-[11px] text-slate-500">
                  Attach to: <span className="text-slate-300">{selectedNode.label}</span>
                </p>
                <textarea
                  value={draft}
                  onChange={e => setDraft(e.target.value)}
                  onKeyDown={e => {
                    if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) submitNote()
                  }}
                  rows={2}
                  placeholder="e.g. Relationship requires further verification…"
                  className="w-full resize-y rounded-lg border border-slate-700 bg-slate-800 px-2 py-1.5 text-[13px] text-slate-200 placeholder-slate-600 outline-none focus:border-violet-600"
                />
                <button
                  onClick={submitNote}
                  disabled={!draft.trim()}
                  className="mt-1.5 flex w-full items-center justify-center gap-1 rounded-lg bg-violet-800 px-2 py-1.5 text-[13px] font-medium text-white transition hover:bg-violet-700 disabled:bg-slate-800 disabled:text-slate-600"
                >
                  <Plus className="h-3 w-3" /> Add note
                </button>
              </>
            ) : (
              <p className="text-center text-[12px] text-slate-600">
                Select a node in the graph to attach a note.
              </p>
            )}
          </div>
        </div>
      )}
    </div>
  )
}

function Tab({ active, onClick, children }: {
  active: boolean; onClick: () => void; children: React.ReactNode
}) {
  return (
    <button
      onClick={onClick}
      className={clsx(
        'flex flex-1 items-center justify-center gap-1.5 rounded px-2 py-1.5 text-[13px] font-medium transition',
        active ? 'bg-slate-800 text-white' : 'text-slate-400 hover:bg-slate-800/60'
      )}
    >
      {children}
    </button>
  )
}
