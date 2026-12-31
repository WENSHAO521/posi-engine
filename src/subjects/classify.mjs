/**
 * Subject classification, PSC-CROSSWALK-1.0 (shadow). Nothing here is read by the published directory, the citation
 * ranking or PNCI: those keep `src/psc-classify.mjs` (PSC-CROSSWALK-0.3).
 *
 * It works from OpenAlex topics, by id. `openalex-topics.csv` gives every topic one PSC category, at level 3 where the
 * topic allows it. 0.3 matched field and subfield *names* instead, so a differently spelled name ("Veterinary" for
 * "Veterinary Science") left a whole field unmapped, and a topic that OpenAlex moved to another subfield changed
 * category with no decision of POSI's. A topic id that is not in the file is counted as unknown, never guessed.
 */
import { readFileSync } from 'node:fs'
import { parseCsv } from './csv.mjs'

export const SUBJECT_METHOD = 'PSC-CROSSWALK-1.0-shadow'

export const TOPICS = new Map(parseCsv(readFileSync(new URL('./openalex-topics.csv', import.meta.url), 'utf-8'))
  .slice(1).map(([id, name, , psc]) => [id, { name, psc: psc || null }]))

/**
 * Chosen on one half of the journals DOAJ's editors have classified and checked on the other half; the agreement at
 * each level is in posi-data audits/subject-classification-2026-12/.
 */
export const RULES = {
  high: { share: 0.5, lead: 2, works: 20 },
  medium: { share: 0.4, lead: 1.25, works: 10 },
  /** Below this share no single category describes the journal. */
  single: 0.35,
  /** Share of a further category for it to be listed beside the primary one. */
  secondary: 0.2,
  maxCategories: 3,
  /** Share that a discipline needs within the primary category for the journal to be placed at level 3. */
  discipline: 0.5,
  /** Share of a level 1 domain for a journal with no single category to be called general within that domain. */
  domain: 0.6,
  /** Topics missing from the crosswalk above this share mean the crosswalk is out of date for the journal. */
  unknown: 0.1,
  /** A new edition moves a journal only when the new category outweighs the old one by this factor. */
  hold: 1.5,
}

const topicKey = v => String(v ?? '').replace(/^.*\//, '').replace(/^T/i, '')
const round = n => Math.round(n * 1000) / 1000
const add = (map, key, n) => map.set(key, (map.get(key) ?? 0) + n)
const ranked = map => [...map].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1))
const level2 = code => code.slice(0, 5)
const level1 = code => code.slice(0, 2)

/** PSC code of an OpenAlex topic; null when the topic is too mixed for a category, undefined when it is unknown. */
export function pscOfTopic(topicId) {
  return TOPICS.get(topicKey(topicId))?.psc
}

/** Weighted topics to amounts per PSC code. `mixed` topics carry no subject; `unknown` ones are not in the crosswalk. */
function tally(topics) {
  const codes = new Map(), evidence = new Map()
  let mixed = 0, unknown = 0
  for (const { id, weight } of topics ?? []) {
    if (!(weight > 0)) continue
    const psc = pscOfTopic(id)
    if (psc === undefined) unknown += weight
    else if (psc === null) mixed += weight
    else { add(codes, psc, weight); add(evidence, topicKey(id), weight) }
  }
  return { codes, evidence, mixed, unknown }
}

/** Largest categories with weights that add up to 1, so a publication or journal in two fields still counts once. */
function fractions(shares) {
  const kept = shares.filter(([, s], i) => i === 0 || s >= RULES.secondary).slice(0, RULES.maxCategories)
  const total = kept.reduce((n, [, s]) => n + s, 0)
  const out = kept.map(([category, s]) => ({ category, share: round(s), weight: round(s / total) }))
  out[0].weight = round(1 - out.slice(1).reduce((n, c) => n + c.weight, 0))
  return out
}

function disciplineOf(codes, category) {
  const inside = ranked(new Map([...codes].filter(([c]) => level2(c) === category)))
  const total = inside.reduce((n, [, v]) => n + v, 0)
  const [code, n] = inside.find(([c]) => c.length === 8) ?? []
  return code && n / total >= RULES.discipline ? code : null
}

/**
 * Subject of one publication.
 * @param {{ id: string|number, score: number }[]} topics OpenAlex topics of the work with their scores
 * @returns {{ primary: string, discipline: string|null, domain: string, categories: { category, share, weight }[] } | null}
 *   null when no topic has a category: the subject is then unknown, not "other".
 */
export function classifyWork(topics) {
  const { codes } = tally((topics ?? []).map(t => ({ id: t.id, weight: t.score })))
  if (!codes.size) return null
  const total = [...codes.values()].reduce((a, b) => a + b, 0), byCategory = new Map()
  for (const [code, n] of codes) add(byCategory, level2(code), n / total)
  const categories = fractions(ranked(byCategory)), primary = categories[0].category
  return { primary, discipline: disciplineOf(codes, primary), domain: level1(primary), categories }
}

const UNKNOWN = { method: SUBJECT_METHOD, works: null, status: 'unclassified', confidence: null, domain: null, primary: null, discipline: null,
  share: null, lead: null, categories: [], mapped_share: null, evidence: [], reason: null }

/**
 * Subject of a journal.
 * @param {{ topics: { id: string|number, count: number }[], works: number|null }} journal
 *   `works` is the number of publications the counts were taken from.
 */
