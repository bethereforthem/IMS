'use client'

// ---------------------------------------------------------------------------
// CaseBrief — the graph, said out loud.
//
// The workspace answers "what is connected to whom" very well, but it answers it
// as a diagram. An investigator who does not read node-link diagrams for a living
// gets a picture and no sentence, and the first question they actually have —
// "who is this person, who put them on the register and why, how do I reach them,
// what are they mixed up in, and what do I do next" — is left to be reconstructed
// by eye.
//
// So this reads the same graph the canvas draws and states it in plain language.
// It invents nothing: every line is derived from nodes and edges already loaded,
// and where there is nothing to say it says that, rather than leaving a blank an
// officer might read as "none".
//
// Deliberately NOT a second detail panel. It answers six questions and stops:
//   1. Who is this?
//   2. Who registered them, and when?
//   3. Why are they on the register?
//   4. How do I reach or find them?
//   5. What are they connected to and involved in?
//   6. What should I do next?
//
// ── On the layout ──────────────────────────────────────────────────────────
// One card per question, each with its own colour, icon and count, so a reader
// scanning for "why is this person on file" finds it by shape and colour rather
// than by reading six identical grey blocks. The cards are hover-raised and their
// rows are selectable: every row names a node that exists on the canvas, so
// clicking one moves the whole workspace to it.
//
// Colour discipline (see the theme system): steps 500–600 are fixed points that
// mean the same thing in light and dark, and 300–400 are text/icon inks that
// mirror to dark inks in light mode. Every class below is written out in full —
// Tailwind cannot see a class name assembled at runtime, so `border-${tone}-500`
// would compile to nothing and the cards would all come out grey.
// ---------------------------------------------------------------------------

import { useMemo } from 'react'
import {
  Phone, Mail, MapPin, Users, Briefcase, Car, Building2, Lightbulb, FileText,
  UserCheck, ShieldAlert, ClipboardList, CalendarClock, Hash,
} from 'lucide-react'
import clsx from 'clsx'
import { shortDate, type EntityType, type GraphNode, type IntelGraphResponse } from '@/lib/intel-client'

/** Types grouped into the question they help answer. */
const CONTACT_TYPES: EntityType[] = ['phone', 'email', 'location']
const INVOLVEMENT_TYPES: EntityType[] = ['case', 'crime', 'event']
const PEOPLE_TYPES: EntityType[] = ['person', 'organization', 'officer']

const ICON: Partial<Record<EntityType, typeof Phone>> = {
  phone: Phone, email: Mail, location: MapPin, person: Users,
  organization: Building2, officer: Users, case: Briefcase, crime: FileText,
  event: FileText, vehicle: Car, nid: FileText, document: FileText,
}

/** Singular nouns an officer would actually say. */
const NOUN: Record<EntityType, [string, string]> = {
  person: ['person', 'people'],
  organization: ['organisation', 'organisations'],
  officer: ['officer', 'officers'],
  case: ['case', 'cases'],
  crime: ['offence', 'offences'],
  event: ['event', 'events'],
  phone: ['telephone number', 'telephone numbers'],
  email: ['email address', 'email addresses'],
  location: ['address', 'addresses'],
  vehicle: ['vehicle', 'vehicles'],
  nid: ['identity document', 'identity documents'],
  document: ['document', 'documents'],
}
const noun = (t: EntityType, n: number) => NOUN[t]?.[n === 1 ? 0 : 1] ?? t

/**
 * One palette per question. Written as complete class strings on purpose — see
 * the note at the top of the file about interpolated class names.
 */
type Tone = 'violet' | 'amber' | 'sky' | 'rose' | 'emerald' | 'slate'

