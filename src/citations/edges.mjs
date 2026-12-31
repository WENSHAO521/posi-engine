/**
 * One citation relation per pair of works, however many sources report it: E = union of the sources' edges, each
 * source kept as evidence. Totals from different sources are never added. Pure functions, no I/O.
 */
import { createHash } from 'node:crypto'
import { mintWorkId } from '../identity/work-identifiers.mjs'

export const EDGE_SCHEMA_VERSION = 'EDGE-0.1'
const edgeId = (citing, cited) => `POSI-C-${createHash('sha256').update(`${citing}>${cited}`).digest('hex').slice(0, 20)}`

/**
 * @param {Iterable<{ citing: object, cited: object, source: string, source_record?: string|null, citing_date?: string|null }>} edges
 * @param {import('../identity/work-identifiers.mjs').WorkRegistry} registry
 * @param {{ observedAt: string }} opts
 */
export function uniteEdges(edges, registry, { observedAt }) {
  const read = [...edges]
  // Every record is resolved before any pair is formed: a later record can show that two works are one.
  const ends = read.map(e => [registry.resolve(e.citing).posi_work_id, registry.resolve(e.cited).posi_work_id])
  const united = new Map()
  const dropped = { unresolved: 0, self_loop: 0 }
  read.forEach((e, i) => {
    const [a, b] = ends[i].map(id => id && registry.current(id))
    if (!a || !b) { dropped.unresolved++; return }
    if (a === b) { dropped.self_loop++; return }
    const key = `${a}>${b}`
    const edge = united.get(key) ?? {
      citation_edge_id: edgeId(a, b), citing_work_id: a, cited_work_id: b,
      citing_publication_date: null, source_records: [], first_observed_at: observedAt, last_verified_at: observedAt, verification_status: 'single_source',
      self_citation_status: 'not_checked', retraction_status: 'not_checked', anomaly_status: 'not_checked', schema_version: EDGE_SCHEMA_VERSION,
    }
    edge.citing_publication_date ??= e.citing_date ?? null
    if (!edge.source_records.some(r => r.source === e.source && r.record === (e.source_record ?? null))) edge.source_records.push({ source: e.source, record: e.source_record ?? null })
    if (new Set(edge.source_records.map(r => r.source)).size > 1) edge.verification_status = 'multiple_sources'
    united.set(key, edge)
  })
  return { edges: [...united.values()], reported: read.length, duplicates: read.length - united.size - dropped.unresolved - dropped.self_loop, dropped }
}

/** How many united edges each combination of sources reports, e.g. { opencitations: 3, 'openalex_snapshot+opencitations': 40 }. */
export function sourceOverlap(edges) {
  const out = {}
  for (const e of edges) { const k = [...new Set(e.source_records.map(r => r.source))].sort().join('+'); out[k] = (out[k] ?? 0) + 1 }
  return out
}

/**
 * The full record of one row of the citation graph (GRAPH-0.1). The graph files hold a relation as a few numbers; what
 * is the same for every relation of an edition (sources, dates) is in its graph.json, and is added here.
 * @param {{ citing: number, cited: number, src: number, rec?: boolean }} row
 * @param {{ sources: Record<string, { bit: number, version: string }>, observedAt: string, citing?: object, cited?: object }} edition
 *   - `citing` and `cited`: the works' rows of journal-works, when they are in a journal
 */
export function graphEdgeRecord(row, { sources, observedAt, citing = null, cited = null }) {
  const [a, b] = [row.citing, row.cited].map(w => mintWorkId(`openalex:W${w}`))
  const records = Object.entries(sources).filter(([, s]) => row.src & s.bit).map(([source, s]) => ({ source, record: s.version }))
  return {
    citation_edge_id: edgeId(a, b), citing_work_id: a, cited_work_id: b, citing_openalex: `W${row.citing}`, cited_openalex: `W${row.cited}`,
    citing_publication_date: citing?.d ?? null, cited_publication_date: cited?.d ?? null,
    source_records: records, first_observed_at: observedAt, last_verified_at: observedAt,
    // OpenCitations joins works by identifier; how OpenAlex matched a reference is not stated in its data.
    match_confidence: row.src & (sources.opencitations?.bit ?? 0) ? 'identifier' : 'as_stated_by_source', verification_status: records.length > 1 ? 'multiple_sources' : 'single_source', citation_type: row.rec ? 'record_link' : 'reference_list',
    self_citation_status: citing && cited ? (citing.j === cited.j ? 'journal_self_citation' : 'not_journal_self_citation') : 'not_checked',
    retraction_status: [[citing, 'citing_retracted'], [cited, 'cited_retracted']].filter(([w]) => w?.retracted).map(([, s]) => s).join('+') || (citing && cited ? 'none' : 'not_checked'),
    anomaly_status: 'not_checked', schema_version: EDGE_SCHEMA_VERSION,
  }
}
