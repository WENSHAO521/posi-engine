#!/usr/bin/env node
/**
 * Checks the graph against counts it was not built from: for a random sample of journal works with a DOI, published
 * since the first citing year (so that the graph should hold every citation), the citing works Crossref and Europe PMC count.
 *
 *   node scripts/graph/validate-sample.mjs --graph <dir> --counts <work-counts.parquet> --out <json> [--n 120] [--seed 7]
 *
 * Half of the sample is drawn from works with 5 or more citations. Neither source is a truth: both also count works
 * published after the snapshot, and Europe PMC counts only citing works it holds.
 */
import { writeFileSync } from 'node:fs'
import { arg, getJson, MAILTO } from '../global/lib.mjs'
import { openDuck } from './duck.mjs'

const n = Number(arg('n', 120)), db = await openDuck()
// Every citing year, the snapshot's own year included: the other sources do not stop at the year work-counts stops at.
await db.run(`CREATE TEMP TABLE pool AS SELECT k.w, k.doi, k.y, k.reg, coalesce(c.n, 0) AS n FROM '${arg('counts')}' k LEFT JOIN (SELECT w, sum(n)::BIGINT AS n FROM '${arg('graph')}/work-citations-*.parquet' GROUP BY w) c ON c.w = k.w
  WHERE k.eligible AND NOT k.duplicate AND k.doi IS NOT NULL AND k.reg & 1 <> 0 AND k.y <= 2024`)
// hash() orders the works at random but always the same way.
const pick = (where, k) => db.rows(`SELECT * FROM pool WHERE ${where} ORDER BY hash(w + ${Number(arg('seed', 7))}) LIMIT ${k}`)
const sample = [...(await pick('n < 5', n / 2)), ...(await pick('n >= 5', n / 2))]
const rows = []
for (const s of sample) {
  const read = async (url, get) => { try { return get(await getJson(url, { maxAttempts: 4 })) } catch (e) { return { error: e.message.slice(0, 60) } } }
  const crossref = await read(`https://api.crossref.org/works/${encodeURIComponent(s.doi)}?mailto=${MAILTO}`, j => j.message['is-referenced-by-count'])
  const epmc = s.reg & 4 ? await read(`https://www.ebi.ac.uk/europepmc/webservices/rest/search?format=json&query=${encodeURIComponent(`DOI:"${s.doi}"`)}`, j => j.resultList.result[0]?.citedByCount ?? null) : null
  rows.push({ ...s, crossref, europe_pmc: epmc })
  await new Promise(r => setTimeout(r, 350))
}
const compare = key => {
  const r = rows.filter(x => typeof x[key] === 'number')
  const rank = v => { const o = [...v].sort((a, b) => a - b); return v.map(x => (o.indexOf(x) + o.lastIndexOf(x)) / 2) }
  const [a, b] = [rank(r.map(x => x.n)), rank(r.map(x => x[key]))], m = (r.length - 1) / 2
  const cov = (p, q) => p.reduce((t, v, i) => t + (v - m) * (q[i] - m), 0)
  return { works: r.length, graph: r.reduce((t, x) => t + x.n, 0), other: r.reduce((t, x) => t + x[key], 0), spearman: r.length > 2 ? cov(a, b) / Math.sqrt(cov(a, a) * cov(b, b)) : null, graph_lower: r.filter(x => x.n < x[key]).length, equal: r.filter(x => x.n === x[key]).length, graph_higher: r.filter(x => x.n > x[key]).length }
}
const out = { sample: rows.length, failed_requests: rows.filter(x => x.crossref?.error || x.europe_pmc?.error).length, crossref: compare('crossref'), europe_pmc: compare('europe_pmc'), rows }
writeFileSync(arg('out'), JSON.stringify(out, null, 1) + '\n')
console.log(JSON.stringify({ ...out, rows: undefined }, null, 2))
