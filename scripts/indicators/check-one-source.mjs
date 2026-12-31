#!/usr/bin/env node
/**
 * Citations that only OpenAlex reports: is the cited item really in the citing work's reference list at Crossref?
 * Sampled by how much of the cited journal's citations have OpenAlex as their only source, at most two per journal.
 *
 *   node scripts/indicators/check-one-source.mjs --run <out of compute.mjs> --graph <dir with edges-05.parquet> --out <json> [--n 70]
 */
import { writeFileSync } from 'node:fs'
import { arg, getJson } from '../global/lib.mjs'
import { openDuck } from '../graph/duck.mjs'

const run = arg('run'), graph = arg('graph'), n = Number(arg('n', 70)), db = await openDuck({ memory: '10GB' })
const key = s => String(s ?? '').toLowerCase().normalize('NFKC').replace(/[^\p{L}\p{N}]+/gu, '')
const sum = k => Array.from({ length: 4 }, (_, i) => `${k}${2022 + i}`).join(' + ')
await db.run(`CREATE TEMP TABLE shares AS SELECT j, sum(${sum('o')}) / sum(${sum('a')}) AS share FROM '${run}/items.parquet' WHERE doi AND y BETWEEN 2022 AND 2025 GROUP BY j HAVING sum(${sum('a')}) >= 50`)
await db.run(`CREATE TEMP TABLE jw AS SELECT w, j, y, doi FROM '${graph}/journal-works-*.parquet' WHERE doi IS NOT NULL AND reg & 1 <> 0 AND eligible AND y >= 2021`)
const pairs = []
for (const [from, to] of [[0, 0.3], [0.3, 0.5], [0.5, 0.7], [0.7, 0.8], [0.8, 1.01]]) pairs.push(...(await db.rows(`WITH e AS (
  SELECT cited, citing, t.doi AS cited_doi, k.doi AS citing_doi, row_number() OVER (PARTITION BY t.j ORDER BY hash(cited * 7 + citing)) AS nth
  FROM '${graph}/edges-05.parquet' e JOIN jw t ON t.w = e.cited JOIN jw k ON k.w = e.citing JOIN shares o ON o.j = t.j WHERE e.src = 1 AND NOT e.rec AND t.y BETWEEN 2022 AND 2025 AND share >= ${from} AND share < ${to})
  SELECT cited_doi, citing_doi FROM e WHERE nth <= 2 ORDER BY hash(cited + citing) LIMIT ${n}`)).map(p => ({ band: `${from}-${Math.min(to, 1)}`, ...p })))
const work = doi => getJson(`https://api.crossref.org/works/${encodeURIComponent(doi)}`, { maxAttempts: 4 }).then(j => j.message)
async function verdict({ cited_doi, citing_doi }) {
  let cited, citing
  try { [cited, citing] = await Promise.all([work(cited_doi), work(citing_doi)]) } catch { return 'request_failed' }
  const refs = citing.reference ?? [], title = key(cited.title?.[0]).slice(0, 60), author = key(cited.author?.[0]?.family)
  if (!refs.length) return 'no_list'
  if (refs.some(r => r.DOI?.toLowerCase() === cited_doi)) return 'doi_in_list'
  if (title.length < 8) return 'title_too_short'
  if (refs.some(r => key(r['article-title']).includes(title))) return 'article_title_in_list'
  // The list names a book of this title: the item is a review of it.
  if (refs.some(r => { const book = key(r['volume-title']); return book.length >= 8 && (book.includes(title) || title.includes(book.slice(0, 40))) })) return 'a_book_of_this_title'
  const text = refs.map(r => key(r.unstructured)).find(t => t.includes(title))
  return !text ? 'not_in_list' : !author || text.includes(author) ? 'text_in_list' : 'this_title_by_another_author'
}
const tally = {}, queue = [...pairs]
await Promise.all([1, 2, 3, 4].map(async () => { for (let p; (p = queue.shift());) { const v = await verdict(p); (tally[p.band] ??= {})[v] = (tally[p.band][v] ?? 0) + 1 } }))
const good = ['doi_in_list', 'article_title_in_list', 'text_in_list'], bad = ['a_book_of_this_title', 'this_title_by_another_author', 'not_in_list'], add = (t, ks) => ks.reduce((s, k) => s + (t[k] ?? 0), 0)
const report = Object.fromEntries(Object.entries(tally).sort().map(([b, t]) => [b, { ...t, confirmed: add(t, good), not_confirmed: add(t, bad) }]))
writeFileSync(arg('out'), JSON.stringify({ share_of_citations_only_in_openalex: report }, null, 2) + '\n')
console.log(JSON.stringify(report, null, 1))
