'use client'

import { useEffect, useRef } from 'react'
import { ENTITY_COLOR, ENTITY_LABEL, type GraphNode } from '@/lib/intel-client'
import { nodeSummary } from '@/lib/intel-graph-view'
import {
  Info, Briefcase, Users, MapPin, Clock, Network, Crosshair, EyeOff,
  Star, StickyNote, Search, Lock,
} from 'lucide-react'
import clsx from 'clsx'

// ---------------------------------------------------------------------------
// Node action menu (spec §5).
//
// Clicking a node opens the detail panel AND this menu, so the two most common
// next steps — "tell me more" and "do something with this" — are both one click
// away. Actions are ordered by how often an investigator reaches for them, and
// the destructive/one-way ones sit at the bottom behind a divider.
//
// The menu flips itself around the cursor near a viewport edge, which matters
// in full-screen mode where a node can sit hard against the frame.
// ---------------------------------------------------------------------------

export type NodeAction =
  | 'details'      // open the detail panel
  | 'cases'        // filter the graph to this entity's cases
  | 'persons'      // related persons
  | 'locations'    // related locations
  | 'timeline'     // jump to the timeline, scoped to this entity
  | 'map'          // show this entity on the crime map
  | 'expand'       // pull the next relationship level around this node
  | 'investigate'  // make this the new investigation subject
  | 'focus'        // focus mode (handled inside the graph)
  | 'centre'       // recentre without changing anything (handled in the graph)
  | 'workspace'    // add/remove from the investigation workspace
  | 'note'         // attach a private note
  | 'report'       // generate an intelligence report on this entity
  | 'hide'         // hide from the canvas (handled inside the graph)

interface Props {
  node: GraphNode
  /** Position within the graph container. */
  x: number
  y: number
  bounds: { w: number; h: number }
  inWorkspace: boolean
  noteCount: number
  focused: boolean
  onAction: (action: NodeAction, nodeId: string) => void
  onClose: () => void
}

const MENU_W = 208
const MENU_H = 330

export function NodeMenu({
  node, x, y, bounds, inWorkspace, noteCount, focused, onAction, onClose,
}: Props) {
  const ref = useRef<HTMLDivElement | null>(null)

  useEffect(() => {
    const onDown = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) onClose()
    }
    // Deferred so the click that opened the menu does not immediately close it.
    const t = setTimeout(() => document.addEventListener('mousedown', onDown), 0)
    return () => { clearTimeout(t); document.removeEventListener('mousedown', onDown) }
  }, [onClose])

  // Keep the menu inside the graph frame.
  const left = Math.max(8, Math.min(x + 10, bounds.w - MENU_W - 8))
  const top = Math.max(8, Math.min(y + 10, Math.max(8, bounds.h - MENU_H - 8)))

  const summary = nodeSummary(node)
  const isPerson = node.type === 'person'
  const isCase = node.type === 'case' || node.type === 'crime'
  const canGeo = ['location', 'person', 'case', 'crime', 'event'].includes(node.type)

  const act = (a: NodeAction) => () => onAction(a, node.id)

  return (
    <div
      ref={ref}
      style={{ left, top, width: MENU_W }}
      className="absolute z-40 overflow-hidden rounded-xl border border-slate-700 bg-slate-900/98 shadow-2xl backdrop-blur"
    >
      {/* Header */}
      <div className="flex items-start gap-2 border-b border-slate-800 px-2.5 py-2">
        <span
          className="on-accent mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded text-[12px] font-bold text-slate-950"
          style={{ background: ENTITY_COLOR[node.type] }}
        >
          {node.restricted ? <Lock className="h-3 w-3 text-slate-300" /> : ENTITY_LABEL[node.type][0]}
        </span>
        <div className="min-w-0 flex-1">
          <p className="truncate text-[13px] font-bold text-white">{summary.title}</p>
          <p className="truncate text-[11px] text-slate-500">
            {summary.subtitle ?? ENTITY_LABEL[node.type]}
            {summary.detail ? ` · ${summary.detail}` : ''}
          </p>
        </div>
      </div>

      {node.restricted ? (
        <div className="px-2.5 py-2.5">
          <p className="text-[12px] leading-snug text-amber-300/90">
            Access restricted. The connection is shown so you know it exists; its content is
            withheld.
          </p>
          {node.restricted_reason && (
            <p className="mt-1 text-[11px] leading-snug text-slate-500">{node.restricted_reason}</p>
          )}
        </div>
      ) : (
        <div className="py-1">
          <Item icon={Info} onClick={act('details')} label="View Details" primary />
          {isPerson && <Item icon={Briefcase} onClick={act('cases')} label="Show Related Cases" />}
          {isCase && <Item icon={Users} onClick={act('persons')} label="Show People Involved" />}
          {isPerson && <Item icon={Users} onClick={act('persons')} label="Show Related Persons" />}
          {canGeo && <Item icon={MapPin} onClick={act('locations')} label="Show Locations" />}
          <Item icon={Clock} onClick={act('timeline')} label="Show Timeline" />
          {canGeo && <Item icon={MapPin} onClick={act('map')} label="Show on Map" />}

          <div className="my-1 border-t border-slate-800" />

          <Item icon={Network} onClick={act('expand')} label="Expand Relationships" />
          <Item
            icon={Crosshair}
            onClick={act('focus')}
            label={focused ? 'Clear Focus' : 'Focus on This Entity'}
            active={focused}
          />
          <Item icon={Search} onClick={act('investigate')} label="Investigate This Entity" />

          <div className="my-1 border-t border-slate-800" />

          <Item
            icon={Star}
            onClick={act('workspace')}
            label={inWorkspace ? 'Remove from Workspace' : 'Add to Workspace'}
            active={inWorkspace}
          />
          <Item
            icon={StickyNote}
            onClick={act('note')}
            label={noteCount > 0 ? `Notes (${noteCount})` : 'Add Investigation Note'}
            active={noteCount > 0}
          />
          <Item icon={EyeOff} onClick={act('hide')} label="Hide Node" muted />
        </div>
      )}
    </div>
  )
}

function Item({ icon: Icon, label, onClick, primary, active, muted }: {
  icon: React.ComponentType<{ className?: string }>
  label: string
  onClick: () => void
  primary?: boolean
  active?: boolean
  muted?: boolean
}) {
  return (
    <button
      onClick={onClick}
      className={clsx(
        'flex w-full items-center gap-2 px-2.5 py-1.5 text-left text-[13px] transition',
        primary ? 'font-semibold text-white' : 'text-slate-300',
        active && 'text-sky-300',
        muted && 'text-slate-500',
        'hover:bg-slate-800',
      )}
    >
      <Icon className="h-3.5 w-3.5 shrink-0" />
      <span className="truncate">{label}</span>
    </button>
  )
}
