/**
 * governance.mjs — the rules of posi-data's GOVERNANCE-1.0.md that a program can check: which journals belong to a
 * related party, whether a method or a result has been reviewed by someone independent, whether the governance files
 * agree with each other and with this engine, and whether a change to published evaluations is on record.
 *
 * Pure functions, no I/O. Used by scripts/validate-against-schema.mjs and scripts/governance/.
 */

export const GOVERNANCE_VERSION = 'GOVERNANCE-1.0'

export const NOT_REVIEWED = 'not_yet_independently_reviewed'
export const REVIEWED = 'independently_reviewed'
export const NOT_CONFIRMED = 'review_not_confirmed'

/** Result layers a review can cover, and the methods whose versions stand behind each. */
export const RESULT_LAYERS = Object.freeze({
  pqf: ['PQF'],
  ajr: ['AJR-E', 'AJR-M'],
  citation_ranking: ['PNCI', 'CITATION-RANK', 'POSI-ZONES'],
})

/** Published Core Collection fields that only a routine run or a recorded decision may change. */
export const WATCHED_FIELDS = Object.freeze([
  'publisher', 'collection_status', 'psc_category', 'psc_confidence', 'pqf', 'metadata_quality_score',
  'transparency_score', 'indexing_readiness', 'early_stage_rating', 'mature_rating',
])

/** The routine runs that publish evaluations, by branch, and the fields each may change. */
export const ROUTINE_RUNS = Object.freeze([
  { branch: /^ajr-rerate\/\d{4}-\d{2}$/, fields: ['early_stage_rating', 'mature_rating'] },
  { branch: /^pqf-review\/\d{4}-\d{2}$/, fields: ['pqf', 'metadata_quality_score', 'transparency_score', 'indexing_readiness'] },
])

/** Published editions and releases: new files may be added, existing ones never change without a decision. */
export const isPublishedEdition = path => /^rankings\/(citation|pcs-q)\/.*-\d{4}\.[a-z.]+$/.test(path) || /^releases\/[^/]+\/manifest\.json$/.test(path) || /^benchmarks\/GB-[^/]+\//.test(path)

const nameKey = s => String(s ?? '').normalize('NFKC').toLowerCase().replace(/[\s.,]+/g, ' ').trim()
/** A record can name several publishers, separated by semicolons. */
const publishersOf = journal => String(journal?.publisher ?? '').split(';').map(nameKey).filter(Boolean)

/** The related party that publishes a journal, or null. */
export function relatedPartyOf(journal, parties) {
  const names = publishersOf(journal)
  return parties.find(p => p.publisher_names.some(n => names.includes(nameKey(n)))) ?? null
}

/** One year after a review was completed. */
export function reviewValidUntil(completed) {
  const d = new Date(`${completed}T00:00:00Z`)
  d.setUTCFullYear(d.getUTCFullYear() + 1)
  return d.toISOString().slice(0, 10)
}

/** 'not_confirmed', or a major finding nobody has answered, does not count as reviewed. */
const passes = r => r.outcome !== 'not_confirmed' && !r.findings.some(f => f.severity === 'major' && !f.response)
const newest = reviews => [...reviews].sort((a, b) => b.completed.localeCompare(a.completed) || b.review_id.localeCompare(a.review_id))[0] ?? null
const sameSet = (a, b) => a.length === b.length && a.every(x => b.includes(x))

/**
 * Review status of every method in force and of the related parties' results. A review counts only for the exact
 * versions it examined, so a new version starts again as not reviewed. valid_until is left to the reader to compare
 * with the current date: this file must not go out of date by itself.
 */
export function reviewStatus({ methods, reviews }) {
  const row = (id, versions, review) => {
    if (!review) return { id, versions, status: NOT_REVIEWED, review_id: null, valid_until: null }
    return { id, versions, status: passes(review) ? REVIEWED : NOT_CONFIRMED, review_id: review.review_id, valid_until: reviewValidUntil(review.completed) }
  }
  const inForce = methods.filter(m => m.status === 'in_force')
  return {
    registry_version: GOVERNANCE_VERSION,
    methods: inForce.map(m => row(m.id, [m.version],
      newest(reviews.filter(r => r.subject.type === 'method' && r.subject.method === m.id && r.subject.version === m.version)))),
    related_party_results: Object.entries(RESULT_LAYERS).map(([layer, ids]) => {
      const versions = ids.map(id => inForce.find(m => m.id === id)?.version).filter(Boolean)
      return row(layer, versions,
        newest(reviews.filter(r => r.subject.type === 'related_party_results' && r.subject.layer === layer && sameSet(r.subject.versions, versions))))
    }),
  }
}

