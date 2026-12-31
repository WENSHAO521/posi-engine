/**
 * compare.mjs — PQF 1.0 scores beside PQF 2.0 shadow outcomes. Pure.
 */
import { CRITERIA, PQF2_VERSION } from './criteria.mjs'
import { pqf2Outcome } from './status.mjs'
import { getPQFStatus } from '../evaluation.mjs'

const MANDATORY = CRITERIA.filter(c => c.class === 'mandatory').map(c => c.id)
/** A stricter set to test the choice with: every item the Principles word as an unconditional "must". */
export const EVERY_MUST = CRITERIA.filter(c => c.class !== 'critical' && c.principles === 'must').map(c => c.id)

const MIN_GROUP = 5

const mean = xs => (xs.length ? Math.round((xs.reduce((a, b) => a + b, 0) / xs.length) * 10) / 10 : null)
const tally = xs => xs.reduce((o, x) => ({ ...o, [x]: (o[x] ?? 0) + 1 }), {})

/** Spearman's rank correlation with average ranks for ties; null when either side does not vary. */
export function spearman(xs, ys) {
  const ranks = v => { const s = [...v].sort((a, b) => a - b); return v.map(x => (s.indexOf(x) + s.lastIndexOf(x)) / 2) }
  const a = ranks(xs), b = ranks(ys), ma = a.reduce((s, x) => s + x, 0) / a.length, mb = b.reduce((s, x) => s + x, 0) / b.length
  let ab = 0, aa = 0, bb = 0
  a.forEach((x, i) => { ab += (x - ma) * (b[i] - mb); aa += (x - ma) ** 2; bb += (b[i] - mb) ** 2 })
  return aa && bb ? Math.round((ab / Math.sqrt(aa * bb)) * 1000) / 1000 : null
}

const v1Score = j => j.pqf1_auto?.total ?? (typeof j.pqf === 'number' ? j.pqf : j.pqf?.total ?? null)

function describe(rows) {
  const read = rows.filter(r => r.readable), scored = rows.filter(r => r.v1 != null)
  return {
    journals: rows.length,
    pqf1: { scored: scored.length, mean: mean(scored.map(r => r.v1)), status: tally(scored.map(r => getPQFStatus(r.v1))) },
    pqf2: { site_read: read.length, outcome: tally(rows.map(r => r.outcome)), outcome_site_read: tally(read.map(r => r.outcome)) },
  }
}

/** @param {object[]} journals - with pqf1_auto.total or pqf  @param {object[]} results - lines of pqf2-shadow.mjs */
export function compareRuns(journals, results) {
  const by = new Map(journals.map(j => [j.posi_id, j]))
  const unknown = results.filter(r => !by.has(r.posi_id))
  if (unknown.length) throw new Error(`${unknown.length} results are not in the journal list, first ${unknown[0].posi_id}`)
  if (new Set(results.map(r => r.posi_id)).size !== results.length) throw new Error('a journal has two results')
  const rows = results.map(r => {
    const j = by.get(r.posi_id)
    const status = Object.fromEntries(r.criteria.map(c => [c.criterion_id, c.status]))
    return { j, v1: v1Score(j), outcome: r.outcome.status, readable: r.site.readable, blocked: r.site.blocked_reason, verified: r.criteria.filter(c => c.status === 'verified').length, status, criteria: r.criteria, strict: pqf2Outcome(r.criteria, EVERY_MUST).status }
  })
  // Groups of one or two would show a single journal's result.
  const groups = key => {
    const sizes = tally(rows.map(r => key(r.j)))
    const name = r => (sizes[key(r.j)] < MIN_GROUP ? `groups under ${MIN_GROUP} journals` : key(r.j))
    return Object.fromEntries([...new Set(rows.map(name))].sort().map(g => [g, describe(rows.filter(r => name(r) === g))]))
  }
  const read = rows.filter(r => r.readable), both = read.filter(r => r.v1 != null)
  const cross = {}
  for (const r of both) { const k = getPQFStatus(r.v1); (cross[k] ??= {})[r.outcome] = (cross[k][r.outcome] ?? 0) + 1 }
  const size = j => (j.article_count == null ? 'unknown' : j.article_count < 100 ? 'under 100 articles' : j.article_count < 1000 ? '100 to 999 articles' : '1000 articles or more')
  return {
    methodology_version: PQF2_VERSION, official: false,
    all: describe(rows),
    site_not_read: tally(rows.filter(r => r.blocked).map(r => r.blocked)),
    pqf1_status_against_pqf2_outcome: cross,
    pqf1_mean_by_pqf2_outcome: Object.fromEntries([...new Set(both.map(r => r.outcome))].sort().map(o => [o, mean(both.filter(r => r.outcome === o).map(r => r.v1))])),
    rank_correlation_pqf1_score_with_verified_criteria: { journals: both.length, spearman: both.length > 2 ? spearman(both.map(r => r.v1), both.map(r => r.verified)) : null },
    criteria: Object.fromEntries(CRITERIA.filter(c => c.class !== 'critical').map(c => [c.id, { class: c.class, ...tally(read.map(r => r.status[c.id])) }])),
    pending_reasons_mandatory: tally(read.flatMap(r => r.criteria.filter(c => MANDATORY.includes(c.criterion_id) && c.status === 'pending_verification').map(c => c.reason))),
    mandatory_set_sensitivity: { chosen: { criteria: MANDATORY, outcome: tally(read.map(r => r.outcome)) }, every_must: { criteria: EVERY_MUST, outcome: tally(read.map(r => r.strict)) } },
    by_language: groups(j => j.language ?? (j.languages ?? []).join('; ') ?? 'unknown'),
    by_doaj: groups(j => j.doaj_status ?? 'unknown'),
    by_size: groups(size),
  }
}
