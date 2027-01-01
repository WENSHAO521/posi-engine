#!/usr/bin/env node
/**
 * Does the citation graph find the citations of some languages, regions or publishers less well than others? Like
 * scripts/indicators/measure-recall.mjs, but the kind of DOI is held still: items of benchmark journals with a Crossref DOI.
 *
 *   node scripts/validation/measure-recall-by-group.mjs --graph <dir with edges> --journals <benchmark journals.jsonl.gz> --out <dir> [--year 2025] [--items 700]
 *
 * Draws --items items for every language other than English with 100 members or more, and for English in every region.
 * Writes <out>/recall-by-group.json: totals only. <out>/answers is not to be kept or published. About 25 s per 250 items.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { gunzipSync } from 'node:zlib'
import { arg } from '../global/lib.mjs'
import { askCiting } from '../indicators/ask-citing.mjs'
import { openDuck } from '../graph/duck.mjs'
import { ITEM_TYPES, WINDOWS } from '../../src/indicators/definitions.mjs'
import { generator } from '../../src/ranking2/resample.mjs'

const graph = arg('graph'), out = arg('out'), year = Number(arg('year', 2025)), size = Number(arg('items', 700)), w = WINDOWS.pnci(year)
if (!graph || !out || !arg('journals')) { console.error('Usage: --graph <dir> --journals <jsonl.gz> --out <dir> [--year 2025] [--items 700]'); process.exit(1) }
mkdirSync(out, { recursive: true })
const facts = new Map(gunzipSync(readFileSync(arg('journals'))).toString('utf-8').split('\n').filter(Boolean).map(l => JSON.parse(l)).filter(r => r.benchmark).map(r => [r.corpus_id, r]))
const sample = join(out, 'sample.parquet'), works = `'${graph}/journal-works-*.parquet'`, db = await openDuck({ tmp: join(out, 'spill'), memory: arg('memory', '5GB') })
if (!existsSync(sample)) {
  const count = Map.groupBy(facts.values(), r => r.language), cell = r => (r.language === 'en' ? `en, ${r.region}` : r.language)
  const members = [...facts.values()].filter(r => r.language !== 'unknown' && count.get(r.language).length >= 100 && !(r.language === 'en' && r.region === 'unknown'))
  writeFileSync(join(out, 'members.jsonl'), members.map(r => JSON.stringify({ corpus_id: r.corpus_id, cell: cell(r) })).join('\n') + '\n')
  await db.parquet(`WITH m AS (SELECT min(corpus_id) AS corpus_id, j, any_value(cell) AS cell FROM '${graph}/journal-sources.parquet' JOIN read_json('${join(out, 'members.jsonl')}', columns = {corpus_id: 'VARCHAR', cell: 'VARCHAR'}) USING (corpus_id) GROUP BY j),
    item AS (SELECT k.w, k.doi, m.corpus_id, m.cell FROM ${works} k JOIN m USING (j) WHERE k.doi IS NOT NULL AND k.reg & 1 = 1 AND NOT k.duplicate AND k.ty IN (${ITEM_TYPES.map(t => `'${t}'`).join(', ')}) AND k.y BETWEEN ${w.items[0]} AND ${w.items[1]}
      QUALIFY row_number() OVER (PARTITION BY k.j ORDER BY hash(k.w, 3)) <= 5)
    SELECT * FROM item QUALIFY row_number() OVER (PARTITION BY cell ORDER BY hash(w, 4)) <= ${size}`, sample)
}
const dois = (await db.rows(`SELECT doi FROM '${sample}' ORDER BY hash(w, 2)`)).map(r => r.doi)
console.error(`${dois.length} items`)
const known = await askCiting(dois, join(out, 'answers'), w.citing)
writeFileSync(join(out, 'relations.jsonl'), known.map(r => JSON.stringify(r)).join('\n') + '\n')
await db.run(`CREATE TEMP TABLE known AS SELECT doi, citing FROM read_json('${join(out, 'relations.jsonl')}', columns = {doi: 'VARCHAR', citing: 'VARCHAR[]'})`)
await db.run(`CREATE TEMP TABLE rel AS SELECT DISTINCT s.w, s.corpus_id, c.citing FROM (SELECT doi, unnest(citing) AS citing FROM known) c JOIN '${sample}' s USING (doi)`)
await db.run(`CREATE TEMP TABLE citing AS SELECT doi, min(w) AS w, max(refs) AS refs FROM ${works} WHERE eligible AND NOT duplicate AND doi IN (SELECT citing FROM rel) GROUP BY doi`)
await db.run(`CREATE TEMP TABLE edge AS SELECT cited, citing, bool_or(src <> 1) AS opencitations FROM '${graph}/edges-*.parquet' WHERE cited IN (SELECT w FROM rel) GROUP BY ALL`)
// Every relation the source knows; of these the ones whose citing article is in the inventory; of these the ones in the graph.
const journals = await db.rows(`SELECT r.corpus_id, count(*)::INTEGER AS known, count(c.w)::INTEGER AS relations, count(e.cited)::INTEGER AS found, count(*) FILTER (e.opencitations)::INTEGER AS found_in_opencitations, count(*) FILTER (c.refs > 0)::INTEGER AS with_references, count(e.cited) FILTER (c.refs > 0)::INTEGER AS with_references_found
  FROM rel r LEFT JOIN citing c ON c.doi = r.citing LEFT JOIN edge e ON e.cited = r.w AND e.citing = c.w GROUP BY 1 ORDER BY 1`)
// The other way round: citations in the graph that the source knows too, for citations only OpenAlex reports and for the rest. Two years are enough
// apart from the ends of the window that a different publication year does not decide.
const confirmed = new Map((await db.rows(`WITH e AS (SELECT cited, citing, bit_or(src) AS src FROM '${graph}/edges-*.parquet' WHERE NOT rec AND y BETWEEN ${w.citing[0] + 1} AND ${w.citing[1] - 1} AND cited IN (SELECT w FROM '${sample}' JOIN known USING (doi)) GROUP BY ALL),
    c AS (SELECT w, min(doi) AS doi FROM ${works} WHERE eligible AND NOT duplicate AND doi IS NOT NULL AND w IN (SELECT citing FROM e) GROUP BY w)
  SELECT s.corpus_id, count(*) FILTER (e.src = 1)::INTEGER AS openalex_only, count(r.citing) FILTER (e.src = 1)::INTEGER AS openalex_only_confirmed, count(*) FILTER (e.src <> 1)::INTEGER AS others, count(r.citing) FILTER (e.src <> 1)::INTEGER AS others_confirmed
  FROM e JOIN c ON c.w = e.citing JOIN '${sample}' s ON s.w = e.cited LEFT JOIN rel r ON r.w = e.cited AND r.citing = c.doi GROUP BY 1`)).map(r => [r.corpus_id, r]))
const asked = await db.rows(`SELECT corpus_id, count(*)::INTEGER AS items, count(k.doi)::INTEGER AS items_known FROM '${sample}' LEFT JOIN known k USING (doi) GROUP BY 1 ORDER BY 1`)
// How many of a journal's own articles have a reference list in the data: a sign of how well its surroundings can be seen that names no language or country.
const own = new Map((await db.rows(`SELECT m.corpus_id, avg((k.refs > 0)::INT) AS share FROM ${works} k JOIN '${graph}/journal-sources.parquet' m USING (j) WHERE k.eligible AND NOT k.duplicate AND k.y BETWEEN ${w.items[0]} AND ${w.items[1]} AND m.corpus_id IN (SELECT corpus_id FROM '${sample}') GROUP BY 1`)).map(r => [r.corpus_id, r.share]))
const ownBand = r => { const v = own.get(r.corpus_id) ?? 0; return v < 0.1 ? 'under 10%' : v < 0.5 ? '10% to 50%' : v < 0.9 ? '50% to 90%' : '90% or more' }, asia = r => ['id', 'en, South-East Asia'].includes(r.f.language === 'en' ? `en, ${r.f.region}` : r.f.language)
const FIELDS = ['items', 'items_known', 'known', 'relations', 'found', 'found_in_opencitations', 'with_references', 'with_references_found', 'openalex_only', 'openalex_only_confirmed', 'others', 'others_confirmed'], of = new Map(journals.map(r => [r.corpus_id, r]))
const none = Object.fromEntries(FIELDS.map(k => [k, 0])), rows = asked.map(r => ({ ...none, ...of.get(r.corpus_id), ...confirmed.get(r.corpus_id), ...r, f: facts.get(r.corpus_id) }))
const sum = l => l.reduce((s, r) => { for (const k of FIELDS) s[k] += r[k]; return s }, Object.fromEntries(FIELDS.map(k => [k, 0]))), r3 = v => Math.round(v * 1000) / 1000
const rate = l => { const s = sum(l); return s.relations ? s.found / s.relations : null }
// Journals are drawn again, not relations: those of one journal succeed or fail together.
const table = (list, key, minimum = 30) => Object.fromEntries([...Map.groupBy(list, key)].filter(([, l]) => sum(l).relations >= minimum).sort((a, b) => (a[0] < b[0] ? -1 : 1)).map(([k, l]) => {
  const rnd = generator(7), draws = Array.from({ length: 1000 }, () => rate(l.map(() => l[rnd(l.length)]))).filter(v => v != null).sort((a, b) => a - b), s = sum(l)
  return [k, { journals: l.length, ...s, recall: r3(s.found / s.relations), recall_range_95: [r3(draws[24]), r3(draws[draws.length - 26])], recall_with_references: r3(s.with_references_found / s.with_references), recall_opencitations_alone: r3(s.found_in_opencitations / s.relations), citing_article_has_references: r3(s.with_references / s.relations), citing_article_in_the_inventory: r3(s.relations / s.known),
    only_openalex: r3(s.openalex_only / (s.openalex_only + s.others)), known_to_the_source_too: { only_openalex: r3(s.openalex_only_confirmed / s.openalex_only), others: r3(s.others_confirmed / s.others) } }]
}))
const report = { measured_at: new Date().toISOString().slice(0, 10), metric_year: year, window: w, source: 'Semantic Scholar API', items: 'articles and reviews with a Crossref DOI in benchmark journals',
  by_language: table(rows, r => (r.f.language === 'en' ? `en, ${r.f.region}` : r.f.language)),
  english_by_publisher_journals: table(rows.filter(r => r.f.language === 'en'), r => r.f.publisher_band), by_domain: table(rows, r => r.f.category.slice(0, 2)),
  by_own_articles_with_references: { all: table(rows, ownBand), indonesian_and_english_in_south_east_asia: table(rows.filter(asia), ownBand), the_others: table(rows.filter(r => !asia(r)), ownBand) } }
writeFileSync(join(out, 'recall-by-group.json'), JSON.stringify(report, null, 1) + '\n')
console.log(JSON.stringify(Object.fromEntries(Object.entries(report.by_language).map(([k, r]) => [k, [r.relations, r.recall, r.recall_range_95, r.recall_with_references, r.citing_article_in_the_inventory]]))))
process.exit(0)
