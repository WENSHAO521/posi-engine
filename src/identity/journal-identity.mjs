/**
 * Journal identity: one permanent POSI-J id per journal, found by ISSN through the registry and its supersessions,
 * and the lineage of titles, publishers and ISSNs. The global corpus keys a journal without a curated record
 * `ISSNL-<issn>`, which changes when a registry changes its ISSN-L; resolveCorpusIdentities() says which permanent id
 * each entry belongs to and links an entry of an earlier corpus to its successor. It adds fields and changes no key.
 * Pure functions, no I/O.
 */
import { normIssn, titleKey } from '../global-index.mjs'
import { resolveSupersededId } from '../migration/supersession.mjs'

export const LINEAGE_EVENTS = Object.freeze([
  'renamed', 'merged', 'split', 'publisher_transfer', 'ceased', 'resumed', 'print_to_online', 'issn_changed', 'publication_model_changed', 'duplicate_record',
])
/** How metrics of the two sides relate: same journal, separate journals, or to be decided by a person. */
export const CONTINUITY = Object.freeze(['continuous', 'separate', 'review'])

const issnsOf = r => [...new Set([r.issn_l, r.issn_online, r.issn_print, ...(r.issns ?? [])].map(normIssn).filter(Boolean))]

/**
 * @param {{ id: string, title?: string, issns: string[] }[]} records - registered journals
 * @param {Map<string, string>} supersession - old id -> surviving id
 * @returns {Map<string, Set<string>>} ISSN -> surviving ids that claim it
 */
export function indexRegistry(records, supersession = new Map()) {
  const index = new Map()
  for (const r of records) for (const i of issnsOf(r)) {
    if (!index.has(i)) index.set(i, new Set())
    index.get(i).add(resolveSupersededId(r.id, supersession))
  }
  return index
}

/**
 * `posi_journal_id` is set for `registered` only. `conflict`: the entry's ISSNs belong to more than one registered
 * journal; `shared`: two corpus entries resolve to one registered journal. Both wait for a decision.
 * @returns {{ corpus_id: string, posi_journal_id: string|null, status: 'registered'|'unregistered'|'conflict'|'shared', candidates: string[] }[]}
 */
export function resolveCorpusIdentities(corpus, index) {
  const out = corpus.map(r => {
    const candidates = [...new Set(issnsOf(r).flatMap(i => [...(index.get(i) ?? [])]))].sort()
    if (r.posi_id.startsWith('POSI-J-')) return { corpus_id: r.posi_id, posi_journal_id: r.posi_id, status: 'registered', candidates }
    return { corpus_id: r.posi_id, posi_journal_id: candidates.length === 1 ? candidates[0] : null, status: candidates.length === 0 ? 'unregistered' : candidates.length === 1 ? 'registered' : 'conflict', candidates }
  })
  const claims = new Map()
  for (const r of out) if (r.posi_journal_id) claims.set(r.posi_journal_id, (claims.get(r.posi_journal_id) ?? 0) + 1)
  for (const r of out) {
    // An entry already keyed by its permanent id keeps it; the other one is in question.
    if (r.posi_journal_id && claims.get(r.posi_journal_id) > 1 && r.corpus_id !== r.posi_journal_id) { r.status = 'shared'; r.posi_journal_id = null }
  }
  return out
}

/**
 * Entries of an earlier corpus whose key is gone, with the entry that now holds their ISSNs. `successor` is set only
 * when exactly one does; a title that also changed is marked, not decided here.
 */
export function corpusSuccessors(before, after) {
  const now = new Set(after.map(r => r.posi_id))
  const byIssn = new Map()
  for (const r of after) for (const i of issnsOf(r)) { if (!byIssn.has(i)) byIssn.set(i, new Set()); byIssn.get(i).add(r) }
  return before.filter(r => !now.has(r.posi_id)).map(r => {
    const hits = [...new Set(issnsOf(r).flatMap(i => [...(byIssn.get(i) ?? [])]))]
    const one = hits.length === 1 ? hits[0] : null
    return { old_id: r.posi_id, successor: one?.posi_id ?? null, status: one ? 'successor' : hits.length ? 'ambiguous' : 'gone', same_title: one ? titleKey(one.title) === titleKey(r.title) : null, candidates: hits.map(h => h.posi_id) }
  })
}

/** Problems in registry/journal-lineage.jsonl beyond its schema. */
export function lineageFindings(events, knownIds) {
  const out = []
  const seen = new Set()
  for (const e of events) {
    const at = e.event_id ?? JSON.stringify(e).slice(0, 80)
    if (seen.has(e.event_id)) out.push(`${at}: event_id is used twice`)
    seen.add(e.event_id)
    for (const id of [...(e.from ?? []), ...(e.to ?? [])]) if (!knownIds.has(id)) out.push(`${at}: ${id} is not a registered journal`)
    if (e.event === 'merged' && (e.from?.length ?? 0) < 2) out.push(`${at}: a merger needs two or more journals in "from"`)
    if (e.event === 'split' && (e.to?.length ?? 0) < 2) out.push(`${at}: a split needs two or more journals in "to"`)
    if (e.event === 'duplicate_record' && e.continuity !== 'continuous') out.push(`${at}: two records of one journal are continuous by definition`)
  }
  return out
}