const TONE: Record<Tone, { card: string; chip: string; count: string; bar: string }> = {
  violet: {
    card: 'border-violet-500/25 hover:border-violet-500/60 hover:shadow-violet-500/10',
    chip: 'bg-violet-500/10 text-violet-400 ring-1 ring-violet-500/25',
    count: 'bg-violet-500/15 text-violet-300',
    bar: 'bg-violet-500',
  },
  amber: {
    card: 'border-amber-500/25 hover:border-amber-500/60 hover:shadow-amber-500/10',
    chip: 'bg-amber-500/10 text-amber-400 ring-1 ring-amber-500/25',
    count: 'bg-amber-500/15 text-amber-300',
    bar: 'bg-amber-500',
  },
  sky: {
    card: 'border-sky-500/25 hover:border-sky-500/60 hover:shadow-sky-500/10',
    chip: 'bg-sky-500/10 text-sky-400 ring-1 ring-sky-500/25',
    count: 'bg-sky-500/15 text-sky-300',
    bar: 'bg-sky-500',
  },
  rose: {
    card: 'border-rose-500/25 hover:border-rose-500/60 hover:shadow-rose-500/10',
    chip: 'bg-rose-500/10 text-rose-400 ring-1 ring-rose-500/25',
    count: 'bg-rose-500/15 text-rose-300',
    bar: 'bg-rose-500',
  },
  emerald: {
    card: 'border-emerald-500/25 hover:border-emerald-500/60 hover:shadow-emerald-500/10',
    chip: 'bg-emerald-500/10 text-emerald-400 ring-1 ring-emerald-500/25',
    count: 'bg-emerald-500/15 text-emerald-300',
    bar: 'bg-emerald-500',
  },
  slate: {
    card: 'border-slate-700 hover:border-slate-500 hover:shadow-slate-500/10',
    chip: 'bg-slate-700/40 text-slate-300 ring-1 ring-slate-600',
    count: 'bg-slate-700 text-slate-300',
    bar: 'bg-slate-500',
  },
}

interface Linked { node: GraphNode; how: string; certain: boolean }

/** A stated fact about the record itself, rather than a node on the canvas. */
interface Fact { label: string; value: string; hint?: string; icon: typeof Phone }