const duplicates = list => [...new Set(list.filter((x, i) => list.indexOf(x) !== i))]

/**
 * Contradictions between the governance files, the Core Collection and this engine; empty when there are none.
 * @param {object} g
 * @param {object[]} g.methods @param {object[]} g.parties @param {object[]} g.decisions @param {object[]} g.reviews
 * @param {object} g.status - review-status.json as committed
 * @param {object[]} g.core - corpus/core-collection.json
 * @param {Map<string,string>|null} [g.engineVersions] - 'module#export' -> value
 */
export function governanceFindings({ methods, parties, decisions, reviews, status, core, engineVersions = null }) {
  const out = []
  const inForce = methods.filter(m => m.status === 'in_force')
  for (const id of duplicates(inForce.map(m => m.id))) out.push(`${id}: two versions in force`)
  for (const v of duplicates(methods.map(m => `${m.id} ${m.version}`))) out.push(`${v}: listed twice`)
  for (const m of inForce) {
    if (!m.stamps.length) out.push(`${m.id}: in force without a stamp`)
    if (!m.engine_constant) out.push(`${m.id}: in force without an engine constant`)
    if (m.previous_versions.includes(m.version)) out.push(`${m.id}: ${m.version} is also listed as a previous version`)
    if (engineVersions && m.engine_constant) {
      const key = `${m.engine_constant.module}#${m.engine_constant.export}`
      const value = engineVersions.get(key)
      // A new version is registered as experimental first, then the engine moves to it, then it is put in force; so
      // the engine may already be on a registered experimental version, but never on an unregistered one.
      const registered = methods.filter(x => x.id === m.id && x.status !== 'retired').map(x => x.version)
      if (!registered.includes(value)) out.push(`${m.id}: posi-engine ${key} says ${value ?? 'nothing'}, which the registry does not have (${registered.join(', ')})`)
    }
  }

  // Every published score names a version the registry knows.
  const known = id => methods.filter(m => m.id === id && m.status !== 'experimental').flatMap(m => [...m.stamps, ...m.previous_versions])
  for (const j of core) {
    for (const [id, stamp] of [['PQF', j.pqf?.version], ['AJR-E', j.early_stage_rating?.version], ['AJR-M', j.mature_rating?.methodology_version]]) {
      if (stamp && !known(id).includes(stamp)) out.push(`${j.posi_id}: ${id} version ${stamp} is not in the methodology registry`)
    }
  }

  const names = parties.flatMap(p => p.publisher_names.map(nameKey))
  for (const n of duplicates(names)) out.push(`related parties: "${n}" is listed twice`)

  const byId = new Map(core.map(j => [j.posi_id, j]))
  const isRelated = id => !!relatedPartyOf(byId.get(id), parties)
  const reviewIds = new Set(reviews.map(r => r.review_id))
  for (const id of duplicates(decisions.map(d => d.decision_id))) out.push(`${id}: used twice`)
  for (const d of decisions) {
    const related = d.journals.some(isRelated)
    // A journal that has left the Core Collection cannot be looked up, so only a "false" that is wrong is an error.
    if (related && !d.related_party) out.push(`${d.decision_id}: concerns a related party's journal but says it does not`)
    if (d.related_party && !d.conflict_handling) out.push(`${d.decision_id}: does not say how the conflict of interest was handled`)
    if (d.independent_review && !reviewIds.has(d.independent_review)) out.push(`${d.decision_id}: ${d.independent_review} does not exist`)
    if (d.decided_by === 'independent_reviewer' && !d.independent_review) out.push(`${d.decision_id}: names no review`)
  }

  for (const id of duplicates(reviews.map(r => r.review_id))) out.push(`${id}: used twice`)
  const decisionIds = new Set(decisions.map(d => d.decision_id))
  for (const r of reviews) {
    const affiliation = nameKey(r.reviewer.affiliation)
    const party = parties.find(p => [p.name, ...p.publisher_names].some(n => affiliation.includes(nameKey(n))))
    if (party) out.push(`${r.review_id}: the reviewer is affiliated with ${party.name}`)
    if (r.outcome === 'confirmed' && r.findings.some(f => f.severity === 'major')) out.push(`${r.review_id}: confirmed with a major finding`)
    const s = r.subject
    if (s.type === 'method' && !methods.some(m => m.id === s.method && (m.version === s.version || m.previous_versions.includes(s.version)))) out.push(`${r.review_id}: ${s.method} ${s.version} is not in the methodology registry`)
    if (s.type === 'decision' && !decisionIds.has(s.decision_id)) out.push(`${r.review_id}: ${s.decision_id} does not exist`)
    if (s.type === 'related_party_results') {
      for (const j of s.journals_checked) if (byId.has(j) && !isRelated(j)) out.push(`${r.review_id}: ${j} is not a related party's journal`)
    }
  }

  if (JSON.stringify(status) !== JSON.stringify(reviewStatus({ methods, reviews }))) {
    out.push('review-status.json does not follow from reviews.jsonl; run scripts/governance/review-status.mjs')
  }
  return out
}

