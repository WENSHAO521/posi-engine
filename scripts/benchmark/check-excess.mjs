#!/usr/bin/env node
/**
 * Journals whose inventory holds more Crossref works than Crossref counts for them: are the extra works another
 * journal's? Looks up two works of 60 journals in each band at Crossref and compares the ISSNs.
 *
 *   node scripts/benchmark/check-excess.mjs --run <out of indicators/compute.mjs> --graph <dir> --corpus <global-corpus.json.gz>
 */
import { readFileSync } from 'node:fs'
import { gunzipSync } from 'node:zlib'
import { arg, getJson } from '../global/lib.mjs'
import { openDuck } from '../graph/duck.mjs'

const graph = arg('graph'), db = await openDuck({ memory: '8GB' }), out = {}, jobs = []
const issns = new Map(JSON.parse(gunzipSync(readFileSync(arg('corpus'))).toString('utf-8')).map(r => [r.posi_id, r.issns]))
await db.run(`CREATE TEMP TABLE q AS SELECT corpus_id, j, inventory.ratio AS r FROM read_json('${graph}/journal-quality.jsonl.gz', sample_size = -1)
  JOIN (SELECT DISTINCT corpus_id, j FROM '${graph}/journal-sources.parquet') USING (corpus_id) JOIN read_json('${arg('run')}/indicators.jsonl.gz', sample_size = -1) i USING (corpus_id) WHERE i.pnci.value IS NOT NULL`)
for (const [band, where] of [['0.9 to 1.1', 'r BETWEEN 0.9 AND 1.1'], ['1.1 to 1.5', 'r > 1.1 AND r <= 1.5'], ['1.5 to 2', 'r > 1.5 AND r <= 2'], ['over 2', 'r > 2']]) {
  for (const r of await db.rows(`WITH s AS (SELECT * FROM q WHERE ${where} ORDER BY hash(corpus_id) LIMIT 60) SELECT corpus_id, doi FROM (
    SELECT s.corpus_id, k.doi, row_number() OVER (PARTITION BY k.j ORDER BY hash(k.w)) AS nth FROM '${graph}/journal-works-*.parquet' k JOIN s USING (j) WHERE k.y BETWEEN 2021 AND 2024 AND k.eligible AND k.doi IS NOT NULL AND k.reg & 1 <> 0) WHERE nth <= 2`)) jobs.push({ band, ...r })
}
await Promise.all([1, 2, 3, 4, 5].map(async () => {
  for (let p; (p = jobs.shift());) {
    let verdict
    try { const found = (await getJson(`https://api.crossref.org/works/${encodeURIComponent(p.doi)}`, { maxAttempts: 3 })).message.ISSN ?? []; verdict = !found.length ? 'no_issn_in_record' : found.some(i => issns.get(p.corpus_id).includes(i)) ? 'this_journal' : 'another_journal' } catch { verdict = 'request_failed' }
    (out[p.band] ??= {})[verdict] = (out[p.band][verdict] ?? 0) + 1
  }
}))
console.log(JSON.stringify(out, null, 1))
