#!/usr/bin/env node
/**
 * What the register would change in the shadow indicators, against the OpenAlex retraction flag they use now.
 * Reads the citation graph run; writes totals and per-journal differences, changes no indicator.
 *
 *   node scripts/updates/measure-policy.mjs --graph <dir> --register <register.jsonl.gz> --out <dir> [--year 2025]
 */
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { gzipSync } from 'node:zlib'
import { readLines } from './lib.mjs'
import { arg } from '../global/lib.mjs'
import { openDuck } from '../graph/duck.mjs'
import { ITEM_TYPES, WINDOWS } from '../../src/indicators/definitions.mjs'
import { countsSql } from '../../src/updates/policy.mjs'
import { firstDay } from '../../src/updates/register.mjs'

const graph = arg('graph'), out = arg('out'), year = Number(arg('year', 2025))
if (!graph || !out || !arg('register')) { console.error('Usage: --graph <dir> --register <register.jsonl.gz> --out <dir> [--year 2025]'); process.exit(1) }
mkdirSync(out, { recursive: true })
const db = await openDuck({ tmp: join(out, 'spill'), memory: arg('memory', '9GB') })

// One line per DOI of the register, and every DOI that is itself a notice.
const doiLines = [], notices = new Map()
for (const r of readLines(arg('register'))) {
  const back = r.status === 'retracted' || r.status === 'withdrawn'
  for (const doi of r.ids.doi ?? []) doiLines.push({ doi, status: r.status, back, back_on: firstDay(r.taken_back_on), certainty: r.certainty, sources: [...new Set(r.updates.flatMap(u => u.sources))].sort().join('+') })
  for (const u of r.updates) for (const k of u.notices) if (k.startsWith('doi:')) notices.set(k.slice(4), [...(notices.get(k.slice(4)) ?? []), u.kind])
}
const load = async (name, rows) => {
  const path = join(out, `${name}.jsonl`)
  writeFileSync(path, rows.map(r => JSON.stringify(r)).join('\n') + '\n')
  await db.run(`CREATE TEMP TABLE ${name} AS SELECT * FROM read_json_auto('${path}', sample_size = -1)`)
}
await load('reg', doiLines)
await load('notice', [...notices].map(([doi, kinds]) => ({ doi, kinds: [...new Set(kinds)].sort().join('+') })))

await db.run(`CREATE TEMP TABLE corpus AS SELECT j, min(corpus_id) AS corpus_id FROM '${graph}/journal-sources.parquet' WHERE corpus_id IS NOT NULL GROUP BY j`)
const ITEM = `ty IN (${ITEM_TYPES.map(t => `'${t}'`).join(', ')}) AND NOT duplicate`
await db.run(`CREATE TEMP TABLE jw AS
  SELECT k.w, k.j, k.y, k.d, k.ty, k.eligible, ${ITEM} AS item, k.retracted AS flag, r.doi IS NOT NULL AS registered, coalesce(r.back, false) AS back, r.back_on::DATE AS back_on, r.status, r.sources, n.kinds AS notice_of, k.j IN (SELECT j FROM corpus) AS in_corpus
  FROM '${graph}/journal-works-*.parquet' k LEFT JOIN reg r USING (doi) LEFT JOIN notice n USING (doi)
  WHERE k.retracted OR r.doi IS NOT NULL OR n.doi IS NOT NULL`)

const flags = await db.rows(`SELECT CASE WHEN flag AND back THEN 'both' WHEN flag THEN 'openalex_only' ELSE 'register_only' END AS who,
  count(*) AS works, count(*) FILTER (item) AS items, count(*) FILTER (item AND in_corpus) AS corpus_items,
  count(*) FILTER (item AND notice_of IS NOT NULL AND NOT back) AS items_that_are_notices, count(*) FILTER (item AND NOT back AND status IS NOT NULL) AS items_with_another_status
  FROM jw WHERE flag OR back GROUP BY 1 ORDER BY 1`)
const statuses = await db.rows(`SELECT status, count(*) AS works, count(*) FILTER (item) AS items, count(*) FILTER (item AND in_corpus) AS corpus_items, count(DISTINCT j) FILTER (item AND in_corpus) AS corpus_journals FROM jw WHERE registered GROUP BY 1 ORDER BY 2 DESC`)
const noticeItems = await db.rows(`SELECT notice_of, count(*) AS items, count(*) FILTER (flag) AS flagged_retracted FROM jw WHERE item AND notice_of IS NOT NULL AND NOT back AND in_corpus GROUP BY 1 ORDER BY 2 DESC LIMIT 12`)

