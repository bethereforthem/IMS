'use client'

import type {
  GraphNode, GraphEdge, GeoPoint, TimelineEvent, Correlation, Provenance,
} from '@/lib/intel-client'
import { ENTITY_LABEL, GEO_KIND_LABEL, shortDate, dateTime, prettyKey } from '@/lib/intel-client'

// ---------------------------------------------------------------------------
// Intelligence Report PDF (spec §15, §16, §17).
//
// Uses the same pdfmake 0.3 + Tahoma bootstrap as the investigation-report
// export, so intelligence products come out of the printer looking like the
// rest of the system's paperwork.
//
// The section order is fixed by the spec and every section is emitted even when
// empty — an intelligence report with a silently missing "Pattern findings"
// heading reads as though no patterns were checked for, which is a different
// claim from "none were found".
//
// The report never blurs confidence. Direct relationships, inferred
// relationships and the investigator's own assessment are typographically and
// verbally distinct throughout.
// ---------------------------------------------------------------------------

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Obj = Record<string, any>

export interface IntelReportInput {
  report_number: string
  classification: string
  case_reference?: string | null
  created_at: string

  investigator: {
    full_name: string
    badge_number: string
    rank?: string | null
    institution: string
    telephone?: string | null
  }

  subject: GraphNode
  nodes: GraphNode[]
  edges: GraphEdge[]
  geo: GeoPoint[]
  timeline: TimelineEvent[]
  correlations: Correlation[]

  assessment?: string | null
  conclusion?: string | null
  recommendations?: string | null

  /** Data-URL exports of the graph and map views. */
  graph_image?: string | null
  map_image?: string | null
  signature?: string | null

  restricted_count?: number
  filters?: Record<string, string>
  depth?: number
}

const NAVY = '#0f172a'
const TEAL = '#0e7490'
const MUTED = '#64748b'
const RULE = '#cbd5e1'

/** Teal tab + ink heading: the intelligence product's own section style. */
function sectionHeading(text: string): Obj {
  return {
    margin: [0, 14, 0, 5],
    columns: [
      { width: 4, canvas: [{ type: 'rect', x: 0, y: 1, w: 4, h: 12, color: TEAL }] },
      { width: '*', text: text.toUpperCase(), style: 'section', margin: [6, 0, 0, 0] },
    ],
  }
}

function keyValueTable(rows: [string, string][]): Obj {
  if (rows.length === 0) {
    return { text: 'No information recorded.', style: 'muted', margin: [0, 0, 0, 4] }
  }
  return {
    table: {
      widths: [150, '*'],
      body: rows.map(([k, v]) => [
        { text: k, style: 'label' },
        { text: v || '—', style: 'value' },
      ]),
    },
    layout: {
      hLineWidth: (i: number, node: Obj) => (i === 0 || i === node.table.body.length ? 0 : 0.4),
      vLineWidth: () => 0,
      hLineColor: () => '#e2e8f0',
      paddingTop: () => 3,
      paddingBottom: () => 3,
      paddingLeft: () => 0,
    },
    margin: [0, 0, 0, 4],
  }
}

function dataTable(headers: string[], rows: string[][], widths?: (string | number)[]): Obj {
  if (rows.length === 0) {
    return { text: 'None recorded.', style: 'muted', margin: [0, 0, 0, 6] }
  }
  return {
    table: {
      headerRows: 1,
      widths: widths ?? headers.map(() => '*'),
      body: [
        headers.map(h => ({ text: h, style: 'th' })),
        ...rows.map(r => r.map(c => ({ text: c || '—', style: 'td' }))),
      ],
    },
    layout: {
      hLineWidth: () => 0.4,
      vLineWidth: () => 0,
      hLineColor: () => '#e2e8f0',
      paddingTop: () => 3,
      paddingBottom: () => 3,
      paddingLeft: () => 3,
      paddingRight: () => 3,
      fillColor: (rowIndex: number) => (rowIndex === 0 ? '#f1f5f9' : null),
    },
    margin: [0, 0, 0, 6],
  }
}

function sourceLine(p: Provenance): string {
  return [
    p.record_type,
    p.source_institution,
    p.reference,
    p.occurred_at ? `event ${shortDate(p.occurred_at)}` : null,
    p.recorded_at ? `recorded ${shortDate(p.recorded_at)}` : null,
  ].filter(Boolean).join(' · ')
}

