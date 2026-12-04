// ---------------------------------------------------------------------------
// Chart colours for the account dashboard.
//
// The system palette is dark blue, dark green and white. Those two hexes are
// right for chrome — a sidebar, a button — but they are NOT usable as chart
// marks: #123A6B sits below the lightness band and below the chroma floor on a
// light surface, so it reads as grey next to a fill. Charts therefore use steps
// from the same two hues, chosen to pass, rather than the chrome values.
//
// SERIES is the only genuinely categorical pair in the dashboard — "my activity"
// against "my institution's". Validated with the dataviz palette checker in both
// modes: lightness band, chroma floor, CVD separation (deutan ΔE 15.4),
// normal-vision floor (16.6) and contrast vs surface all pass, light and dark.
// One pair serves both themes, so the two charts do not change identity when the
// operator flips the theme.
//
// Everything else is not categorical and must not be coloured as if it were:
//
//   * Case status, suspect status and institution share — these are magnitudes.
//     They use RAMP, one hue light→dark, applied in descending order of value.
//     Giving each status its own hue would imply the statuses are unrelated
//     kinds rather than parts of one total.
//   * Alert severity is STATE, so it uses the reserved status colours. Those are
//     never reused as "series 4" anywhere, which is what keeps a red slice
//     meaning "critical" and nothing else.
// ---------------------------------------------------------------------------

/** The two-series pair. Green is always the operator's own figure. */
export const SERIES = {
  mine: '#17805a',
  institution: '#2d6cb0',
} as const

/**
 * Sequential brand-blue ramp, light → dark.
 *
 * Read positionally: index 0 is the smallest slice, the last index the largest,
 * after the data is sorted descending. Seven steps because no breakdown on this
 * dashboard has more categories than that; an eighth would be folded into
 * "Other" rather than given a new colour.
 */
export const RAMP = [
  '#cddceb', '#a8c1dc', '#7fa3c9', '#5885b4', '#3a6ba3', '#27548a', '#17406e',
] as const

/**
 * Assign ramp steps to slices ordered largest-first.
 *
 * The darkest step goes to the biggest slice, and the ramp is walked from its
 * dark end so a two-slice chart uses the two darkest steps rather than the two
 * palest — a pie of near-invisible tints reads as a rendering fault.
 */
export function rampFor(count: number): string[] {
  const n = Math.min(count, RAMP.length)
  const steps = RAMP.slice(RAMP.length - n).reverse()
  // Anything past the ramp repeats its palest step; callers should fold the tail
  // into "Other" before it gets here.
  return Array.from({ length: count }, (_, i) => steps[i] ?? RAMP[0])
}

/**
 * A three-slot categorical set, for the one chart that stacks genuinely different
 * kinds of record together (suspects / cases / warrants, per institution).
 *
 * Those three are identities, not magnitudes — a suspect is not "more" than a
 * case — so they must not take RAMP steps, which would imply an ordering that
 * does not exist. Slots are assigned in this fixed order and never cycled.
 *
 * Blue and green are the SERIES pair unchanged, so an operator who has learnt
 * them elsewhere on the dashboard does not have to re-learn them here. Violet is
 * the third because the remaining warm hues are reserved: amber and red are
 * severity, and a warrant bar in amber would read as a warning.
 *
 * Validated with the dataviz checker in BOTH modes at this exact order — the
 * order is the CVD-safety mechanism, so re-ordering these three means
 * re-validating them. Worst adjacent pair is green↔blue at deutan ΔE 15.4,
 * normal-vision ΔE 16.6; lightness band, chroma floor and contrast all pass on
 * the light surface and on slate-900.
 */
export const CATEGORICAL = ['#2d6cb0', '#17805a', '#7c5cbf'] as const

/** Reserved state colours. Never used for anything but severity. */
export const SEVERITY: Record<string, string> = {
  CRITICAL: '#DC2626',
  HIGH: '#D97706',
  MEDIUM: '#CA8A04',
  LOW: '#64748B',
}

export function severityColor(name: string): string {
  return SEVERITY[name?.toUpperCase()] ?? SEVERITY.LOW
}