// Relations that touch a work either side calls taken back; every other relation counts the same under both rules.
await db.run(`CREATE TEMP TABLE hit AS SELECT w FROM jw WHERE flag OR back`)
await db.run(`CREATE TEMP TABLE e AS SELECT cited, citing, y FROM '${graph}/edges-*.parquet' WHERE NOT rec AND (cited IN (SELECT w FROM hit) OR citing IN (SELECT w FROM hit))`)
await db.run(`CREATE TEMP TABLE ends AS SELECT w, j, y, d, eligible, ${ITEM} AS item FROM '${graph}/journal-works-*.parquet' WHERE w IN (SELECT cited FROM e UNION SELECT citing FROM e)`)
await db.run(`CREATE TEMP TABLE t AS
  SELECT a.j, a.y AS item_y, e.y AS cy, coalesce(ca.back, false) AS cited_back, coalesce(cb.back, false) AS citing_back,
    NOT coalesce(ca.flag, false) AND NOT coalesce(cb.flag, false) AS counts_now,
    ${countsSql({ citingBack: 'coalesce(cb.back, false)', citedBack: 'coalesce(ca.back, false)', backOn: 'ca.back_on', citedOn: 'b.d' })} AS counts_register
  FROM e JOIN ends a ON a.w = e.cited AND a.item JOIN ends b ON b.w = e.citing AND b.eligible
  LEFT JOIN jw ca ON ca.w = e.cited LEFT JOIN jw cb ON cb.w = e.citing`)
await db.run(`CREATE TEMP TABLE items AS SELECT k.w, k.j, k.y, k.retracted FROM '${graph}/journal-works-*.parquet' k WHERE ${ITEM} AND k.j IN (SELECT j FROM corpus) AND k.y BETWEEN ${year - 5} AND ${year}`)
await db.run(`CREATE TEMP TABLE base AS SELECT i.j, i.y, c.cy, sum(CASE WHEN i.retracted THEN 0 ELSE c.nj END)::BIGINT AS n FROM items i JOIN '${graph}/work-citations-*.parquet' c USING (w) GROUP BY ALL`)

const effect = {}, lines = []
for (const k of ['pci', 'pci_5yr', 'pcs']) {
  const { items: [a, b], citing: [c, d] } = WINDOWS[k](year)
  const rows = await db.rows(`WITH n AS (SELECT j, count(*) AS items FROM items WHERE y BETWEEN ${a} AND ${b} GROUP BY j),
    now AS (SELECT j, sum(n) AS cites FROM base WHERE y BETWEEN ${a} AND ${b} AND cy BETWEEN ${c} AND ${d} GROUP BY j),
    x AS (SELECT j, count(*) FILTER (counts_register AND NOT counts_now) AS added, count(*) FILTER (counts_now AND NOT counts_register) AS removed,
      count(*) FILTER (cited_back AND NOT citing_back AND NOT counts_register) AS to_back_after, count(*) FILTER (cited_back AND NOT citing_back AND counts_register) AS to_back_before, count(*) FILTER (citing_back) AS from_back
      FROM t WHERE item_y BETWEEN ${a} AND ${b} AND cy BETWEEN ${c} AND ${d} GROUP BY j)
    SELECT corpus.corpus_id, n.items::INTEGER AS items, coalesce(now.cites, 0)::BIGINT AS now, coalesce(x.added, 0) AS added, coalesce(x.removed, 0) AS removed, coalesce(x.to_back_after, 0) AS to_back_after, coalesce(x.to_back_before, 0) AS to_back_before, coalesce(x.from_back, 0) AS from_back
    FROM n JOIN corpus USING (j) LEFT JOIN now USING (j) LEFT JOIN x USING (j) ORDER BY corpus_id`)
  const sum = f => rows.reduce((s, r) => s + f(r), 0), big = rows.filter(r => r.items >= 20)
  const change = r => (r.added - r.removed) / r.items
  const over = f => big.filter(f).length
  effect[k] = {
    journals: rows.length, citations_now: sum(r => r.now), added: sum(r => r.added), removed: sum(r => r.removed),
    under_the_rule: { not_counted_from_taken_back: sum(r => r.from_back), not_counted_to_taken_back: sum(r => r.to_back_after), counted_before_taken_back: sum(r => r.to_back_before) },
    journals_changed: rows.filter(r => r.added !== r.removed).length, journals_with_20_items: big.length,
    changed_by_1_percent: over(r => r.now && Math.abs(r.added - r.removed) / r.now >= 0.01), changed_by_5_percent: over(r => r.now && Math.abs(r.added - r.removed) / r.now >= 0.05), changed_by_0_1: over(r => Math.abs(change(r)) >= 0.1),
    largest_rise: Math.max(...big.map(change)), largest_fall: Math.min(...big.map(change)),
  }
  for (const r of rows) if (r.added || r.removed) lines.push({ indicator: k, ...r })
}
writeFileSync(join(out, 'journal-differences.jsonl.gz'), gzipSync(lines.map(l => JSON.stringify(l) + '\n').join('')))
const result = { metric_year: year, flags, statuses, notices_counted_as_items: noticeItems, effect }
writeFileSync(join(out, 'measure.json'), JSON.stringify(result, null, 2) + '\n')
console.log(JSON.stringify(result, null, 2))
