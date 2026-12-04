'use client'
import { useMemo } from 'react'
import { renderSymbolSvg, type RenderOptions } from '@/lib/ops/symbols'

/** A palette / legend picture of a symbol, drawn by the same renderer as the map. */
export function SymbolIcon(props: RenderOptions & { className?: string }) {
  const { className, ...opts } = props
  const svg = useMemo(() => renderSymbolSvg(opts), [opts.code, opts.affiliation, opts.status, opts.institution,
    opts.echelon, opts.customText, opts.customColor, opts.size]) // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <span
      aria-hidden
      className={className}
      style={{ display: 'inline-flex', width: opts.size ?? 36, height: opts.size ?? 36, alignItems: 'center', justifyContent: 'center' }}
      // Rendered from our own fixed templates; any user text inside is escaped by renderSymbolSvg.
      dangerouslySetInnerHTML={{ __html: svg }}
    />
  )
}
