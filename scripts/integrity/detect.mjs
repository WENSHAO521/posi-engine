#!/usr/bin/env node
/**
 * Citation anomaly signals of every corpus journal, as shadow. Publishes nothing.
 *
 *   node scripts/integrity/detect.mjs --graph <dir> --flows <dir of extract-flows> --subjects <journal-subjects .jsonl.gz> --out <dir> [--year 2025]
 *
 * Writes to --out: signals.jsonl.gz (one line per journal with a value to judge, all years), summary.json (totals only).
 */
import { createHash } from 'node:crypto'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { gunzipSync, gzipSync } from 'node:zlib'
import { arg } from '../global/lib.mjs'
import { openDuck } from '../graph/duck.mjs'
import { focusSql, outputSql, pairsSql, receivedSql, sourcesSql, topItemsSql } from '../../src/integrity/flows-sql.mjs'
import { assess, INTEGRITY_VERSION, LIMITS, usualByCategory } from '../../src/integrity/signals.mjs'

const graph = arg('graph'), flows = arg('flows'), out = arg('out'), year = Number(arg('year', 2025))
if (!graph || !flows || !out || !arg('subjects')) { console.error('Usage: --graph <dir> --flows <dir> --subjects <jsonl.gz> --out <dir> [--year 2025]'); process.exit(1) }
mkdirSync(out, { recursive: true })
const run = JSON.parse(readFileSync(join(graph, 'graph.json'), 'utf-8')), [first] = run.citing_years
// Items of the last four years are compared, and the relations begin two years before the first citing year.
const years = Array.from({ length: year - first - 1 }, (_, i) => first + 2 + i)
const db = await openDuck({ tmp: join(out, 'spill'), memory: arg('memory', '11GB') })
const file = name => `'${join(out, name)}'`, part = p => `read_parquet('${flows}/relations/p=${p}/*.parquet', hive_partitioning = false)`, every = `read_parquet('${flows}/relations/*/*.parquet', hive_partitioning = false)`
for (let p = 0; p < 32; p++) { await db.parquet(pairsSql(part(p)), join(out, `pairs-${p}.parquet`)); await db.parquet(topItemsSql(part(p)), join(out, `top-${p}.parquet`)) }
await db.parquet(outputSql(`'${graph}/journal-works-*.parquet'`, `'${flows}/references.parquet'`, [first, year]), join(out, 'output.parquet'))
await db.parquet(receivedSql(file('pairs-*.parquet'), file('top-*.parquet'), file('output.parquet')), join(out, 'received.parquet'))

const subjects = new Map(gunzipSync(readFileSync(arg('subjects'))).toString('utf-8').trim().split('\n').map(l => { const s = JSON.parse(l); return [s.posi_id, s.primary] }))
const journals = new Map((await db.rows(`SELECT j, min(corpus_id) AS corpus_id FROM '${graph}/journal-sources.parquet' WHERE corpus_id IS NOT NULL GROUP BY j`)).map(r => [r.j, r.corpus_id]))
writeFileSync(join(out, 'journals.jsonl'), [...journals].map(([j, id]) => JSON.stringify({ j, cat: subjects.get(id) ?? null })).join('\n') + '\n')
await db.run(`CREATE TEMP TABLE journals AS SELECT * FROM read_json(${file('journals.jsonl')}, columns = {j: 'BIGINT', cat: 'VARCHAR'})`)
await db.run(`CREATE TEMP TABLE received AS SELECT * FROM ${file('received.parquet')}`)
await db.run(`CREATE TEMP TABLE sources AS ${sourcesSql(file('pairs-*.parquet'), 'received', 'journals', { share: 0.05, least: 5 })}`)
await db.parquet(focusSql(every, `(SELECT j, t, cj FROM sources WHERE t >= ${years[0]} UNION ALL SELECT j, t, j AS cj FROM received WHERE t >= ${years[0]} AND c > 0)`), join(out, 'ages.parquet'))
await db.parquet(`SELECT j, cy AS t, sum(own + others) FILTER (age <= 2)::INTEGER AS two, sum(own + others)::INTEGER AS four FROM '${flows}/ages.parquet' WHERE age BETWEEN 1 AND 4 GROUP BY ALL`, join(out, 'ages-all.parquet'))

