import { test } from 'node:test'
import assert from 'node:assert/strict'
import { TOPICS, RULES, applyReview, classifyJournal, classifyWork, pscOfTopic, settleEdition } from '../src/subjects/classify.mjs'
import { lccToPsc } from '../src/subjects/lcc.mjs'
import { taxonomyFindings } from '../src/subjects/taxonomy.mjs'
import { parseCsv } from '../src/subjects/csv.mjs'

/** A topic id for a PSC code, so the tests do not depend on single topic decisions. */
const topicIn = code => [...TOPICS].find(([, t]) => t.psc === code)[0]
const mixedTopic = [...TOPICS].find(([, t]) => t.psc === null)[0]
const VET = topicIn('P4.03'), ANIMAL = topicIn('P4.02'), LAW = topicIn('P5.05.01'), CRIME = topicIn('P5.05.02'), HISTORY = topicIn('P6.01.01'), MATHS = topicIn('P1.01.01')
const journal = (counts, works = 500) => classifyJournal({ works, topics: Object.entries(counts).map(([id, count]) => ({ id, count })) })
const sum = categories => Math.round(categories.reduce((n, c) => n + c.weight, 0) * 1000) / 1000

test('every topic of the crosswalk has a well-formed category or is marked as mixed', () => {
  assert.equal(TOPICS.size, 4516)
  for (const [id, t] of TOPICS) { assert.match(id, /^\d+$/); if (t.psc !== null) assert.match(t.psc, /^P[1-6]\.\d{2}(\.\d{2})?$/, id) }
})

test('veterinary topics reach the veterinary category, which the published crosswalk leaves empty', () => {
  const vet = [...TOPICS.values()].filter(t => /\bveterinary\b/i.test(t.name))
  assert.ok(vet.length > 0)
  for (const t of vet) assert.equal(t.psc?.slice(0, 5), 'P4.03', t.name)
})

test('topic ids are read in any of the forms OpenAlex uses', () => {
  for (const id of [VET, `T${VET}`, `https://openalex.org/T${VET}`, Number(VET)]) assert.equal(pscOfTopic(id), 'P4.03')
})

test('a mixed topic is null and an unknown one is undefined', () => {
  assert.equal(pscOfTopic(mixedTopic), null)
  assert.equal(pscOfTopic('T99999999'), undefined)
})

test('a concentrated journal gets a category, a discipline and high confidence', () => {
  const r = journal({ [LAW]: 80, [HISTORY]: 20 })
  assert.deepEqual([r.status, r.confidence, r.domain, r.primary, r.discipline], ['classified', 'high', 'P5', 'P5.05', 'P5.05.01'])
  assert.equal(sum(r.categories), 1)
  assert.equal(r.evidence[0].topic, `T${LAW}`)
})

test('few publications cannot give high confidence, however concentrated', () => {
  assert.equal(journal({ [LAW]: 9 }, 9).confidence, 'low')
  assert.equal(journal({ [LAW]: 12 }, 12).confidence, 'medium')
  assert.equal(journal({ [LAW]: 50 }, null).confidence, 'low')
})

test('a journal in two fields is listed in both with weights that add up to one', () => {
  const r = journal({ [VET]: 55, [ANIMAL]: 45 })
  assert.deepEqual(r.categories.map(c => c.category), ['P4.03', 'P4.02'])
  assert.equal(sum(r.categories), 1)
  assert.notEqual(r.confidence, 'high')
})

test('a journal split evenly within its category is not placed in a discipline', () => {
  const third = topicIn('P3.02.02')
  const r = journal({ [topicIn('P3.02.01')]: 34, [third]: 33, [topicIn('P3.02.03')]: 33 })
  assert.equal(r.primary, 'P3.02')
  assert.equal(r.discipline, null)
})

test('a journal without a single category is general in its domain or multidisciplinary, never forced into one', () => {
  const social = journal({ [LAW]: 30, [topicIn('P5.02.01')]: 25, [topicIn('P5.03')]: 25, [HISTORY]: 20 })
  assert.deepEqual([social.status, social.domain, social.primary], ['domain_general', 'P5', null])
  const all = journal({ [LAW]: 25, [HISTORY]: 25, [MATHS]: 25, [VET]: 25 })
  assert.deepEqual([all.status, all.domain, all.primary], ['multidisciplinary', null, null])
})

test('a share exactly on a threshold passes, whatever the order of summing', () => {
  const thirds = { [LAW]: 1, [topicIn('P5.02.01')]: 1, [topicIn('P5.03')]: 1, [HISTORY]: 1, [MATHS]: 1 }
  for (const ids of [Object.keys(thirds), Object.keys(thirds).reverse()]) {
    assert.equal(classifyJournal({ works: 500, topics: ids.map(id => ({ id, count: 7 })) }).status, 'domain_general')
  }
})

