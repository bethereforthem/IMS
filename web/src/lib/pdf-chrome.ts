'use client'

// ---------------------------------------------------------------------------
// The classification chrome carried by every downloadable PDF.
//
// One module rather than three copies. The marking on an official document is
// the last thing that should be allowed to drift between exports, and three
// separate string literals in three files is precisely how "the custody record
// says CONFIDENTIAL, the investigation report says RESTRICTED" happens.
//
// Every page is marked, head and foot, page 1 included. A marking that only
// starts on page 2 is not a marking — and a single sheet that has come away
// from the file is the case the marking exists for.
// ---------------------------------------------------------------------------

/**
 * The marking.
 *
 * Deliberately one constant and not a parameter. These documents each carry
 * their own classification in the body — a case's clearance level, a report's
 * classification field — and this banner is a fixed house marking applied to
 * the export regardless. If that should ever become per-document, this is the
 * single place it changes: give the builders below a `text` argument and pass
 * the record's own level, with this as the fallback.
 */
export const CLASSIFICATION = 'RESTRICTED'

/**
 * 12pt, as specified.
 *
 * Note this is larger than any body text in any of the three documents (which
 * run 7.5–10pt), which is the intent: the banner should be the first thing read
 * on a page and the thing still legible on a poor photocopy. It also means the
 * banner costs real vertical space — see BAND, and the page margins in each
 * generator, which were raised to pay for it.
 */
export const SIZE = 12

/**
 * Vertical space one banner occupies: the 12pt line plus its breathing room.
 *
 * Page margins must reserve this on top of whatever the running head and foot
 * already needed. Under-reserve and pdfmake silently overlaps the banner with
 * body text — it does not grow the margin to fit.
 */
export const BAND = 24

/**
 * @param font the face resolved by getPdfMake — Tahoma, or Roboto if the Tahoma
 *   files could not be fetched. Passed explicitly rather than inherited from
 *   `defaultStyle`, so a caller that forgot to set the document font cannot end
 *   up with a banner in a different face from the body around it.
 * @param margin pdfmake's [left, top, right, bottom]. The left/right values
 *   carry the page gutter, since header and footer content sits outside
 *   pageMargins and is not indented for you.
 */
function banner(font: string, margin: [number, number, number, number]) {
  return {
    text: CLASSIFICATION,
    font,
    fontSize: SIZE,
    bold: true,
    alignment: 'center' as const,
    // Letter-spacing is what makes a short all-caps word read as a stamp rather
    // than as a heading that happens to be shouting.
    characterSpacing: 2,
    color: '#000000',
    margin,
  }
}

/** The banner as it sits at the top of a page — above any running head. */
export function headBanner(font: string) {
  return banner(font, [40, 14, 40, 0])
}

/** The banner as it sits at the foot of a page — below any running foot. */
export function footBanner(font: string) {
  return banner(font, [40, 6, 40, 0])
}