/** Parts of a method that cannot change while its version stays the same. */
const METHOD_RULES = ['formula', 'statistical_window', 'eligible_population', 'missing_data_policy', 'self_citation_policy', 'retraction_policy', 'coverage_requirements', 'publication_rules']

/**
 * Changes to published evaluations that no routine run or recorded decision accounts for.
 * @param {object} c
 * @param {{ core: object[], methods: object[], decisions: string[], reviews: string[] }} c.before - logs as raw lines
 * @param {{ core: object[], methods: object[], decisions: string[], reviews: string[] }} c.after
 * @param {{ status: string, path: string }[]} c.files - changed files, status A, M or D
 * @param {string|null} c.branch - the pull request's branch in this repository; null for a fork
 */
export function unrecordedChanges({ before, after, files, branch }) {
  const out = []
  for (const log of ['decisions', 'reviews']) {
    if (before[log].some((line, i) => after[log][i] !== line)) out.push(`governance/${log}.jsonl is append-only: an existing line was changed or removed`)
  }
  const added = after.decisions.slice(before.decisions.length).map(line => JSON.parse(line))
  const routine = new Set(ROUTINE_RUNS.filter(r => branch && r.branch.test(branch)).flatMap(r => r.fields))
  const decided = (id, field) => added.some(d => d.journals.includes(id) && d.fields.includes(field))
  const allowed = path => added.some(d => d.paths.includes(path))

  const old = new Map(before.core.map(j => [j.posi_id, j]))
  const now = new Map(after.core.map(j => [j.posi_id, j]))
  for (const id of new Set([...old.keys(), ...now.keys()])) {
    if (!old.has(id) || !now.has(id)) {
      if (!decided(id, 'collection_status')) out.push(`${id}: ${now.has(id) ? 'added to' : 'removed from'} the Core Collection without a decision on collection_status`)
      continue
    }
    for (const field of WATCHED_FIELDS) {
      if (JSON.stringify(old.get(id)[field]) === JSON.stringify(now.get(id)[field])) continue
      if (!routine.has(field) && !decided(id, field)) out.push(`${id}: ${field} changed without a routine run or a decision`)
    }
  }

  for (const { status, path } of files) {
    if (status !== 'A' && isPublishedEdition(path) && !allowed(path)) out.push(`${path}: a published edition was ${status === 'D' ? 'removed' : 'changed'} without a decision`)
  }

  const oldMethods = new Map(before.methods.map(m => [`${m.id} ${m.version}`, m]))
  for (const m of after.methods) {
    const was = oldMethods.get(`${m.id} ${m.version}`)
    // Going back to an earlier version is such a change too.
    if (m.status === 'in_force' && was?.status !== 'in_force' && !allowed('governance/methodologies.json')) out.push(`${m.id} ${m.version}: put in force without a decision`)
    const changed = was ? METHOD_RULES.filter(k => was[k] !== m[k]) : []
    if (changed.length && !allowed('governance/methodologies.json')) out.push(`${m.id} ${m.version}: ${changed.join(', ')} changed without a new version`)
  }
  return out
}
