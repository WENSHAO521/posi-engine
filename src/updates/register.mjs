/**
 * The register of updates to works: what several sources say about one work becomes one record with its evidence.
 * Pure functions, no I/O.
 *   record { posi_work_id, ids, status, taken_back_on, taken_back_precision, certainty, updates, first_observed_at }
 *   update { kind, date, date_precision, notices, sources, evidence, still_reported }
 */
import { WorkRegistry, workKeys } from '../identity/work-identifiers.mjs'
import { TAKEN_BACK } from './kinds.mjs'

/** Whose date is taken first. Measured on works dated by several sources: see the specification, § 4. */
export const DATE_ORDER = Object.freeze(['retraction_watch', 'pubmed', 'crossref'])
const PRECISION = { day: 3, month: 2, year: 1 }
const takenBack = kind => TAKEN_BACK.includes(kind)
const text = (a, b) => (a < b ? -1 : a > b ? 1 : 0)
/** One order whatever the order of the input, so that a rerun gives the same register. */
const inOrder = events => events.map(e => [DATE_ORDER.indexOf(e.source), `${e.source}|${e.record}|${e.kind}|${workKeys(e.work).join(',')}`, e.date ?? '', e])
  .sort((a, b) => a[0] - b[0] || text(a[1], b[1]) || text(a[2], b[2])).map(x => x[3])

/** The first day a date can mean: what is known to a month or a year starts with it. */
export const firstDay = date => (date ? `${date}-01-01`.slice(0, 10) : null)

/** The date of an update: the first source in DATE_ORDER with a full date, else the most exact one there is. */
export function chooseDate(evidence) {
  const dated = evidence.filter(e => e.date)
  const best = Math.max(0, ...dated.map(e => PRECISION[e.date_precision]))
  const pick = dated.filter(e => PRECISION[e.date_precision] === best)
    .sort((a, b) => DATE_ORDER.indexOf(a.source) - DATE_ORDER.indexOf(b.source) || text(a.date, b.date))[0]
  return { date: pick?.date ?? null, date_precision: pick?.date_precision ?? null }
}

/**
 * Evidence of one work, put together into updates. A work is taken back once however many notices say so, unless it
 * was reinstated in between. Other updates are the same when their notices share an identifier; without a notice,
 * when kind and date are the same. Evidence that a source no longer gives (last seen before `observedAt`) is kept but
 * decides kind, date and sources only when nothing else is left.
 */
export function updatesOf(events, observedAt) {
  const reported = e => e.last_observed_at === observedAt
  const reinstated = events.filter(e => e.kind === 'reinstatement' && e.date && reported(e)).map(e => firstDay(e.date)).sort()
  const groups = []
  for (const e of events) {
    const notices = workKeys(e.notice ?? {})
    const round = takenBack(e.kind) ? reinstated.filter(d => e.date && d <= firstDay(e.date)).length : null
    const mine = groups.filter(g => (round != null ? g.round === round : g.kind === e.kind && (notices.length ? notices.some(k => g.notices.has(k)) : !g.notices.size && g.events[0].date === e.date)))
    const g = mine[0] ?? groups[groups.push({ kind: e.kind, round, events: [], notices: new Set() }) - 1]
    // A notice named by DOI in one source and by PMID in another is one notice once a third names both.
    for (const other of mine.slice(1)) { g.events.push(...other.events); other.notices.forEach(k => g.notices.add(k)); groups.splice(groups.indexOf(other), 1) }
    g.events.push(e)
    for (const k of notices) g.notices.add(k)
  }
  return groups.map(g => {
    const evidence = [...new Map(g.events.map(({ source, record, kind, date, date_precision, first_observed_at, last_observed_at }) => [`${source}|${record}|${kind}`, { source, record, kind, date, date_precision, first_observed_at, last_observed_at }])).values()]
    const still = evidence.filter(reported), telling = still.length ? still : evidence
    const kind = g.round == null ? g.kind : TAKEN_BACK.find(k => telling.some(e => e.kind === k))
    return { kind, ...chooseDate(telling), notices: [...g.notices].sort(), sources: [...new Set(telling.map(e => e.source))].sort(), evidence, still_reported: still.length > 0 }
  }).sort((a, b) => text(a.date ?? '9999', b.date ?? '9999') || text(a.kind, b.kind) || text(a.notices[0] ?? '', b.notices[0] ?? ''))
}

