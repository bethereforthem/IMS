'use client'

import clsx from 'clsx'

// ---------------------------------------------------------------------------
// The handful of shapes both public pages are made of.
//
// The panel treatment is the sign-in screen's, and the two alphas are its
// measured ones — see the long note above PANEL_CLASS in the login page. The
// short version: light mode needs far more opacity than dark to hold a legible
// ratio over a moving video, and the numbers must stay multiples of 5 or
// Tailwind emits no rule at all and the surface disappears.
//
// The only departure is the corner radius. The sign-in screen is square with
// HUD brackets, which is right for a terminal; a page of prose reads better in
// the rounded cards the rest of the application already uses.
// ---------------------------------------------------------------------------

export const PANEL_CLASS =
  'relative border border-green-500/30 bg-slate-950/60 dark:bg-slate-950/30 backdrop-blur-[3px] shadow-card'

/**
 * Small-caps label above a section.
 *
 * `text-slate-200` in light mode rather than green: on this ramp green-500 and
 * darker collapse toward slate and the mid greens measure under 3:1 on the
 * panel, so functional text takes the neutral and dark mode keeps the green.
 */
export const EYEBROW_CLASS =
  'text-xs font-mono font-semibold uppercase tracking-[0.18em] text-slate-200 dark:text-green-400'

/** One band of the page. `id` is what in-page links target; the header has none. */
export function Section({ id, children, className }: {
  id?: string
  children: React.ReactNode
  className?: string
}) {
  return (
    <section id={id} className={clsx('scroll-mt-20 px-4 py-14 sm:px-6 sm:py-16 lg:px-8', className)}>
      <div className="mx-auto max-w-6xl">{children}</div>
    </section>
  )
}

/** Eyebrow, title, and an optional line under it — centred, once per section. */
export function SectionHeading({ eyebrow, title, lead }: {
  eyebrow: string
  title: string
  lead?: string
}) {
  return (
    <div className="mx-auto max-w-2xl text-center">
      <p className={clsx(EYEBROW_CLASS, 'mb-3')}>{eyebrow}</p>
      <h2 className="text-2xl font-black leading-tight tracking-tight text-white sm:text-3xl">
        {title}
      </h2>
      {lead && (
        <p className="mt-4 text-base leading-relaxed text-slate-300">{lead}</p>
      )}
    </div>
  )
}

/**
 * A card with an icon, a heading and a paragraph.
 *
 * The hover lift is 1px and the border warms rather than changes colour: these
 * are not controls, and a card that reacts like a button on a page where only
 * two things are clickable is a promise the card cannot keep.
 */
export function InfoCard({ icon: Icon, title, body }: {
  icon: React.ComponentType<{ className?: string }>
  title: string
  body: string
}) {
  return (
    <div className={clsx(PANEL_CLASS,
      'flex h-full flex-col rounded-xl p-5 transition-[border-color,transform] duration-200',
      'hover:border-green-500/60 motion-safe:hover:-translate-y-0.5',
    )}>
      <span className="inline-flex h-10 w-10 items-center justify-center rounded-lg border border-green-500/30 bg-green-500/10">
        <Icon className="h-5 w-5 text-green-200 dark:text-green-400" />
      </span>
      <h3 className="mt-4 text-base font-bold leading-snug text-white">{title}</h3>
      <p className="mt-2 text-sm leading-relaxed text-slate-300">{body}</p>
    </div>
  )
}
