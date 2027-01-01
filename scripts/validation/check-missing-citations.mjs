#!/usr/bin/env node
/**
 * Citations the graph lacks because the citing article has no reference list in the data: does the article itself print them?
 * Opens the citing article's page and looks for the title of the cited one. As a control it looks for the title of an
 * article cited by another work of the sample, which should not be there.
 *
 *   node scripts/validation/check-missing-citations.mjs --recall <out of measure-recall-by-group.mjs> --graph <dir> --cells "id;en, South-East Asia" --out <json> [--n 60]
 */
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { arg, getJson } from '../global/lib.mjs'
import { openDuck } from '../graph/duck.mjs'

const dir = arg('recall'), graph = arg('graph'), cells = arg('cells')?.split(';'), n = Number(arg('n', 60))
if (!dir || !graph || !cells || !arg('out')) { console.error('Usage: --recall <dir> --graph <dir> --cells <a;b> --out <json> [--n 60]'); process.exit(1) }
const db = await openDuck({ memory: '6GB' }), key = s => String(s ?? '').normalize('NFKD').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '')
// One relation per cited journal.
const pairs = await db.rows(`WITH k AS (SELECT doi, unnest(citing) AS citing FROM read_json('${join(dir, 'relations.jsonl')}', columns = {doi: 'VARCHAR', citing: 'VARCHAR[]'})),
  c AS (SELECT doi, max(refs) AS refs FROM '${graph}/journal-works-*.parquet' WHERE eligible AND NOT duplicate AND doi IN (SELECT citing FROM k) GROUP BY doi)
  SELECT s.corpus_id, s.doi, k.citing FROM k JOIN '${join(dir, 'sample.parquet')}' s USING (doi) JOIN c ON c.doi = k.citing WHERE s.cell IN (${cells.map(x => `'${x.replaceAll("'", "''")}'`).join(', ')}) AND coalesce(c.refs, 0) = 0
  QUALIFY row_number() OVER (PARTITION BY s.corpus_id ORDER BY hash(s.doi, k.citing)) = 1 ORDER BY hash(s.doi, 5) LIMIT ${n}`)
const path = doi => doi.split('/').map(encodeURIComponent).join('/')
for (const p of pairs) { p.title = key(await getJson(`https://api.crossref.org/works/${encodeURIComponent(p.doi)}`, { maxAttempts: 3 }).then(j => j.message.title?.[0]).catch(() => '')).slice(0, 60); await new Promise(r => setTimeout(r, 300)) }
const pages = new Map(), queue = [...pairs]
await Promise.all(Array.from({ length: 10 }, async () => { for (let p; (p = queue.shift());) pages.set(p, await fetch(`https://doi.org/${path(p.citing)}`, { signal: AbortSignal.timeout(25_000) }).then(r => (r.ok ? r.text() : '')).catch(() => '')) }))
const out = { cells, relations: pairs.length, page_opened: 0, page_prints_a_reference_list: 0, cited_title_in_it: 0, control_title_in_it: 0 }
pairs.forEach((p, i) => {
  const html = pages.get(p), text = key(html.replace(/<[^>]+>/g, ' '))
  if (text.length < 2000 || p.title.length < 20) return
  out.page_opened++
  if (!/references|daftarpustaka|referensi|bibliography/.test(text) || (html.match(/20[12]\d/g) ?? []).length <= 15) return
  out.page_prints_a_reference_list++
  const control = pairs[(i + 7) % pairs.length].title
  if (text.includes(p.title)) out.cited_title_in_it++
  if (control.length >= 20 && text.includes(control)) out.control_title_in_it++
})
writeFileSync(arg('out'), JSON.stringify(out, null, 1) + '\n'); console.log(out)
process.exit(0)
