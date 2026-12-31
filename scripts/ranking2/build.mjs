#!/usr/bin/env node
/**
 * Shadow Citation Ranking 2.0 from an indicator run and the benchmark snapshot made from it (posi-data
 * CITATION-RANK-2.0-SPEC.md). Publishes nothing.
 *
 *   node scripts/ranking2/build.mjs --snapshot <benchmark snapshot with journals.jsonl.gz> --run <out of indicators/compute.mjs> --graph <dir>
 *     --subjects <dir with work-subjects-*.parquet> --out <dir>
 *
 * Writes ranking.jsonl.gz (one line per journal with a rank or a position, and per benchmark journal without one) and summary.json.
 */
import { createHash } from 'node:crypto'
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { basename, join } from 'node:path'
import { gunzipSync, gzipSync } from 'node:zlib'
import { arg } from '../global/lib.mjs'
import { openDuck } from '../graph/duck.mjs'
import { RANKING_THRESHOLDS, ZONES_VERSION } from '../../src/evaluation.mjs'
import { snapshotFindings } from '../../src/benchmark/snapshot.mjs'
import { MAX_TIED_SHARE, POSITION_AGREEMENT, RANK_SHADOW_VERSION, rankEdition } from '../../src/ranking2/rank.mjs'
import { resampleRanks } from '../../src/ranking2/resample.mjs'

const dir = arg('snapshot'), run = arg('run'), graph = arg('graph'), subjects = arg('subjects'), out = arg('out')
if (!dir || !run || !graph || !subjects || !out) { console.error('Usage: --snapshot --run --graph --subjects --out'); process.exit(1) }
mkdirSync(out, { recursive: true })
const sha = v => createHash('sha256').update(v).digest('hex'), unzip = p => gunzipSync(readFileSync(p)).toString('utf-8'), lines = t => t.split('\n').filter(Boolean).map(l => JSON.parse(l))

const list = unzip(join(dir, 'journals.jsonl.gz')), files = Object.fromEntries(readdirSync(dir).filter(f => f.endsWith('.json')).map(f => [f, readFileSync(join(dir, f), 'utf-8')]))
const findings = snapshotFindings(basename(dir), files, list)
if (findings.length) throw new Error(findings.join('\n'))
const manifest = JSON.parse(files['manifest.json']), body = unzip(join(run, 'indicators.jsonl.gz'))
if (sha(body) !== manifest.inputs.find(i => i.role === 'indicators').sha256) throw new Error('the indicators are not those the snapshot was made from')
const value = new Map(lines(body).map(r => [r.corpus_id, r.pnci.value]))

const db = await openDuck({ tmp: join(out, 'spill'), memory: arg('memory', '10GB') })
await db.run(`CREATE TEMP TABLE js AS SELECT DISTINCT j, corpus_id FROM '${graph}/journal-sources.parquet' WHERE corpus_id IS NOT NULL`)
// Categories of the publications in the window, each publication counting once: what a journal without one certain category is placed by.
const shares = Map.groupBy(await db.rows(`SELECT corpus_id, category, sum(weight) AS share FROM (SELECT j, unnest(s.categories) AS category, unnest(s.weights)::DOUBLE AS weight FROM '${run}/normalized.parquet' n JOIN '${subjects}/work-subjects-*.parquet' s USING (w)) JOIN js USING (j) GROUP BY ALL ORDER BY corpus_id, share DESC, category`), r => r.corpus_id)
const journals = lines(list).map(r => ({ id: r.corpus_id, value: value.get(r.corpus_id) ?? null, benchmark: r.benchmark, category: r.category, left_at: r.left_at,
  subjects: r.evaluation_eligible && !r.benchmark ? shares.get(r.corpus_id)?.map(({ category, share }) => ({ category, share })) : undefined }))
const rows = rankEdition(journals)

const ranked = rows.filter(r => r.rank != null), values = await db.doubles(`SELECT v FROM (SELECT corpus_id, w, v FROM '${run}/normalized.parquet' JOIN js USING (j) WHERE v IS NOT NULL) ORDER BY corpus_id, w`)
const at = new Map(); { let from = 0; for (const { corpus_id, n } of await db.rows(`SELECT corpus_id, count(*)::INTEGER AS n FROM '${run}/normalized.parquet' JOIN js USING (j) WHERE v IS NOT NULL GROUP BY 1 ORDER BY 1`)) { at.set(corpus_id, [from, from + n]); from += n } }
const draws = Number(arg('draws', 200)), again = resampleRanks(ranked.map(r => ({ id: r.id, category: r.category, quartile: r.quartile, from: at.get(r.id)[0], to: at.get(r.id)[1] })), values, { draws })
for (const r of ranked) Object.assign(r, { percentile_range: again.get(r.id).range, quartile_held: again.get(r.id).held })

const kept = rows.filter(r => r.status !== 'not_ranked' || r.category), text = kept.map(r => JSON.stringify(r)).join('\n') + '\n'
writeFileSync(join(out, 'ranking.jsonl.gz'), gzipSync(text))
const tally = (l, key) => Object.fromEntries([...Map.groupBy(l, key)].sort(([a], [b]) => (String(a) < String(b) ? -1 : 1)).map(([k, v]) => [String(k), v.length])), positions = rows.filter(r => r.status === 'position_only')
const summary = {
  shadow: true, metric_year: manifest.metric_year, versions: { ranking: RANK_SHADOW_VERSION, zones: ZONES_VERSION, indicator: manifest.ranking_indicator, benchmark: manifest.method, ...manifest.versions },
  snapshot: { id: manifest.snapshot_id, manifest_sha256: sha(files['manifest.json']), journal_list_sha256: manifest.journal_list.sha256_uncompressed }, indicators_sha256: sha(body),
  parameters: { category_minimum: RANKING_THRESHOLDS.categoryQuartile, zone_provisional: RANKING_THRESHOLDS.categoryProvisionalZone, zone_standard: RANKING_THRESHOLDS.categoryOfficialZone, max_tied_share: MAX_TIED_SHARE, position_agreement: POSITION_AGREEMENT, draws },
  status: tally(rows, r => r.status), not_ranked_benchmark: tally(rows.filter(r => r.category && r.rank == null), r => r.reason), quartiles: tally(ranked, r => r.quartile), zones: tally(ranked, r => r.zone ?? 'none'),
  positions: { journals: positions.length, quartiles: tally(positions, r => r.quartile ?? 'none') },
  categories: [...Map.groupBy(ranked, r => r.category)].sort().map(([category, l]) => ({ category, journals: l.length, tied: l.filter(r => r.tied).length, largest_tied_group: Math.max(...l.map(r => r.tied + 1)), quartiles: tally(l, r => r.quartile) })),
  ranking_sha256: sha(text),
}
writeFileSync(join(out, 'summary.json'), JSON.stringify(summary, null, 1) + '\n')
console.log(JSON.stringify({ ...summary, categories: summary.categories.length }, null, 1))