const key = (j, t) => `${j}|${t}`, sources = new Map(), rows = new Map()
const pairAges = new Map((await db.rows(`SELECT * FROM ${file('ages.parquet')}`)).map(r => [`${r.j}|${r.t}|${r.cj}`, [r.two, r.four]]))
const allAges = new Map((await db.rows(`SELECT * FROM ${file('ages-all.parquet')}`)).map(r => [key(r.j, r.t), [r.two, r.four]]))
for (const s of await db.rows('SELECT * FROM sources ORDER BY n DESC, cj')) {
  const k = key(s.j, s.t), list = sources.get(k) ?? []
  list.push({ j: s.cj, citations: s.n, works: s.works, expected: s.expected, back: s.back, source_citations: s.source_citations, prior: s.prior, references: s.refs, references_before: s.refs_before, ages: pairAges.get(`${k}|${s.cj}`) })
  sources.set(k, list)
}
for (const r of await db.rows('SELECT * FROM received JOIN journals USING (j) ORDER BY j, t')) rows.set(key(r.j, r.t), { j: r.j, t: r.t, category: r.cat, items: r.items, citations: r.c, self: r.own, one_source: r.one, bulk: r.bulk, top_item: r.top_item, squares: r.squares, works: r.works, works_with_references: r.with_references, sources: sources.get(key(r.j, r.t)) ?? [] })
for (const [k, r] of rows) {
  r.prior = rows.get(key(r.j, r.t - 1)) ?? null
  r.self_ages = pairAges.get(`${k}|${r.j}`)
  // "Everyone else": without the journal itself and without the sources that are looked at.
  const all = allAges.get(k), named = [r.self_ages, ...r.sources.map(s => s.ages)].filter(Boolean)
  r.other_ages = all && [0, 1].map(i => all[i] - named.reduce((s, a) => s + a[i], 0))
}

const round = v => (typeof v === 'number' && !Number.isInteger(v) ? Number(v.toPrecision(4)) : v), corpusOf = j => journals.get(j) ?? `openalex:S${j}`
const lines = new Map(), summary = { shadow: true, version: INTEGRITY_VERSION, limits: LIMITS, graph: { graph_version: run.graph_version, openalex_snapshot: run.sources.openalex_snapshot.date, opencitations: run.sources.opencitations.dump }, updates: run.updates, journals: journals.size, years: {} }
const count = (o, k) => { o[k] = (o[k] ?? 0) + 1 }
for (const t of years) {
  const list = [...rows.values()].filter(r => r.t === t), usual = usualByCategory(list), s = { status: { NOT_ASSESSED: journals.size - list.length }, priority: {}, reasons: {}, signals: {}, rises: {} }
  for (const r of list) {
    const a = assess(r, usual)
    count(s.status, a.status)
    if (a.priority) count(s.priority, a.priority)
    if (a.status !== 'NOT_ASSESSED') for (const x of a.reasons) count(s.reasons, x)
    for (const x of new Set(a.signals.map(v => v.signal))) count(s.signals, x)
    if (a.rise) count(s.rises, a.rise.origin)
    if (a.status === 'NOT_ASSESSED') continue
    const line = lines.get(r.j) ?? { corpus_id: journals.get(r.j), years: {} }
    line.years[t] = { status: a.status, priority: a.priority, reasons: a.reasons, category: r.category, items: r.items, citations: r.citations, self: r.self, bulk: r.bulk, signals: a.signals.map(x => Object.fromEntries(Object.entries(x).map(([k, v]) => [k, k === 'source' ? corpusOf(v) : round(v)]))), ...(a.rise ? { rise: { origin: a.rise.origin, ratio: round(a.rise.ratio) } } : {}) }
    lines.set(r.j, line)
  }
  s.self_limit = Object.fromEntries([...usual].map(([c, u]) => [c ?? 'all', round(u.self)]).sort(([a], [b]) => a.localeCompare(b)))
  summary.years[t] = s
}
const body = [...lines.values()].sort((a, b) => (a.corpus_id < b.corpus_id ? -1 : 1)).map(l => JSON.stringify(l)).join('\n') + '\n'
writeFileSync(join(out, 'signals.jsonl.gz'), gzipSync(body))
summary.signals_sha256 = createHash('sha256').update(body).digest('hex')
writeFileSync(join(out, 'summary.json'), JSON.stringify(summary, null, 2) + '\n')
console.log(JSON.stringify(summary, null, 2))