export function CaseBrief({ subject, graph, depth, onExpand, onSelectNode }: {
  subject: GraphNode
  graph: IntelGraphResponse
  depth: number
  onExpand?: () => void
  onSelectNode?: (id: string) => void
}) {
  // Only what is directly attached to the subject. Anything further away is a
  // lead, not a fact about this person, and putting it in the same paragraph is
  // how a two-step coincidence gets read as a direct association.
  const { direct, byEdgeType } = useMemo(() => {
    const byId = new Map(graph.nodes.map(n => [n.id, n]))
    const out: Linked[] = []
    const seen = new Set<string>()
    const typed = new Map<string, GraphNode[]>()
    for (const e of graph.edges) {
      const otherId = e.source === subject.id ? e.target
        : e.target === subject.id ? e.source : null
      if (!otherId) continue
      const node = byId.get(otherId)
      if (!node) continue
      const bucket = typed.get(e.type)
      if (bucket) bucket.push(node)
      else typed.set(e.type, [node])
      if (seen.has(otherId)) continue
      seen.add(otherId)
      out.push({ node, how: e.label, certain: e.confidence === 'DIRECT' })
    }
    return { direct: out, byEdgeType: typed }
  }, [graph.edges, graph.nodes, subject.id])

  const group = (types: EntityType[]) => direct.filter(d => types.includes(d.node.type))

  const contacts = group(CONTACT_TYPES)
  const involvement = group(INVOLVEMENT_TYPES)
  // The institution that filed the record and the officer who keyed it in are both
  // joined to the subject like anything else, but they are provenance, not
  // association. Listing them under who someone is connected to overstates the file
  // and, worse, hides the "nobody is linked to this person" advice behind a false
  // positive. They get their own card instead.
  const people = group(PEOPLE_TYPES).filter(
    d => !/recorded by|registered by|filed by/i.test(d.how))
  const other = direct.filter(d =>
    ![...CONTACT_TYPES, ...INVOLVEMENT_TYPES, ...PEOPLE_TYPES].includes(d.node.type))

  const institutions = useMemo(() => {
    const s = new Set<string>()
    for (const n of graph.nodes) for (const i of n.institutions) s.add(i)
    return [...s].sort()
  }, [graph.nodes])

  const registration = useMemo(
    () => registrationFacts(subject, byEdgeType), [subject, byEdgeType])
  const grounds = useMemo(
    () => registrationGrounds(subject, involvement), [subject, involvement])

  const inferredCount = direct.filter(d => !d.certain).length

  // Next steps are suggested from what is actually on the screen, so they never
  // point at something the officer cannot do from here.
  const steps: string[] = []
  if (people.length === 0 && depth === 1) {
    steps.push('No other people are linked directly. Widen to one more step to find anyone who shares an address, telephone or vehicle with this subject.')
  }
  if (contacts.some(c => c.node.type === 'phone')) {
    steps.push('Search each telephone number on its own — a number shared with another file is the most common way two subjects turn out to be the same person.')
  }
  if (involvement.length === 0) {
    steps.push('This subject is not attached to any case yet. If your enquiry concerns one, open the case and add them so the link is on the record.')
  }
  // Specifically the officer, not the card as a whole: the card can be populated by
  // the institution and the date alone, and saying "no registering officer" when one
  // is listed right above it would be plainly wrong.
  if (!byEdgeType.has('REGISTERED_BY') && subject.type === 'person') {
    steps.push('No registering officer is recorded against this file — only the owning institution. Ask them who opened it before relying on the record.')
  }
  if (inferredCount > 0) {
    steps.push(`${inferredCount} of the connections below are suggested by the system rather than confirmed by a filed record. Open View Evidence on each before relying on it.`)
  }
  if (institutions.length > 1) {
    steps.push(`Records here were filed separately by ${institutions.join(' and ')}. Confirm they describe the same person before treating them as one file.`)
  }

  return (
    <section className="mt-4 rounded-xl border border-slate-800 bg-slate-900 p-4">
      <h3 className="flex items-center gap-2 text-sm font-bold uppercase tracking-wide text-slate-300">
        <Lightbulb className="h-4 w-4 text-amber-400" />
        What we know about this {noun(subject.type, 1)}
      </h3>

      {/* 1. Who is this — one sentence, not a row of chips. */}
      <p className="mt-2 text-base leading-relaxed text-slate-200">
        <span className="font-semibold text-white">{subject.label}</span>
        {subject.sublabel && <> (<span className="font-mono text-sm">{subject.sublabel}</span>)</>}
        {' '}is recorded {institutions.length ? <>by <span className="font-medium text-white">{institutions.join(' and ')}</span></> : 'in this system'}
        {subject.classification && <>, classified <span className="font-medium text-white">{subject.classification.replace(/_/g, ' ').toLowerCase()}</span></>}.
        {' '}
        {direct.length === 0
          ? 'Nothing else is linked to them at this level.'
          : <>There {direct.length === 1 ? 'is' : 'are'} <span className="font-medium text-white">{direct.length}</span> {direct.length === 1 ? 'thing' : 'things'} linked directly to them.</>}
      </p>

      {/* The six questions. Registration comes first: before an officer acts on a
          file, who opened it and on what grounds outranks who it is linked to.

          Columns rather than a grid, because the cards are wildly uneven — a subject
          with eleven contact rows and two cases would leave a grid row stretched to
          the tallest card and a band of dead space under the short ones. Multi-column
          packs each card to its own height. `break-inside-avoid` is what stops a card
          being split across a column boundary. */}
      <div className="mt-4 gap-3 md:columns-2 xl:columns-3 [&>*]:mb-3 [&>*]:break-inside-avoid">
        <BriefCard
          tone="violet" icon={UserCheck} title="Who registered them"
          count={registration.length}
          empty="No registering officer or institution is recorded against this file."
        >
          <FactList facts={registration} />
        </BriefCard>

        <BriefCard
          tone="amber" icon={ShieldAlert} title="Why they were registered"
          count={grounds.length}
          empty="No grounds are stated on the registry record."
        >
          <FactList facts={grounds} />
        </BriefCard>

        <BriefCard
          tone="sky" icon={Phone} title="How to reach or find them"
          count={contacts.length}
          empty="No telephone, email or address is on file."
        >
          <NodeList items={contacts} onSelect={onSelectNode} />
        </BriefCard>

        <BriefCard
          tone="rose" icon={Briefcase} title="What they are involved in"
          count={involvement.length}
          empty="Not linked to any case or offence yet."
        >
          <NodeList items={involvement} onSelect={onSelectNode} />
        </BriefCard>

        <BriefCard
          tone="emerald" icon={Users} title="Who they are connected to"
          count={people.length}
          empty="No other people or organisations are linked at this level."
        >
          <NodeList items={people} onSelect={onSelectNode} />
        </BriefCard>

        <BriefCard
          tone="slate" icon={ClipboardList} title="Other records"
          count={other.length}
          empty="No vehicles, documents or identity records are linked."
        >
          <NodeList items={other} onSelect={onSelectNode} />
        </BriefCard>
      </div>

      {steps.length > 0 && (
        <div className="mt-3 rounded-xl border border-amber-500/25 bg-amber-500/[0.04] p-3.5">
          <p className="flex items-center gap-2 text-sm font-bold uppercase tracking-wide text-amber-400">
            <Lightbulb className="h-4 w-4" />
            What to do next
          </p>
          <ul className="mt-2 space-y-2">
            {steps.map((s, i) => (
              <li
                key={i}
                className="flex gap-2.5 rounded-lg px-2 py-1.5 text-sm leading-relaxed text-slate-300 transition hover:bg-amber-500/10 hover:text-slate-100"
              >
                <span className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-amber-400" />
                <span>{s}</span>
              </li>
            ))}
          </ul>
          {depth === 1 && onExpand && (
            <button
              onClick={onExpand}
              className="mt-2.5 rounded-lg bg-sky-600 px-3.5 py-2 text-sm font-semibold text-white transition hover:bg-sky-500"
            >
              Look one step further
            </button>
          )}
        </div>
      )}
    </section>
  )
}

