import { test } from 'node:test'
import assert from 'node:assert/strict'
import { openDuck } from '../scripts/graph/duck.mjs'
import { TOPICS, classifyJournalFromWorks, classifyWork } from '../src/subjects/classify.mjs'
import { crosswalkSql, journalWorkSubjectsSql, workSubjectsSql } from '../src/subjects/works-sql.mjs'

const db = await openDuck()
await db.run(`CREATE TEMP TABLE crosswalk AS ${crosswalkSql()}`)

test('SQL and classifyWork give the same subjects, for ties, mixed, unknown and unscored topics too', async () => {
  // A small pool of topics, so that shared categories, shared disciplines and ties are common.
  const by = code => [...TOPICS].filter(([, t]) => t.psc === code).slice(0, 3).map(([id]) => Number(id))
  const pool = ['P5.05.01', 'P5.05.02', 'P5.04.01', 'P4.03', 'P2.05', 'P2.05.01', 'P6.01.01', null].flatMap(by).concat(99999999)
  let seed = 7
  const next = n => (seed = (seed * 48271) % 2147483647) % n
  const works = Array.from({ length: 6000 }, (_, w) => {
    const topics = [...new Set(Array.from({ length: 1 + next(3) }, () => pool[next(pool.length)]))]
    return { w, topics, scores: topics.map(() => [0, 10, 20, 25, 40, 50, 80, 100][next(8)]) }
  })
  await db.run(`CREATE TEMP TABLE works AS SELECT * FROM (VALUES ${works.map(x => `(${x.w}, [${x.topics}], [${x.scores}])`).join(', ')}) t(w, topic, score)`)
  const got = new Map((await db.rows(`SELECT w, category, discipline, array_to_string(categories, ' ') AS cats, to_json(weights)::VARCHAR AS weights FROM (${workSubjectsSql('works', 'crosswalk')})`)).map(r => [r.w, r]))
  let unknown = 0
  for (const x of works) {
    const want = classifyWork(x.topics.map((id, i) => ({ id, score: x.scores[i] }))), r = got.get(x.w), label = JSON.stringify(x)
    if (!want) { unknown++; assert.equal(r, undefined, label); continue }
    assert.deepEqual([r.category, r.discipline], [want.primary, want.discipline], label)
    const weights = JSON.parse(r.weights), found = Object.fromEntries(r.cats.split(' ').map((c, i) => [c, weights[i]]))
    assert.equal(Object.keys(found).length, want.categories.length, label)
    for (const c of want.categories) assert.ok(Math.abs(found[c.category] - c.weight) < 0.0016, label)
  }
  assert.ok(unknown > 0 && unknown < works.length / 2)
})

test('a journal is summed over its eligible publications, each counted once', async () => {
  await db.run(`CREATE TEMP TABLE jw AS SELECT * FROM (VALUES (1, 1, 2020, true), (1, 2, 2024, true), (1, 3, 2024, true), (1, 4, 2024, false), (1, 5, 2024, true)) t(j, w, y, eligible)`)
  await db.run(`CREATE TEMP TABLE subj AS SELECT * FROM (VALUES (1, 'P1.01', NULL, ['P1.01'], [1.0]), (2, 'P5.05', 'P5.05.01', ['P5.05', 'P6.01'], [0.6, 0.4]), (3, 'P5.05', NULL, ['P5.05'], [1.0]), (4, 'P4.03', NULL, ['P4.03'], [1.0])) t(w, category, discipline, categories, weights)`)
  const r = await db.one(journalWorkSubjectsSql('jw', 'subj', 2021))
  assert.deepEqual([r.publications, r.classified, r.several], [3, 2, 1])
  assert.deepEqual(JSON.parse(r.categories), { 'P5.05': 1.6, 'P6.01': 0.4 })
  assert.deepEqual(JSON.parse(r.disciplines), { 'P5.05': 1, 'P5.05.01': 1 })
  assert.equal((await db.one(journalWorkSubjectsSql('jw', 'subj'))).publications, 4)
})

test('a journal classified from its publications follows the same thresholds', () => {
  const r = classifyJournalFromWorks({ categories: { 'P5.05': 80, 'P6.01': 20 }, disciplines: { 'P5.05.01': 60, 'P5.05': 20, 'P6.01.01': 20 }, classified: 100 })
  assert.deepEqual([r.confidence, r.primary, r.discipline], ['high', 'P5.05', 'P5.05.01'])
  assert.equal(classifyJournalFromWorks({ categories: { 'P5.05': 5 }, disciplines: { 'P5.05': 5 }, classified: 5 }).confidence, 'low')
  assert.equal(classifyJournalFromWorks({ categories: {}, disciplines: {}, classified: 0 }).status, 'unclassified')
})
