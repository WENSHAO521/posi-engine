#!/usr/bin/env node
/**
 * How many of the citations that an independent source knows are in the citation graph, by class of DOI. The answer
 * decides for which items "no citation found" is a zero (src/indicators/observability.mjs).
 *
 *   node scripts/indicators/measure-recall.mjs --graph <dir with edges> --registration <doi-registration.jsonl> --out <dir> [--year 2025] [--items 5000]
 *
 * Draws items of the PNCI window, asks Semantic Scholar for the works that cite them, and looks for each relation in the
 * graph when the citing article is in the inventory. Semantic Scholar finds citations by reading full texts as well as
 * from Crossref, so its errors are partly its own. Writes <out>/recall.json: totals only. The answers in <out>/answers
 * let an interrupted run go on; they are not to be kept or published. Without an API key it takes about 40 minutes.
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { arg } from '../global/lib.mjs'
import { openDuck } from '../graph/duck.mjs'
import { assertUse } from '../../src/sources/registry.mjs'
import { ITEM_TYPES, WINDOWS } from '../../src/indicators/definitions.mjs'
import { doiClassSql, observableClasses } from '../../src/indicators/observability.mjs'
import { generator } from '../../src/ranking2/resample.mjs'

const graph = arg('graph'), out = arg('out'), year = Number(arg('year', 2025)), size = Number(arg('items', 5000)), w = WINDOWS.pnci(year)
if (!graph || !out || !arg('registration')) { console.error('Usage: --graph <dir> --registration <jsonl> --out <dir> [--year 2025] [--items 5000]'); process.exit(1) }
const source = assertUse('semantic_scholar', 'lookup', 'edges'), answers = join(out, 'answers'), sample = join(out, 'sample.parquet')
mkdirSync(answers, { recursive: true })
const db = await openDuck({ tmp: join(out, 'spill'), memory: arg('memory', '8GB') }), works = `'${graph}/journal-works-*.parquet'`

if (!existsSync(sample)) {
  await db.run(`CREATE TEMP TABLE reg AS SELECT doi, any_value(agency) AS agency FROM read_json('${arg('registration')}', columns = {doi: 'VARCHAR', agency: 'VARCHAR'}) GROUP BY doi`)
  await db.run(`CREATE TEMP TABLE item AS SELECT k.w, k.j, k.doi, hash(k.lang, k.subfield // 100) AS cell, ${doiClassSql({ doi: 'k.doi', reg: 'k.reg', agency: 'r.agency' })} AS class
    FROM ${works} k LEFT JOIN reg r USING (doi) WHERE k.doi IS NOT NULL AND NOT k.duplicate AND k.ty IN (${ITEM_TYPES.map(t => `'${t}'`).join(', ')}) AND k.y BETWEEN ${w.items[0]} AND ${w.items[1]}
    AND k.j IN (SELECT j FROM '${graph}/journal-sources.parquet' WHERE corpus_id IS NOT NULL) QUALIFY row_number() OVER (PARTITION BY k.j, class ORDER BY hash(k.w)) <= 5`)
  await db.run(`CREATE TEMP TABLE others AS SELECT * FROM item WHERE class NOT IN ('crossref', 'unknown') QUALIFY row_number() OVER (PARTITION BY class ORDER BY hash(w, 1)) <= ${size}`)
  // Crossref items of the same languages and fields, as many as the others have on average, so that alike is compared with alike.
  await db.parquet(`SELECT * FROM others UNION ALL SELECT i.* EXCLUDE (nth) FROM (SELECT *, row_number() OVER (PARTITION BY cell ORDER BY hash(w, 1)) AS nth FROM item WHERE class = 'crossref') i
    JOIN (SELECT cell, ceil(count(*) / 3) AS n FROM others GROUP BY cell) c USING (cell) WHERE nth <= n`, sample)
}
const items = await db.rows(`SELECT doi FROM '${sample}' ORDER BY hash(w, 2)`), sleep = ms => new Promise(r => setTimeout(r, ms)), STEP = 250
for (let from = 0; from < items.length; from += STEP) {
  const file = join(answers, `${from}.json`), ids = items.slice(from, from + STEP).map(r => r.doi)
  if (existsSync(file)) continue
  for (let attempt = 1; ; attempt++) {
    try {
      const res = await fetch('https://api.semanticscholar.org/graph/v1/paper/batch?fields=citations.externalIds,citations.year', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ ids: ids.map(d => `DOI:${d}`) }), signal: AbortSignal.timeout(90_000) })
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      const papers = await res.json()
      if (papers.length !== ids.length) throw new Error(`${papers.length} answers to ${ids.length} DOIs`)
      const rows = papers.flatMap((p, i) => (p ? [{ doi: ids[i], citing: [...new Set((p.citations ?? []).filter(c => c.year >= w.citing[0] && c.year <= w.citing[1]).map(c => c.externalIds?.DOI?.toLowerCase()).filter(Boolean))] }] : []))
      writeFileSync(`${file}.part`, JSON.stringify(rows)); renameSync(`${file}.part`, file)
      break
    } catch (e) { if (attempt === 20) throw e; await sleep(Math.min(3000 * attempt, 15_000)) }
  }
  await sleep(source.min_interval_ms)
}

const known = readdirSync(answers).filter(f => f.endsWith('.json')).flatMap(f => JSON.parse(readFileSync(join(answers, f), 'utf-8')))
writeFileSync(join(out, 'relations.jsonl'), known.map(r => JSON.stringify(r)).join('\n') + '\n')
await db.run(`CREATE TEMP TABLE known AS SELECT doi, citing FROM read_json('${join(out, 'relations.jsonl')}', columns = {doi: 'VARCHAR', citing: 'VARCHAR[]'})`)
await db.run(`CREATE TEMP TABLE rel AS SELECT DISTINCT s.w, s.j, s.class, c.citing FROM (SELECT doi, unnest(citing) AS citing FROM known) c JOIN '${sample}' s USING (doi)`)
await db.run(`CREATE TEMP TABLE citing AS SELECT doi, min(w) AS w, max(refs) AS refs FROM ${works} WHERE eligible AND NOT duplicate AND doi IN (SELECT citing FROM rel) GROUP BY doi`)
await db.run(`CREATE TEMP TABLE edge AS SELECT DISTINCT cited, citing FROM '${graph}/edges-*.parquet' WHERE cited IN (SELECT w FROM rel)`)
const journals = await db.rows(`SELECT r.class, r.j, count(*) AS relations, count(e.cited) AS found, count(*) FILTER (c.refs > 0) AS with_references, count(e.cited) FILTER (c.refs > 0) AS with_references_found
  FROM rel r JOIN citing c ON c.doi = r.citing LEFT JOIN edge e ON e.cited = r.w AND e.citing = c.w GROUP BY ALL ORDER BY r.class, r.j`)
const asked = new Map((await db.rows(`SELECT class, count(*) AS items, count(k.doi) AS known FROM '${sample}' LEFT JOIN known k USING (doi) GROUP BY 1`)).map(r => [r.class, r]))
const sum = l => l.reduce((s, r) => { for (const k of ['relations', 'found', 'with_references', 'with_references_found']) s[k] += r[k]; return s }, { relations: 0, found: 0, with_references: 0, with_references_found: 0 })
const by = Map.groupBy(journals, r => r.class), classes = Object.fromEntries([...by].map(([k, l]) => [k, { items_asked: asked.get(k).items, items_known_to_the_source: asked.get(k).known, journals: l.length, ...sum(l) }]))
// Journals are drawn again, not relations: those of one journal succeed or fail together.
const rnd = generator(7), draws = Array.from({ length: 1000 }, () => observableClasses(Object.fromEntries([...by].map(([k, l]) => { const d = l.map(() => l[rnd(l.length)]); return [k, { ...sum(d), journals: l.length }] }))))
const judged = observableClasses(classes), round = v => Math.round(v * 1000) / 1000
const report = {
  measured_at: new Date().toISOString().slice(0, 10), graph_version: JSON.parse(readFileSync(join(graph, 'graph.json'), 'utf-8')).graph_version, metric_year: year, window: w, source: 'Semantic Scholar API', classes,
  result: Object.fromEntries(Object.entries(judged).filter(([, r]) => r.relative != null).map(([k, r]) => { const d = draws.map(x => x[k].relative).sort((a, b) => a - b); return [k, { recall: round(r.recall), recall_with_references: round(r.recall_with_references), relative: round(r.relative), relative_range_95: [round(d[24]), round(d[974])], observable: r.observable, same_verdict_in_draws: round(draws.filter(x => x[k].observable === r.observable).length / draws.length) }] })),
}
writeFileSync(join(out, 'recall.json'), JSON.stringify(report, null, 1) + '\n')
console.log(JSON.stringify(report, null, 1))
process.exit(0)