// ---------------------------------------------------------------------------
// Derivations
// ---------------------------------------------------------------------------

/**
 * Who put this person on the register.
 *
 * <p>The officer comes from the REGISTERED_BY edge — `suspects.created_by`, resolved
 * to a real officer record — and the institution from RECORDED_BY. Everything here
 * is stated only when the record actually carries it; an absent registrar is
 * reported by the card's empty state, never filled in with the institution as a
 * stand-in for a person.
 */
function registrationFacts(
  subject: GraphNode,
  byEdgeType: Map<string, GraphNode[]>,
): Fact[] {
  const facts: Fact[] = []

  const officer = byEdgeType.get('REGISTERED_BY')?.[0]
  if (officer) {
    facts.push({
      label: 'Registering officer',
      value: officer.label,
      hint: officer.sublabel ?? undefined,
      icon: UserCheck,
    })
  }

  const institution = byEdgeType.get('RECORDED_BY')?.[0]
  const owning = str(subject.properties.owning_institution)
  if (institution || owning) {
    facts.push({
      label: 'Owning institution',
      value: institution?.label ?? owning!,
      hint: 'Holds the file and answers for its contents',
      icon: Building2,
    })
  }

  const at = str(subject.properties.registered_at)
  if (at) {
    facts.push({ label: 'Registered on', value: shortDate(at), icon: CalendarClock })
  }

  const ref = str(subject.properties.ims_reference)
  if (ref) {
    facts.push({ label: 'File reference', value: ref, icon: Hash })
  }

  return facts
}

/**
 * Why they are on the register.
 *
 * <p>The registry's own stated grounds come first, because that is the answer to
 * the question as asked; the status, threat level and notice are what the file
 * asserts about them now; the cases are the operational reason the file is open.
 * Where the record states no grounds the card says so — an officer must be able to
 * tell "the file does not say" from "the panel did not render it".
 */
function registrationGrounds(subject: GraphNode, involvement: Linked[]): Fact[] {
  const facts: Fact[] = []

  const notes = str(subject.properties.registry_notes)
  if (notes) {
    facts.push({ label: 'Grounds recorded on the file', value: notes, icon: ClipboardList })
  }

  const status = str(subject.properties.status)
  if (status) {
    facts.push({
      label: 'Current status',
      value: status.replace(/_/g, ' '),
      hint: 'What the register says about them today',
      icon: ShieldAlert,
    })
  }

  const threat = subject.properties.threat_level
  if (threat !== null && threat !== undefined && String(threat).trim() !== '') {
    facts.push({
      label: 'Threat level',
      value: `${threat} of 5`,
      hint: 'Assessed by the owning institution',
      icon: ShieldAlert,
    })
  }

  const notice = str(subject.properties.interpol_notice)
  if (notice) {
    const file = str(subject.properties.interpol_file_no)
    facts.push({
      label: 'INTERPOL notice',
      value: notice,
      hint: file ? `File ${file}` : undefined,
      icon: ShieldAlert,
    })
  }

  const cases = involvement.filter(i => i.node.type === 'case')
  if (cases.length > 0) {
    facts.push({
      label: cases.length === 1 ? 'Open against them' : `Open against them (${cases.length})`,
      value: cases.slice(0, 3).map(c => c.node.label).join('; ')
        + (cases.length > 3 ? ` and ${cases.length - 3} more` : ''),
      hint: 'Cases and offences this person is attached to',
      icon: Briefcase,
    })
  }

  return facts
}

