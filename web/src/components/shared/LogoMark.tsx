'use client'

/**
 * A crest rendered as artwork alone — no plaque, no tile, no ring.
 *
 * This used to sit on a literal `bg-[#ffffff]` tile because the source assets
 * could not survive without one: the national symbol was a JPEG with no alpha
 * (an Alamy comp, checkerboard baked into the pixels), so anything but white
 * behind it exposed the fake transparency.
 *
 * That is no longer true. The national symbol is now `Symbol of Rwanda.svg`,
 * drawn as vector artwork with a real alpha channel, and the six institution
 * crests were verified to be genuine cutouts — every one has a clean alpha
 * channel, and none carries a light halo (soft-edge pixels measure dark, median
 * luminance 35–99). They composite correctly on any surface, so the tile has
 * nothing left to protect and is gone.
 *
 * Each crest is its own enclosed shape — a disc, or the village scene's outlined
 * silhouette — which is what lets them read on the header in both themes without
 * a backing plate. A future crest that is *not* self-contained (loose light
 * strokes, or a wordmark with no enclosing form) would need one; check it on
 * `bg-slate-900` in both themes before dropping it into the logos folder.
 */

import clsx from 'clsx'

interface Props {
  src: string | null
  alt: string
  /** Shown when `src` is null — an abbreviation such as "RNP". */
  fallback: string
  /** Tailwind size classes for the tile. */
  className?: string
  /** Accent used by the wordmark fallback. */
  accentClassName?: string
}

export function LogoMark({ src, alt, fallback, className, accentClassName }: Props) {
  if (!src) {
    return (
      <div
        className={clsx(
          'flex shrink-0 items-center justify-center rounded-md font-black tracking-tight text-white',
          accentClassName ?? 'bg-brand-500',
          className ?? 'h-10 w-10 text-xs',
        )}
        // The wordmark stands in for a crest, so it must announce itself the
        // same way the image would.
        role="img"
        aria-label={alt}
        title={alt}
      >
        {fallback}
      </div>
    )
  }

  return (
    <div
      className={clsx(
        'flex shrink-0 items-center justify-center',
        className ?? 'h-10 w-10',
      )}
    >
      {/* Plain <img>: next.config.js sets images.unoptimized, so next/image adds
          a layout contract here without adding any optimisation. */}
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={src} alt={alt} title={alt} className="h-full w-full object-contain" />
    </div>
  )
}