export function classifyJournal({ topics, works }) {
  const { codes, evidence, mixed, unknown } = tally((topics ?? []).map(t => ({ id: t.id, weight: t.count })))
  const mapped = [...codes.values()].reduce((a, b) => a + b, 0), all = mapped + mixed + unknown
  const base = { ...UNKNOWN, works: works ?? null, mapped_share: all ? round(mapped / all) : null }
  if (!all) return { ...base, reason: 'no_topics' }
  if (unknown / all > RULES.unknown) return { ...base, reason: 'topics_missing_from_crosswalk' }
  if (!mapped) return { ...base, reason: 'only_mixed_topics' }

  const byCategory = new Map()
  for (const [code, n] of codes) add(byCategory, level2(code), n / mapped)
  return decide({ ...base, evidence: ranked(evidence).slice(0, 5).map(([id, n]) => ({ topic: `T${id}`, psc: pscOfTopic(id), share: round(n / mapped) })) },
    byCategory, primary => disciplineOf(codes, primary))
}

/**
 * Subject of a journal from its publications, each of which counts once however many categories it has. Used to see
 * what a journal has published lately; classifyJournal's counts cover all years.
 * @param {{ categories: Record<string, number>, disciplines: Record<string, number>, classified: number }} journal
 *   sums of publication weights by category, publications by discipline, and publications with a subject
 */
export function classifyJournalFromWorks({ categories, disciplines, classified }) {
  const total = Object.values(categories).reduce((a, b) => a + b, 0)
  if (!total) return { ...UNKNOWN, works: classified, reason: 'no_topics' }
  return decide({ ...UNKNOWN, works: classified }, new Map(Object.entries(categories).map(([c, n]) => [c, n / total])), primary => {
    // Publications of the primary category without a discipline are listed under the category code itself.
    const inside = Object.entries(disciplines).filter(([c]) => level2(c) === primary), n = inside.reduce((a, [, v]) => a + v, 0)
    return ranked(new Map(inside)).find(([c, v]) => c.length === 8 && v / n >= RULES.discipline)?.[0] ?? null
  })
}

/** Status, confidence and categories from shares by category that add up to 1. */
function decide(base, byCategory, disciplineIn) {
  // Shares are rounded far below any threshold, so that one of exactly 60% passes in whatever order it was summed.
  const exact = map => new Map([...map].map(([k, v]) => [k, Math.round(v * 1e9) / 1e9])), sums = new Map()
  for (const [category, s] of byCategory) add(sums, level1(category), s)
  const byDomain = exact(sums), shares = ranked(exact(byCategory)), [primary, share] = shares[0], next = shares[1]?.[1] ?? 0
  const lead = next ? round(share / next) : null
  const found = { ...base, share: round(share), lead }

  if (share < RULES.single) {
    const [domain, d] = ranked(byDomain)[0], general = d >= RULES.domain
    return { ...found, status: general ? 'domain_general' : 'multidisciplinary', domain: general ? domain : null,
      categories: shares.slice(0, RULES.maxCategories).map(([category, s]) => ({ category, share: round(s), weight: null })), reason: 'no_single_category' }
  }
  const meets = r => share >= r.share && (lead == null || lead >= r.lead) && (base.works ?? 0) >= r.works
  const confidence = meets(RULES.high) ? 'high' : meets(RULES.medium) ? 'medium' : 'low'
  return { ...found, status: 'classified', confidence, domain: level1(primary), primary, discipline: disciplineIn(primary), categories: fractions(shares) }
}

/**
 * Settles a journal's category in a new edition against the previous one and says why it did or did not move.
 * A category recorded by a reviewer is never replaced by the classifier; a disagreement is queued for review instead.
 * @param {object|null} previous last edition's result
 * @param {object} next this edition's classifyJournal result
 * @param {{ sourceChanged?: boolean }} [context] true when OpenAlex replaced its topic classifier between the two
 *   editions: a move then says nothing about what the journal publishes.
 */
export function settleEdition(previous, next, { sourceChanged = false } = {}) {
  const from = previous?.primary ?? null, to = next.primary
  const log = (event, reason) => ({ event, from, to, reason })
  if (previous?.reviewed) {
    return { ...next, status: 'classified', confidence: 'verified', primary: from, discipline: previous.discipline ?? null, domain: level1(from), reviewed: previous.reviewed,
      categories: previous.categories, change: log('kept_review', to === from ? null : 'classifier_disagrees_with_review') }
  }
  if (!previous) return { ...next, change: log('new', null) }
  if (from === to) return { ...next, change: log('unchanged', null) }
  if (!from) return { ...next, change: log('gained', previous.reason ?? null) }
  if (!to) return { ...next, change: log('lost', next.reason) }
  const old = next.categories.find(c => c.category === from)
  if (old && next.share < RULES.hold * old.share) {
    const categories = [old, ...next.categories.filter(c => c !== old)]
    return { ...next, primary: from, domain: level1(from), discipline: null, confidence: 'low', categories, change: log('held', 'lead_too_small') }
  }
  return { ...next, change: log('moved', sourceChanged ? 'source_classifier_replaced' : 'publications_changed') }
}

/**
 * Records a person's decision on a journal's subject. The subject rules forbid classifying by title or
 * publisher alone, and moving a journal to improve its rank, so a decision without its evidence is refused.
 */
export function applyReview(result, { category, discipline = null, reviewer, date, evidence_url, reason }) {
  if (!/^P[1-6]\.\d{2}$/.test(category ?? '')) throw new Error(`review: "${category}" is not a level 2 PSC code`)
  if (discipline && level2(discipline) !== category) throw new Error(`review: ${discipline} is not within ${category}`)
  for (const [k, v] of Object.entries({ reviewer, date, evidence_url, reason })) if (!v) throw new Error(`review: ${k} is required`)
  return { ...result, status: 'classified', confidence: 'verified', primary: category, discipline, domain: level1(category),
    categories: [{ category, share: null, weight: 1 }], reviewed: { reviewer, date, evidence_url, reason, replaced: result.primary } }
}