/** What the updates still reported make of the work today. */
export function statusOf(updates) {
  const live = updates.filter(u => u.still_reported !== false)
  // The last one with a date: a mark without a date cannot hide a retraction known to follow a reinstatement.
  const backs = live.filter(u => takenBack(u.kind)), back = backs.filter(u => u.date).at(-1) ?? backs.at(-1)
  const restored = live.filter(u => u.kind === 'reinstatement').at(-1)
  // A reinstatement without a date cannot follow an undated retraction by guesswork; it is a statement that the work stands.
  if (back && !(restored && (!back.date || !restored.date || firstDay(restored.date) >= firstDay(back.date)))) {
    return { status: back.kind === 'retraction' ? 'retracted' : 'withdrawn', taken_back_on: back.date, taken_back_precision: back.date_precision, certainty: back.sources.length > 1 ? 'several_sources' : 'one_source' }
  }
  const has = (...kinds) => live.some(u => kinds.includes(u.kind))
  const status = has('expression_of_concern') ? 'expression_of_concern' : has('superseded') ? 'superseded' : has('correction', 'partial_retraction') ? 'corrected' : 'published'
  return { status, taken_back_on: null, taken_back_precision: null, certainty: null }
}

/**
 * @param {object[]} events - from src/updates/parse.mjs, of one harvest of every source
 * @param {{ observedAt: string, previous?: object[] }} opts - `previous`: the records of the edition before. Nothing in
 *   it is dropped: evidence a source no longer gives stays, with the day it was last seen.
 * @returns {{ records: object[], conflicts: { keys: string[], works: string[] }[], misplaced: object[] }} - `misplaced`: marks a
 *   publisher put on its notice instead of on the work, known because another source says which of the two is the notice
 */
export function buildRegister(events, { observedAt, previous = [] }) {
  const registry = new WorkRegistry()
  const kept = new Map() // id the registry gives -> id the work had before
  const before = [] // [id, evidence] of the edition before
  for (const r of previous) {
    const { posi_work_id: id } = registry.resolve(r.ids)
    if (!id) throw new Error(`${r.posi_work_id}: its identifiers contradict another record of the edition before`)
    if (!kept.has(id)) kept.set(id, r.posi_work_id)
    for (const u of r.updates) for (const e of u.evidence) {
      before.push([id, { ...e, work: r.ids, notice: idsOf(u.notices) }])
    }
  }
  const byWork = new Map()
  const add = (id, e) => { const list = byWork.get(id); if (list) list.push(e); else byWork.set(id, [e]) }
  const noticeDois = new Set(events.map(e => e.notice?.doi).filter(Boolean))
  // The two ends exchanged: the work registered as an update of its notice, which another source has the right way round.
  const pairs = new Set(events.filter(e => e.source !== 'crossref' && e.work.doi && e.notice?.doi).map(e => `${e.work.doi} ${e.notice.doi}`))
  const misplaced = events.filter(e => e.source === 'crossref' && (e.notice ? pairs.has(`${e.notice.doi} ${e.work.doi}`) && !pairs.has(`${e.work.doi} ${e.notice.doi}`) : noticeDois.has(e.work.doi))), skip = new Set(misplaced)
  const current = inOrder(events.filter(e => !skip.has(e))), ids = new Map()
  for (const e of current) {
    let { posi_work_id: id } = registry.resolve(e.work)
    // Two sources that pair the same PMID with different DOIs are in conflict: the DOI decides, and the pair is listed.
    if (!id) id = registry.resolve(e.work.doi ? { doi: e.work.doi } : { pmid: [e.work.pmid].flat()[0] }).posi_work_id
    if (id) ids.set(e, id)
  }
  const key = (id, e) => `${e.source}|${e.record}|${e.kind}|${registry.current(id)}`
  const seen = new Map(before.map(([id, e]) => [key(id, e), e])), now = new Set()
  for (const [e, first] of ids) {
    const k = key(first, e)
    now.add(k)
    add(registry.current(first), { ...e, first_observed_at: seen.get(k)?.first_observed_at ?? observedAt, last_observed_at: observedAt })
  }
  for (const [id, e] of before) if (!now.has(key(id, e))) add(registry.current(id), e)
  // Works that turned out to be one keep the id of the edition before, the surviving entry's own first.
  const earlier = new Map()
  for (const [id, was] of kept) if (registry.current(id) === id || !earlier.has(registry.current(id))) earlier.set(registry.current(id), was)
  const records = []
  for (const [id, list] of byWork) {
    const updates = updatesOf(list, observedAt)
    records.push({
      posi_work_id: earlier.get(id) ?? id, ids: idsOf(registry.identifiers(id)), ...statusOf(updates), updates,
      first_observed_at: updates.flatMap(u => u.evidence.map(e => e.first_observed_at)).sort()[0],
    })
  }
  return { records: records.sort((a, b) => text(a.posi_work_id, b.posi_work_id)), conflicts: registry.conflicts, misplaced }
}

function idsOf(keys) {
  const out = {}
  for (const k of [...keys].sort()) (out[k.slice(0, k.indexOf(':'))] ??= []).push(k.slice(k.indexOf(':') + 1))
  return out
}