test('missing data is reported as missing, with the reason', () => {
  assert.deepEqual([journal({}).status, journal({}).reason], ['unclassified', 'no_topics'])
  assert.equal(journal({ [mixedTopic]: 40 }).reason, 'only_mixed_topics')
  assert.equal(journal({ [LAW]: 80, 99999999: 20 }).reason, 'topics_missing_from_crosswalk')
})

test('the same input gives the same result whatever the order of the topics, ties included', () => {
  const topics = [{ id: LAW, count: 50 }, { id: HISTORY, count: 50 }]
  assert.deepEqual(classifyJournal({ topics, works: 100 }), classifyJournal({ topics: [...topics].reverse(), works: 100 }))
})

test('a publication is counted once across its categories', () => {
  const r = classifyWork([{ id: LAW, score: 0.9 }, { id: CRIME, score: 0.6 }, { id: HISTORY, score: 0.5 }])
  assert.equal(r.primary, 'P5.05')
  assert.deepEqual(r.categories.map(c => c.category), ['P5.05', 'P6.01'])
  assert.equal(sum(r.categories), 1)
  assert.equal(classifyWork([]), null)
  assert.equal(classifyWork([{ id: mixedTopic, score: 1 }]), null)
})

test('a small lead does not move a journal between editions; a clear one does, with its cause', () => {
  const before = journal({ [VET]: 55, [ANIMAL]: 45 })
  const held = settleEdition(before, journal({ [VET]: 45, [ANIMAL]: 55 }))
  assert.deepEqual([held.primary, held.confidence, held.change.event, held.change.to], ['P4.03', 'low', 'held', 'P4.02'])
  assert.equal(held.categories[0].category, 'P4.03')
  const next = journal({ [VET]: 20, [ANIMAL]: 80 })
  assert.deepEqual(settleEdition(before, next).change, { event: 'moved', from: 'P4.03', to: 'P4.02', reason: 'publications_changed' })
  assert.equal(settleEdition(before, next, { sourceChanged: true }).change.reason, 'source_classifier_replaced')
  assert.equal(settleEdition(before, before).change.event, 'unchanged')
  assert.equal(settleEdition(null, before).change.event, 'new')
  assert.equal(settleEdition(before, journal({})).change.event, 'lost')
})

test('a reviewed category needs evidence and outlasts later editions', () => {
  const decision = { category: 'P4.03', reviewer: 'reviewer-1', date: '2026-12-31', evidence_url: 'https://example.org/aims', reason: 'Aims and scope name veterinary medicine only.' }
  const auto = journal({ [ANIMAL]: 80, [VET]: 20 })
  for (const k of ['reviewer', 'date', 'evidence_url', 'reason']) assert.throws(() => applyReview(auto, { ...decision, [k]: '' }), /required/)
  assert.throws(() => applyReview(auto, { ...decision, category: 'veterinary' }), /level 2/)
  assert.throws(() => applyReview(auto, { ...decision, discipline: 'P5.05.01' }), /not within/)
  const reviewed = applyReview(auto, decision)
  assert.deepEqual([reviewed.primary, reviewed.confidence, reviewed.reviewed.replaced], ['P4.03', 'verified', 'P4.02'])
  const later = settleEdition(reviewed, auto)
  assert.deepEqual([later.primary, later.confidence, later.change.reason], ['P4.03', 'verified', 'classifier_disagrees_with_review'])
})

test('thresholds are ordered', () => {
  assert.ok(RULES.high.share > RULES.medium.share && RULES.medium.share > RULES.single)
})

test('Library of Congress classes map to categories, or to a domain when too broad', () => {
  assert.deepEqual(lccToPsc('SF600-1100').categories, ['P4.03'])
  assert.deepEqual(lccToPsc('K1-7720').categories, ['P5.05'])
  assert.deepEqual(lccToPsc('BC1-199').categories, ['P6.03', 'P1.01'])
  assert.deepEqual(lccToPsc('H1-99'), { categories: [], domain: 'P5' })
  assert.deepEqual(lccToPsc(''), { categories: [], domain: null })
})

test('CSV fields may hold commas, quotes and line breaks', () => {
  assert.deepEqual(parseCsv('a,"b, ""c""\nd"\r\n1,\n'), [['a', 'b, "c"\nd'], ['1', '']])
})

test('a taxonomy with a missing parent, a wrong level, a repeated or an undefined code is reported', () => {
  const c = (code, level, parent) => ({ code, name: code, level, parent })
  const good = { categories: [c('P4', 1, null), c('P4.03', 2, 'P4')] }
  assert.deepEqual(taxonomyFindings(good, ['P4.03']), [])
  assert.equal(taxonomyFindings(good, ['P4.02']).length, 1)
  assert.equal(taxonomyFindings({ categories: [...good.categories, c('P4.03', 2, 'P4')] }).length, 1)
  assert.equal(taxonomyFindings({ categories: [c('P4.03.01', 2, 'P4.03')] }).length, 2)
})