/** Group nodes by type for the "Associated Entities" section. */
function groupNodes(nodes: GraphNode[], subjectId: string): Map<string, GraphNode[]> {
  const map = new Map<string, GraphNode[]>()
  for (const n of nodes) {
    if (n.id === subjectId) continue
    const list = map.get(n.type)
    if (list) list.push(n)
    else map.set(n.type, [n])
  }
  return map
}

export async function generateIntelReportPdf(input: IntelReportInput): Promise<void> {
  const { getPdfMake } = await import('./pdf-fonts')
  const { pdfMake, font } = await getPdfMake()
  const pdfChrome = await import('./pdf-chrome')
  const sec = await import('./pdf-security')

  const subject = input.subject
  const seal = await sec.sealDocument({
    docType: 'INTEL_REPORT',
    reference: input.report_number,
    classification: input.classification,
    content: input,
  })
  const grouped = groupNodes(input.nodes, subject.id)
  const direct = input.edges.filter(e => e.confidence === 'DIRECT')
  const inferred = input.edges.filter(e => e.confidence === 'INFERRED')
  const nodeLabel = (id: string) => input.nodes.find(n => n.id === id)?.label ?? id

  const content: Obj[] = []

  // ── 1. Report information ────────────────────────────────────────────────
  // Cover — a dark analytical masthead, then this document's own guilloché
  // band and the verification panel.
  content.push(
    {
      table: {
        widths: ['*', 'auto'],
        body: [[
          {
            stack: [
              { text: 'REPUBLIC OF RWANDA', fontSize: 8, bold: true, color: '#94a3b8', characterSpacing: 2.5 },
              { text: 'INTELLIGENCE MANAGEMENT SYSTEM', fontSize: 8, color: '#67e8f9', characterSpacing: 1.5, margin: [0, 2, 0, 8] },
              { text: 'INTELLIGENCE REPORT', fontSize: 22, bold: true, color: '#ffffff', characterSpacing: 1 },
              { canvas: [{ type: 'rect', x: 0, y: 0, w: 70, h: 3, color: TEAL }], margin: [0, 6, 0, 6] },
              { text: `${subject.label} · ${ENTITY_LABEL[subject.type] ?? subject.type}`, fontSize: 10, color: '#e2e8f0' },
            ],
          },
          {
            stack: [
              { text: 'REPORT NO.', fontSize: 7, bold: true, color: '#94a3b8', alignment: 'right', characterSpacing: 1.5 },
              { text: input.report_number, fontSize: 12, bold: true, color: '#ffffff', alignment: 'right', margin: [0, 2, 0, 10] },
              {
                table: { body: [[{ text: input.classification.replace(/_/g, ' '), fontSize: 9, bold: true, color: '#ffffff', fillColor: '#b91c1c', characterSpacing: 1.5 }]] },
                layout: { hLineWidth: () => 0, vLineWidth: () => 0, paddingLeft: () => 8, paddingRight: () => 8, paddingTop: () => 3, paddingBottom: () => 3 },
                alignment: 'right',
              },
              { text: dateTime(input.created_at), fontSize: 8, color: '#94a3b8', alignment: 'right', margin: [0, 8, 0, 0] },
            ],
          },
        ]],
      },
      layout: {
        hLineWidth: () => 0, vLineWidth: () => 0,
        fillColor: () => NAVY,
        paddingLeft: () => 18, paddingRight: () => 18, paddingTop: () => 16, paddingBottom: () => 16,
      },
    },
    { ...sec.guillocheBand(seal, 515, 22), margin: [0, 0, 0, 10] },
    sec.verificationPanel(seal, font),
    sectionHeading('1. Report information'),
    keyValueTable([
      ['Report number', input.report_number],
      ['Date generated', dateTime(input.created_at)],
      ['Classification', input.classification.replace(/_/g, ' ')],
      ['Investigator', input.investigator.full_name],
      ['Rank / role', input.investigator.rank ?? '—'],
      ['Badge number', input.investigator.badge_number],
      ['Institution', input.investigator.institution],
      ['Telephone', input.investigator.telephone ?? '—'],
      ['Case reference', input.case_reference ?? '—'],
      ['Search subject', `${subject.label} (${ENTITY_LABEL[subject.type]})`],
      ['Analysis depth', `${input.depth ?? 2} relationship hop(s)`],
    ]),
  )

  if (input.filters && Object.keys(input.filters).length > 0) {
    content.push({
      text: `Filters applied: ${Object.entries(input.filters).map(([k, v]) => `${prettyKey(k)} = ${v}`).join('; ')}`,
      style: 'muted',
      margin: [0, 0, 0, 4],
    })
  }

  if (input.restricted_count && input.restricted_count > 0) {
    content.push({
      text: `Note: ${input.restricted_count} related record(s) exist that this investigator is not authorised to read. ` +
            'They are counted in this report but their content is withheld, and they were excluded from the pattern analysis.',
      style: 'warning',
      margin: [0, 4, 0, 0],
    })
  }

  // ── 2. Subject profile ───────────────────────────────────────────────────
  content.push(sectionHeading('2. Subject profile'))
  content.push(keyValueTable(
    Object.entries(subject.properties)
      .filter(([, v]) => v !== null && v !== '' && v !== undefined)
      .map(([k, v]) => [prettyKey(k), String(v)] as [string, string])
  ))
  content.push({
    text: `Recorded by: ${subject.institutions.join(', ') || 'not recorded'}. ` +
          `First recorded ${shortDate(subject.first_seen)}, last updated ${shortDate(subject.last_seen)}.`,
    style: 'muted',
  })

  // ── 3. Associated entities ───────────────────────────────────────────────
  content.push(sectionHeading('3. Associated entities'))
  if (grouped.size === 0) {
    content.push({ text: 'No associated entities were found at this analysis depth.', style: 'muted' })
  }
  for (const [type, list] of [...grouped.entries()].sort((a, b) => b[1].length - a[1].length)) {
    content.push({
      text: `${ENTITY_LABEL[type as keyof typeof ENTITY_LABEL] ?? type} (${list.length})`,
      style: 'subsection',
      margin: [0, 6, 0, 3],
    })
    content.push(dataTable(
      ['Entity', 'Detail', 'Institution', 'Access'],
      list.slice(0, 60).map(n => [
        n.label,
        n.sublabel ?? '',
        n.institutions.join(', '),
        n.restricted ? 'RESTRICTED' : (n.classification ?? 'UNCLASSIFIED').replace(/_/g, ' '),
      ]),
      ['*', 140, 70, 70],
    ))
    if (list.length > 60) {
      content.push({ text: `+ ${list.length - 60} further entities not listed.`, style: 'muted' })
    }
  }

  // ── 4. Relationship analysis ─────────────────────────────────────────────
  content.push(sectionHeading('4. Relationship analysis'))
  content.push({
    text: 'Relationships are classified as DIRECT where a source record states the link explicitly, ' +
          'or POTENTIAL / INFERRED where two records share an identifier or a name and the system ' +
          'believes — but has not confirmed — that they refer to the same entity. An inferred ' +
          'relationship is an investigative lead and must be verified before it is relied upon.',
    style: 'note',
    margin: [0, 0, 0, 6],
  })

  content.push({ text: `Direct relationships (${direct.length})`, style: 'subsection', margin: [0, 4, 0, 3] })
  content.push(dataTable(
    ['From', 'Relationship', 'To', 'Basis and source'],
    direct.slice(0, 80).map(e => [
      nodeLabel(e.source), e.label, nodeLabel(e.target),
      `${e.basis}\n${sourceLine(e.provenance)}`,
    ]),
    [100, 70, 100, '*'],
  ))

  content.push({ text: `Potential / inferred relationships (${inferred.length})`, style: 'subsection', margin: [0, 6, 0, 3] })
  content.push(dataTable(
    ['From', 'Relationship', 'To', 'Why it is only inferred'],
    inferred.slice(0, 80).map(e => [
      nodeLabel(e.source), e.label, nodeLabel(e.target),
      `${e.basis}\n${sourceLine(e.provenance)}`,
    ]),
    [100, 70, 100, '*'],
  ))

  if (input.graph_image) {
    content.push({ text: 'Relationship graph', style: 'subsection', margin: [0, 8, 0, 3] })
    content.push({ image: input.graph_image, width: 515, margin: [0, 0, 0, 4] })
    content.push({
      text: `Graph as analysed on ${dateTime(input.created_at)} by ${input.investigator.full_name} ` +
            `(${input.investigator.badge_number}). Solid lines: direct relationships. ` +
            'Dashed lines: potential / inferred relationships.',
      style: 'caption',
    })
  }

  // ── 5. Timeline ──────────────────────────────────────────────────────────
  content.push(sectionHeading('5. Chronological timeline'))
  content.push(dataTable(
    ['Date', 'Event', 'Institution', 'Confidence', 'Source record'],
    input.timeline.slice(0, 150).map(t => [
      t.at.slice(0, 10),
      `${t.title}${t.detail ? `\n${t.detail.slice(0, 160)}` : ''}`,
      t.institution ?? '',
      t.confidence === 'DIRECT' ? 'Confirmed' : 'Inferred',
      sourceLine(t.provenance),
    ]),
    [55, '*', 55, 55, 130],
  ))

  // ── 6. Geographic analysis ───────────────────────────────────────────────
  content.push(sectionHeading('6. Geographic analysis'))
  if (input.map_image) {
    content.push({ image: input.map_image, width: 515, margin: [0, 0, 0, 4] })
  }
  content.push(dataTable(
    ['Location type', 'Description', 'Coordinates', 'Administrative area', 'Date'],
    input.geo.slice(0, 80).map(g => [
      GEO_KIND_LABEL[g.kind] ?? g.kind,
      g.label,
      `${g.lat.toFixed(5)}, ${g.lng.toFixed(5)}`,
      [g.village, g.cell, g.sector, g.district, g.province].filter(Boolean).join(', '),
      shortDate(g.occurred_at),
    ]),
    [70, '*', 85, 110, 55],
  ))

  // ── 7. Pattern / correlation findings ────────────────────────────────────
  content.push(sectionHeading('7. Pattern and correlation findings'))
  content.push({
    text: 'The findings below describe patterns in how records were filed across institutions. ' +
          'They are analytical observations, not evidence of wrongdoing, and each has ordinary ' +
          'explanations that must be excluded before any investigative weight is placed on it.',
    style: 'note',
    margin: [0, 0, 0, 6],
  })
  if (input.correlations.length === 0) {
    content.push({ text: 'No cross-record patterns were detected at this analysis depth.', style: 'muted' })
  }
  for (const c of input.correlations) {
    content.push({
      text: [
        { text: `[${c.strength}] `, bold: true },
        { text: c.headline, bold: true },
      ],
      style: 'value',
      margin: [0, 5, 0, 2],
    })
    content.push({ text: c.detail, style: 'note', margin: [0, 0, 0, 2] })
    if (c.provenance.length) {
      content.push({
        text: `Sources: ${c.provenance.map(sourceLine).join(' | ')}`,
        style: 'caption',
        margin: [0, 0, 0, 2],
      })
    }
  }

  // ── 8. Source records ────────────────────────────────────────────────────
  content.push(sectionHeading('8. Source records'))
  content.push({
    text: 'Every finding in this report traces to one of the records below. The intelligence ' +
          'layer holds no data of its own — it reads these records and was not permitted to ' +
          'alter any of them.',
    style: 'note',
    margin: [0, 0, 0, 6],
  })
  const sources = new Map<string, Provenance>()
  for (const n of input.nodes) for (const p of n.provenance) sources.set(`${p.source_table}:${p.source_id}:${p.record_type}`, p)
  for (const e of input.edges) sources.set(`${e.provenance.source_table}:${e.provenance.source_id}:${e.provenance.record_type}`, e.provenance)
  content.push(dataTable(
    ['Record type', 'Institution', 'Reference', 'Classification', 'Recorded'],
    [...sources.values()].slice(0, 120).map(p => [
      p.record_type,
      p.source_institution ?? '',
      p.reference ?? '',
      (p.classification ?? '').replace(/_/g, ' '),
      shortDate(p.recorded_at ?? p.occurred_at),
    ]),
    ['*', 60, 110, 75, 60],
  ))

  // ── 9. Investigator assessment ───────────────────────────────────────────
  content.push(sectionHeading('9. Investigator assessment'))
  content.push({
    text: input.assessment?.trim() || 'No assessment was recorded by the investigator.',
    style: input.assessment?.trim() ? 'value' : 'muted',
    margin: [0, 0, 0, 4],
  })

  // ── 10. Conclusion and recommended actions ───────────────────────────────
  content.push(sectionHeading('10. Conclusion and recommended next actions'))
  content.push({
    text: input.conclusion?.trim() || 'No conclusion was recorded by the investigator.',
    style: input.conclusion?.trim() ? 'value' : 'muted',
    margin: [0, 0, 0, 6],
  })
  content.push({ text: 'Recommended investigative actions', style: 'subsection', margin: [0, 0, 0, 3] })
  content.push({
    text: input.recommendations?.trim() || 'No recommendations were recorded by the investigator.',
    style: input.recommendations?.trim() ? 'value' : 'muted',
  })

  // ── 11. Investigator authentication ──────────────────────────────────────
  content.push(sectionHeading('11. Investigator authentication'))
  const now = new Date(input.created_at)
  content.push({
    columns: [
      {
        width: '*',
        stack: [
          keyValueTable([
            ['Name', input.investigator.full_name],
            ['Rank / role', input.investigator.rank ?? '—'],
            ['Badge number', input.investigator.badge_number],
            ['Institution', input.investigator.institution],
            ['Telephone', input.investigator.telephone ?? '—'],
            ['Date', now.toISOString().slice(0, 10)],
            ['Time', now.toISOString().slice(11, 19) + ' UTC'],
          ]),
        ],
      },
      sec.compactSeal(seal),
      {
        width: 190,
        stack: [
          { text: 'Signature', style: 'label', margin: [0, 0, 0, 3] },
          input.signature
            ? { image: input.signature, width: 175, height: 65, fit: [175, 65] }
            : {
                canvas: [{ type: 'rect', x: 0, y: 0, w: 175, h: 65, lineWidth: 0.7, lineColor: RULE }],
              },
          {
            text: input.signature ? 'Signed electronically' : 'Signature not captured',
            style: 'caption',
            margin: [0, 3, 0, 0],
          },
        ],
      },
    ],
    columnGap: 16,
  })

  const docDef: Obj = {
    pageSize: 'A4',
    // See report-pdf: the top margin buys room for the classification banner.
    pageMargins: [40, 62 + pdfChrome.BAND, 40, 52],
    defaultStyle: { font, fontSize: 9, color: NAVY, lineHeight: 1.25 },
    info: {
      title: `Intelligence Report ${input.report_number}`,
      author: input.investigator.full_name,
      subject: `Intelligence analysis — ${subject.label}`,
      keywords: seal.registered ? `verification ${seal.code} ${seal.hash}` : `unregistered ${seal.hash}`,
    },
    background: sec.pageBackground(seal),
    watermark: sec.watermark(seal, font),
    // The running head used to end in this report's own classification field.
    // The banner states the marking now, and two different words in the same
    // strip — "RESTRICTED" beside "SECRET" — would be worse than either. The
    // report's declared classification is untouched where it carries weight:
    // the cover block and the metadata table both still show it.
    header: () => ({
      stack: [
        pdfChrome.headBanner(font),
        {
          margin: [40, 8, 40, 0],
          text: `SENTINEL INTELLIGENCE REPORT · ${input.report_number}`,
          style: 'runningHead',
        },
      ],
    }),
    footer: (currentPage: number, pageCount: number) => ({
      stack: [
        {
          margin: [40, 8, 40, 0],
          columns: [
            {
              text: `${input.investigator.full_name} · ${input.investigator.badge_number} · ${input.investigator.institution}`,
              style: 'runningFoot',
            },
            { text: sec.footerVerifyLine(seal), style: 'runningFoot', bold: true, color: seal.registered ? TEAL : '#b91c1c', alignment: 'center', width: 'auto' },
            { text: `Page ${currentPage} of ${pageCount}`, style: 'runningFoot', alignment: 'right' },
          ],
        },
        pdfChrome.footBanner(font),
      ],
    }),
    content,
    styles: {
      org: { fontSize: 9, bold: true, color: MUTED, characterSpacing: 1.5 },
      org2: { fontSize: 8, color: MUTED, characterSpacing: 1 },
      title: { fontSize: 17, bold: true },
      classification: { fontSize: 10, bold: true, color: '#b91c1c', characterSpacing: 2 },
      section: { fontSize: 10.5, bold: true, color: NAVY, characterSpacing: 0.8 },
      subsection: { fontSize: 9.5, bold: true, color: '#334155' },
      label: { fontSize: 8, bold: true, color: MUTED },
      value: { fontSize: 9, color: NAVY },
      th: { fontSize: 8, bold: true, color: NAVY },
      td: { fontSize: 8, color: '#1e293b' },
      muted: { fontSize: 8.5, italics: true, color: MUTED },
      note: { fontSize: 8, color: '#475569', lineHeight: 1.3 },
      caption: { fontSize: 7.5, color: MUTED, italics: true },
      warning: { fontSize: 8.5, color: '#b45309', bold: true },
      runningHead: { fontSize: 7, color: MUTED },
      runningFoot: { fontSize: 7, color: MUTED },
    },
  }

  const safeName = `${input.report_number}-${subject.label}`
    .replace(/[^a-zA-Z0-9\-_ ]/g, '')
    .trim()
    .replace(/\s+/g, '-')
    .slice(0, 90)

  // pdfmake 0.3: download() returns a promise; the 0.2 callback form is gone.
  await pdfMake.createPdf(docDef).download(`${safeName || 'intelligence-report'}.pdf`)
}