const str = (v: string | number | null | undefined): string | null => {
  if (v === null || v === undefined) return null
  const s = String(v).trim()
  return s === '' ? null : s
}

// ---------------------------------------------------------------------------
// Presentation
// ---------------------------------------------------------------------------

/**
 * One answered question. Says "nothing on file" rather than showing an empty box —
 * a blank card reads as "none", which is a different and much stronger claim.
 */
function BriefCard({ tone, icon: Icon, title, count, empty, children }: {
  tone: Tone
  icon: typeof Phone
  title: string
  count: number
  empty: string
  children: React.ReactNode
}) {
  const t = TONE[tone]
  return (
    <div
      className={clsx(
        'group relative overflow-hidden rounded-xl border bg-slate-900/60 p-3.5 transition duration-200',
        'hover:-translate-y-0.5 hover:bg-slate-800/50 hover:shadow-lg',
        t.card,
      )}
    >
      {/* A hairline that fills in on hover — tells the reader the card is live
          without moving anything that would reflow the grid. */}
      <span
        className={clsx(
          'absolute inset-x-0 top-0 h-0.5 origin-left scale-x-0 transition-transform duration-200 group-hover:scale-x-100',
          t.bar,
        )}
      />
      <div className="flex items-center gap-2">
        <span className={clsx('flex h-7 w-7 shrink-0 items-center justify-center rounded-lg', t.chip)}>
          <Icon className="h-4 w-4" />
        </span>
        <h4 className="min-w-0 flex-1 text-sm font-bold uppercase tracking-wide text-slate-200">
          {title}
        </h4>
        {count > 0 && (
          <span className={clsx('shrink-0 rounded-md px-1.5 py-0.5 text-xs font-bold tabular-nums', t.count)}>
            {count}
          </span>
        )}
      </div>

      <div className="mt-2.5">
        {count === 0
          ? <p className="text-sm italic leading-relaxed text-slate-500">{empty}</p>
          : children}
      </div>
    </div>
  )
}

/** Rows that name a node on the canvas, and move the workspace to it when clicked. */
function NodeList({ items, onSelect }: {
  items: Linked[]
  onSelect?: (id: string) => void
}) {
  return (
    <ul className="space-y-0.5">
      {items.map(({ node, how, certain }) => {
        const Icon = ICON[node.type] ?? FileText
        const interactive = !!onSelect
        return (
          <li key={node.id}>
            <button
              type="button"
              disabled={!interactive}
              onClick={() => onSelect?.(node.id)}
              className={clsx(
                'flex w-full items-start gap-2 rounded-lg px-2 py-1.5 text-left transition',
                interactive
                  ? 'cursor-pointer hover:bg-slate-700/50'
                  : 'cursor-default',
              )}
            >
              <Icon className="mt-1 h-4 w-4 shrink-0 text-slate-500" />
              <span className="min-w-0 flex-1">
                <span className="block text-sm font-semibold leading-snug text-white">
                  {node.label}
                </span>
                <span className="block text-xs leading-snug text-slate-400">{how}</span>
                {/* An unconfirmed link must say so on the line itself. A reader who
                    skims the list should not have to remember a legend. */}
                {!certain && (
                  <span className="mt-1 inline-block rounded bg-amber-500/15 px-1.5 py-0.5 text-xs font-semibold text-amber-400">
                    not confirmed
                  </span>
                )}
              </span>
            </button>
          </li>
        )
      })}
    </ul>
  )
}

/** Rows that state a fact about the record rather than pointing at another node. */
function FactList({ facts }: { facts: Fact[] }) {
  return (
    <dl className="space-y-0.5">
      {facts.map(({ label, value, hint, icon: Icon }) => (
        <div
          key={label}
          className="flex items-start gap-2 rounded-lg px-2 py-1.5 transition hover:bg-slate-700/50"
        >
          <Icon className="mt-1 h-4 w-4 shrink-0 text-slate-500" />
          <div className="min-w-0 flex-1">
            <dt className="text-xs font-medium uppercase tracking-wide text-slate-400">{label}</dt>
            <dd className="text-sm font-semibold leading-snug text-white">{value}</dd>
            {hint && <p className="text-xs leading-snug text-slate-500">{hint}</p>}
          </div>
        </div>
      ))}
    </dl>
  )
}
