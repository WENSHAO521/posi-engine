#!/usr/bin/env node
/**
 * Compares a run of compute.mjs with the published values and with variants of itself. Totals only; names no journal.
 *
 *   node scripts/indicators/validate.mjs --run <out of compute.mjs> --graph <dir> --subjects <dir> --registration <doi-registration.jsonl> --data <posi-data checkout> --out <validation.json> [--only <section,section>]
 *
 * --only runs some sections and keeps the others of an --out made from the same run.
 * --subjects also holds journal-subjects-*.jsonl.gz (classify-journals.mjs).
 */
import { readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { gunzipSync } from 'node:zlib'
import { arg, readJsonl } from '../global/lib.mjs'
import { openDuck } from '../graph/duck.mjs'
import { meanInterval, WINDOWS } from '../../src/indicators/definitions.mjs'
import { groupsSql, itemsSql, meanCitationsSql, normalizedImpactSql, normalizedItemsSql, subjectItemsSql } from '../../src/indicators/indicators-sql.mjs'

const run = arg('run'), graph = arg('graph'), subjects = arg('subjects'), data = arg('data')
if (!run || !graph || !subjects || !data || !arg('registration') || !arg('out')) { console.error('Usage: --run <dir> --graph <dir> --subjects <dir> --registration <jsonl> --data <posi-data> --out <json>'); process.exit(1) }
const summary = JSON.parse(readFileSync(join(run, 'summary.json'), 'utf-8')), year = summary.metric_year, first = JSON.parse(readFileSync(join(graph, 'graph.json'), 'utf-8')).citing_years[0]
const db = await openDuck({ tmp: join(run, 'spill'), memory: arg('memory', '10GB') }), ITEMS = `'${run}/items.parquet'`
const classes = Object.entries(summary.observability.classes).filter(([, c]) => c.observable).map(([k]) => k)
await db.run(`CREATE TEMP TABLE registration AS SELECT doi, any_value(agency) AS agency FROM read_json('${arg('registration')}', columns = {doi: 'VARCHAR', agency: 'VARCHAR'}) GROUP BY doi`)
const gz = path => JSON.parse(gunzipSync(readFileSync(path)).toString('utf-8'))
const r3 = v => (typeof v === 'number' ? Number(v.toPrecision(4)) : v), tidy = o => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, r3(v)]))
const load = (name, columns, rows) => db.run(`CREATE OR REPLACE TEMP TABLE ${name} AS SELECT * FROM (SELECT unnest(from_json('${JSON.stringify(rows).replaceAll("'", "''")}', '[${JSON.stringify(columns)}]'), recursive := true))`)
const report = { run_sha256: summary.indicators_sha256, metric_year: year }
const only = arg('only')?.split(',')
if (only) { const kept = JSON.parse(readFileSync(arg('out'), 'utf-8')); if (kept.run_sha256 !== report.run_sha256) throw new Error('--out was made from another run'); Object.assign(report, kept) }
const section = async (name, f) => { if (only && !only.includes(name)) return; const t = Date.now(); report[name] = await f(); console.error(`${name}: ${((Date.now() - t) / 1000).toFixed(0)} s`) }

/** How two values order the same journals. `cat` null compares all together; percentiles are mid-rank, within the category. */
async function agreement(sql) {
  const r = await db.one(`WITH p AS (${sql}), x AS (SELECT * FROM p WHERE a IS NOT NULL AND b IS NOT NULL),
    q AS (SELECT cat, a, b, rank() OVER (ORDER BY a) + (count(*) OVER (PARTITION BY a) - 1) / 2 AS ra, rank() OVER (ORDER BY b) + (count(*) OVER (PARTITION BY b) - 1) / 2 AS rb,
      count(*) OVER (PARTITION BY cat) AS n,
      100 * (rank() OVER (PARTITION BY cat ORDER BY a) - 1 + count(*) OVER (PARTITION BY cat, a) / 2) / count(*) OVER (PARTITION BY cat) AS pa,
      100 * (rank() OVER (PARTITION BY cat ORDER BY b) - 1 + count(*) OVER (PARTITION BY cat, b) / 2) / count(*) OVER (PARTITION BY cat) AS pb FROM x)
    SELECT count(*) AS journals, corr(ra, rb) AS rank_correlation, median(a) AS median_a, median(b) AS median_b, median(b / nullif(a, 0)) AS median_ratio,
      count(*) FILTER (cat IS NOT NULL AND n >= 20) AS in_categories, median(abs(pa - pb)) FILTER (cat IS NOT NULL AND n >= 20) AS median_percentile_shift,
      quantile_cont(abs(pa - pb), 0.9) FILTER (cat IS NOT NULL AND n >= 20) AS p90_percentile_shift,
      avg((least(floor(pa / 25), 3) = least(floor(pb / 25), 3))::INT) FILTER (cat IS NOT NULL AND n >= 20) AS same_quarter FROM q`)
  return tidy(r)
}

// Journals and published values under the current corpus id.
const lines = gunzipSync(readFileSync(join(run, 'indicators.jsonl.gz'))).toString('utf-8').trim().split('\n').map(l => JSON.parse(l))
await load('new', { corpus_id: 'VARCHAR', pci: 'DOUBLE', pci_s: 'VARCHAR', pci5: 'DOUBLE', pci5_s: 'VARCHAR', pcs: 'DOUBLE', pcs_s: 'VARCHAR', pcs_n: 'BIGINT', pnci: 'DOUBLE', pnci_s: 'VARCHAR', pnci_n: 'BIGINT', pnci_self: 'DOUBLE' },
  lines.map(l => ({ corpus_id: l.corpus_id, pci: l.pci.value, pci_s: l.pci.status, pci5: l.pci_5yr.value, pci5_s: l.pci_5yr.status, pcs: l.pcs.value, pcs_s: l.pcs.status, pcs_n: l.pcs.items, pnci: l.pnci.value, pnci_s: l.pnci.status, pnci_n: l.pnci.items, pnci_self: l.pnci.self_share ?? null })))
await db.run(`CREATE TEMP TABLE ids AS SELECT DISTINCT j, corpus_id FROM '${graph}/journal-sources.parquet' WHERE corpus_id IS NOT NULL`)
const known = new Set(lines.map(l => l.corpus_id)), successor = new Map(readJsonl(join(data, 'audits/next-generation-phase-1-2026-12/corpus-successors.jsonl')).map(r => [r.old_id, r.successor]))
const seen = new Set(), oldIds = []
const current = id => (known.has(id) ? id : known.has(successor.get(id)) ? successor.get(id) : null)
const published = gz(join(data, 'rankings/citation/citation-ranking-2026.json.gz')).records
const place = rows => rows.flatMap(r => { const id = current(r.journal_id); if (!id) { oldIds.push(r.journal_id); return [] } if (seen.has(id)) return []; seen.add(id); return [{ ...r, corpus_id: id }] })
await load('pub', { corpus_id: 'VARCHAR', cat: 'VARCHAR', pnci: 'DOUBLE', pcs: 'DOUBLE', n: 'BIGINT', status: 'VARCHAR' },
  place(published).map(r => ({ corpus_id: r.corpus_id, cat: r.ranking_category_id, pnci: r.pnci, pcs: r.pcs, n: r.eligible_citable_items, status: r.citation_ranking_status })))
report.published_journals = { total: published.length, found: seen.size, not_found: oldIds.length }
const files = d => readdirSync(d, { withFileTypes: true }).flatMap(e => (e.isDirectory() ? files(join(d, e.name)) : [join(d, e.name)]))
const pci = files(join(data, 'audits/pjr-seed-corpus/pjr-seed-corpus-global993-2026/pci')).map(f => JSON.parse(readFileSync(f, 'utf-8')))
// The PCI records use the permanent POSI-J ids; the corpus may still hold the same journal under its ISSN id.
const map = readFileSync(join(data, 'registry/journal-id-map.csv'), 'utf-8').trim().split('\n').map(l => l.split(','))
const issnOf = new Map(map.slice(1).filter(r => r[1] === 'issn_l').map(r => [r[0], r[2]]))
await load('pubpci', { corpus_id: 'VARCHAR', pci: 'DOUBLE', pci5: 'DOUBLE', n: 'BIGINT', capped: 'BOOLEAN' }, pci.flatMap(r => { const id = current(r.journal_id) ?? current(`ISSNL-${issnOf.get(r.journal_id)}`); return id ? [{ corpus_id: id, pci: r.pci, pci5: r.pci_5yr, n: r.pci_citable_items, capped: r.pci_5yr_numerator_capped }] : [] }))
await load('subj', { corpus_id: 'VARCHAR', cat: 'VARCHAR', conf: 'VARCHAR' }, gunzipSync(readFileSync(join(subjects, readdirSync(subjects).find(f => /^journal-subjects-.*\.gz$/.test(f))))).toString('utf-8').trim().split('\n').map(l => { const s = JSON.parse(l); return { corpus_id: s.posi_id, cat: s.primary, conf: s.confidence } }))

await section('pci_against_published', async () => ({
  journals_with_published_pci: (await db.one('SELECT count(*) AS n FROM pubpci WHERE pci IS NOT NULL')).n,
  pci: await agreement(`SELECT p.pci AS a, n.pci AS b, NULL::VARCHAR AS cat FROM pubpci p JOIN new n USING (corpus_id)`),
  pci_items: await agreement(`SELECT p.n AS a, m.items AS b, NULL::VARCHAR AS cat FROM pubpci p JOIN ids USING (corpus_id) JOIN (${meanCitationsSql(ITEMS, WINDOWS.pci(year), first)}) m USING (j)`),
  pci_every_scholarly_citation: await agreement(`SELECT p.pci AS a, m.citations / m.items AS b, NULL::VARCHAR AS cat FROM pubpci p JOIN ids USING (corpus_id) JOIN (${meanCitationsSql(ITEMS, WINDOWS.pci(year), first, 'a')}) m USING (j)`),
  pci_5yr_not_capped: await agreement(`SELECT p.pci5 AS a, n.pci5 AS b, NULL::VARCHAR AS cat FROM pubpci p JOIN new n USING (corpus_id) WHERE NOT p.capped`),
}))

// The published 2026 edition: items of 2022 to 2025, cited until September 2026. The same window on the graph shows what the data change alone does.
const old = { items: [year - 3, year], citing: [year - 3, year + 1] }
await section('pcs_against_published', async () => ({
  items: await agreement(`SELECT p.n AS a, m.items AS b, p.cat FROM pub p JOIN ids USING (corpus_id) JOIN (${meanCitationsSql(ITEMS, old, first)}) m USING (j) WHERE p.status = 'official'`),
  published_window_every_scholarly_citation: await agreement(`SELECT p.pcs AS a, m.citations / m.items AS b, p.cat FROM pub p JOIN ids USING (corpus_id) JOIN (${meanCitationsSql(ITEMS, old, first, 'a')}) m USING (j) WHERE p.status = 'official'`),
  published_window_every_scholarly_citation_median_ratio_by_language: Object.fromEntries((await db.rows(`WITH l AS (SELECT j, max_by(lang, (n, lang)) AS lang FROM (SELECT j, lang, count(*) AS n FROM '${graph}/journal-works-*.parquet' WHERE eligible AND lang IS NOT NULL AND y BETWEEN ${old.items[0]} AND ${old.items[1]} GROUP BY j, lang) GROUP BY j)
    SELECT lang, median(m.citations / m.items / p.pcs) AS r FROM pub p JOIN ids USING (corpus_id) JOIN (${meanCitationsSql(ITEMS, old, first, 'a')}) m USING (j) JOIN l USING (j) WHERE p.status = 'official' AND p.pcs > 0 GROUP BY 1 HAVING count(*) >= 150 ORDER BY 2 DESC`)).map(r => [r.lang, r3(r.r)])),
  published_window: await agreement(`SELECT p.pcs AS a, m.citations / m.items AS b, p.cat FROM pub p JOIN ids USING (corpus_id) JOIN (${meanCitationsSql(ITEMS, old, first)}) m USING (j) WHERE p.status = 'official'`),
  pcs_2: await agreement(`SELECT p.pcs AS a, n.pcs AS b, p.cat FROM pub p JOIN new n USING (corpus_id) WHERE p.status = 'official' AND n.pcs_s = 'STANDARD'`),
}))

const SUBJ = `(SELECT w, categories AS cats, weights, category, discipline FROM '${subjects}/work-subjects-*.parquet')`
/** PNCI under another window or another way to give items a subject; one row per journal. */
async function variant(name, subjectSql, window) {
  await db.run(`CREATE OR REPLACE TEMP TABLE vsi AS ${subjectItemsSql(ITEMS, subjectSql, window, first)}`)
  await db.run(`CREATE OR REPLACE TEMP TABLE vg AS ${groupsSql('vsi', 'ids')}`)
  await db.run(`CREATE OR REPLACE TEMP TABLE v_${name} AS SELECT ids.corpus_id, m.* FROM (${normalizedImpactSql(`(${normalizedItemsSql('vsi', 'vg')})`)}) m JOIN ids USING (j)`)
}
const byJournal = (table, col) => `(SELECT i.w, [s.${col}] AS cats, [1.0::FLOAT] AS weights FROM ${ITEMS} i JOIN ids USING (j) JOIN ${table} s USING (corpus_id) WHERE s.${col} IS NOT NULL)`
const against = (table, where = '') => agreement(`SELECT p.pnci AS a, v.value AS b, p.cat FROM pub p JOIN ${table} v USING (corpus_id) WHERE p.status = 'official' ${where}`)
await section('pnci_against_published', async () => {
  await variant('data', byJournal('pub', 'cat'), old)
  await variant('window', byJournal('pub', 'cat'), WINDOWS.pnci(year))
  return {
    step_1_published_method_on_the_graph: await against('v_data'),
    step_2_and_new_window: await against('v_window'),
    step_3_and_subjects_of_publications: await agreement(`SELECT p.pnci AS a, n.pnci AS b, p.cat FROM pub p JOIN new n USING (corpus_id) WHERE p.status = 'official' AND n.pnci_s = 'STANDARD'`),
  }
})
const HEAD = `new n JOIN subj s USING (corpus_id)`, STD = `n.pnci_s = 'STANDARD' AND s.conf = 'high'`
await section('pnci_subject_assignment', async () => {
  await variant('journal', byJournal('subj', 'cat'), WINDOWS.pnci(year))
  await variant('primary', `(SELECT w, [category] AS cats, [1.0::FLOAT] AS weights FROM ${SUBJ})`, WINDOWS.pnci(year))
  await variant('discipline', `(SELECT w, [coalesce(discipline, category)] AS cats, [1.0::FLOAT] AS weights FROM ${SUBJ})`, WINDOWS.pnci(year))
  await variant('subfield', `(SELECT w, [subfield::VARCHAR] AS cats, [1.0::FLOAT] AS weights FROM '${graph}/journal-works-*.parquet' WHERE subfield IS NOT NULL)`, WINDOWS.pnci(year))
  const o = {}
  for (const k of ['journal', 'primary', 'discipline', 'subfield']) o[k] = await agreement(`SELECT n.pnci AS a, v.value AS b, s.cat FROM ${HEAD} JOIN v_${k} v USING (corpus_id) WHERE ${STD}`)
  return o
})
await section('groups', async () => {
  const g = `'${run}/groups.parquet'`
  return {
    groups: tidy(await db.one(`SELECT count(*) AS n, count(*) FILTER (items < 50 OR mean = 0) AS not_usable, min(items) FILTER (items >= 50) AS smallest_usable, max(se / mean) FILTER (items >= 50 AND mean > 0) AS largest_relative_error, count(*) FILTER (items >= 50 AND se / mean > 0.1) AS relative_error_over_10_percent FROM ${g} WHERE ty IS NOT NULL`)),
    items_in_groups_over_10_percent: (await db.one(`SELECT sum(items)::BIGINT AS n FROM ${g} WHERE ty IS NOT NULL AND se / mean > 0.1`)).n,
    expected_articles_by_year: await db.rows(`SELECT y, round(min(mean), 3) AS lowest, round(median(mean), 3) AS median, round(max(mean), 3) AS highest FROM ${g} WHERE ty = 'article' AND items >= 1000 GROUP BY y ORDER BY y`),
    mean_of_all_items_in_population: r3((await db.one(`SELECT avg(v) AS m FROM '${run}/normalized.parquet' WHERE j IN (SELECT j FROM ids) AND j IN (SELECT j FROM '${run}/normalized.parquet' GROUP BY j HAVING avg(obs::INT) >= 0.9)`)).m),
  }
})

await section('counting_rules', async () => {
  const w = WINDOWS.pcs(year), base = `JOIN ids USING (corpus_id) JOIN subj s USING (corpus_id)`
  await db.run(`CREATE TEMP TABLE confw AS SELECT k.j, count(*)::INTEGER AS items, coalesce(sum(CASE WHEN k.retracted THEN 0 ELSE c.t END), 0)::BIGINT AS citations FROM '${graph}/journal-works-*.parquet' k LEFT JOIN (SELECT w, sum(nj) AS t FROM '${graph}/work-citations-*.parquet' WHERE cy <= ${year} GROUP BY w) c USING (w)
    WHERE k.ty = 'conference-paper' AND k.y BETWEEN ${w.items[0]} AND ${w.items[1]} GROUP BY k.j`)
  const pcsRows = `(${meanCitationsSql(ITEMS, w, first)})`
  return {
    every_scholarly_citation: await agreement(`SELECT n.pcs AS a, m.citations / m.items AS b, s.cat FROM new n ${base} JOIN (${meanCitationsSql(ITEMS, w, first, 'a')}) m USING (j) WHERE n.pcs_s = 'STANDARD' AND s.conf = 'high'`),
    every_scholarly_citation_ratio_by_field: Object.fromEntries((await db.rows(`SELECT s.cat, sum(m.citations) / sum(k.citations) AS r FROM new n ${base} JOIN (${meanCitationsSql(ITEMS, w, first, 'a')}) m USING (j) JOIN ${pcsRows} k USING (j) WHERE s.conf = 'high' GROUP BY 1 HAVING count(*) >= 100 ORDER BY 2 DESC`)).map(r => [r.cat, r3(r.r)])),
    without_self_citations: await agreement(`SELECT n.pcs AS a, (m.citations - m.self) / m.items AS b, s.cat FROM new n ${base} JOIN ${pcsRows} m USING (j) WHERE n.pcs_s = 'STANDARD' AND s.conf = 'high'`),
    self_citation_rate: tidy(await db.one(`SELECT median(self / citations) AS median, quantile_cont(self / citations, 0.9) AS p90, count(*) FILTER (self / citations > 0.5) AS over_half, count(*) AS journals FROM new JOIN ids USING (corpus_id) JOIN ${pcsRows} m USING (j) WHERE pcs_s = 'STANDARD' AND citations >= 50`)),
    conference_papers: {
      journals_with_any: (await db.one('SELECT count(*) AS n FROM confw JOIN ids USING (j)')).n,
      value_only_with_them: (await db.one(`SELECT count(*) AS n FROM confw c JOIN ids USING (j) JOIN new n USING (corpus_id) WHERE c.items + n.pcs_n >= 20 AND n.pcs_s IN ('NOT_APPLICABLE', 'INSUFFICIENT_DATA')`)).n,
      standard_journals: await agreement(`SELECT n.pcs AS a, (m.citations + c.citations) / (m.items + c.items) AS b, NULL::VARCHAR AS cat FROM new n JOIN ids USING (corpus_id) JOIN ${pcsRows} m USING (j) JOIN confw c USING (j) WHERE n.pcs_s = 'STANDARD'`),
    },
    retracted: tidy(await db.one(`SELECT count(*) FILTER (retracted) AS items, sum(lost)::BIGINT AS citations_not_counted, count(DISTINCT j) FILTER (retracted) AS journals FROM ${ITEMS} WHERE y BETWEEN ${w.items[0]} AND ${w.items[1]}`)),
    duplicates_left_out: tidy(await db.one(`SELECT count(*) AS items, coalesce(sum(t), 0)::BIGINT AS citations FROM '${graph}/journal-works-*.parquet' k LEFT JOIN (SELECT w, sum(nj) AS t FROM '${graph}/work-citations-*.parquet' WHERE cy <= ${year} GROUP BY w) USING (w) WHERE duplicate AND y BETWEEN ${w.items[0]} AND ${w.items[1]}`)),
  }
})

await section('stability', async () => {
  const bands = `CASE WHEN m.items < 20 THEN '10-19' WHEN m.items < 50 THEN '20-49' WHEN m.items < 200 THEN '50-199' WHEN m.items < 1000 THEN '200-999' ELSE '1000+' END`
  await db.run(`CREATE TEMP TABLE one_out AS SELECT ids.corpus_id, m.normalized AS items, m.value, m.sd, (m.value * m.normalized - x.top) / (m.normalized - 1) AS without_top FROM (${normalizedImpactSql(`'${run}/normalized.parquet'`)}) m JOIN (SELECT j, max(v) AS top FROM '${run}/normalized.parquet' GROUP BY j) x USING (j) JOIN ids USING (j) JOIN new n USING (corpus_id) WHERE n.pnci_s IN ('STANDARD', 'PROVISIONAL') AND m.normalized > 9`)
  const byYear = async (k, y) => {
    await db.parquet(itemsSql(`'${graph}/journal-works-*.parquet'`, `'${graph}/work-citations-*.parquet'`, WINDOWS[k](y).items, [first, y], { registration: 'registration', classes }), join(run, `earlier-${k}.parquet`))
    return agreement(`SELECT p.citations / p.items AS a, m.citations / m.items AS b, s.cat FROM (${meanCitationsSql(`'${run}/earlier-${k}.parquet'`, WINDOWS[k](y), first)}) p JOIN (${meanCitationsSql(ITEMS, WINDOWS[k](year), first)}) m USING (j) JOIN ids USING (j) JOIN subj s USING (corpus_id) JOIN new n USING (corpus_id) WHERE p.items >= 20 AND s.conf = 'high' AND n.${k}_s = 'STANDARD'`)
  }
  return {
    pci_year_before: await byYear('pci', year - 1), pcs_year_before: await byYear('pcs', year - 1),
    pnci_without_most_cited_item: await db.rows(`WITH m AS (SELECT o.*, s.cat, 100 * (percent_rank() OVER (PARTITION BY s.cat ORDER BY value) - percent_rank() OVER (PARTITION BY s.cat ORDER BY without_top)) AS d FROM one_out o JOIN subj s USING (corpus_id) WHERE s.conf = 'high' AND value > 0)
      SELECT ${bands} AS items, count(*) AS journals, round(median(1 - without_top / value), 3) AS median_fall, round(quantile_cont(1 - without_top / value, 0.9), 3) AS p90_fall, round(median(abs(d)), 1) AS median_percentile_shift, round(quantile_cont(abs(d), 0.9), 1) AS p90_percentile_shift FROM m GROUP BY 1 ORDER BY min(m.items)`),
    pnci_interval_width: await db.rows(`SELECT ${bands} AS items, count(*) AS journals, round(median(exp(2 * 1.96 * sd / sqrt(m.items) / value)), 2) AS median_upper_over_lower FROM one_out m WHERE value > 0 GROUP BY 1 ORDER BY min(m.items)`),
  }
})

// What a journal loses in its category when the citations of a share of its items cannot be seen.
await section('hidden_citations', async () => {
  const o = {}
  for (const h of [0.1, 0.25, 0.5]) o[h] = tidy(await db.one(`WITH x AS (SELECT s.cat, n.pnci AS v FROM ${HEAD} WHERE ${STD} AND n.pnci > 0 QUALIFY count(*) OVER (PARTITION BY s.cat) >= 20),
    r AS (SELECT cat, id, own, 100 * sum(own) OVER (PARTITION BY cat ORDER BY v RANGE BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW) / sum(own) OVER (PARTITION BY cat) AS place
      FROM (SELECT cat, v, 1 AS own, row_number() OVER (ORDER BY cat, v) AS id FROM x UNION ALL SELECT cat, v * ${1 - h}, 0, row_number() OVER (ORDER BY cat, v) FROM x))
    SELECT count(*) AS journals, median(a.place - b.place) AS median_percentile_fall, quantile_cont(a.place - b.place, 0.9) AS p90_percentile_fall FROM r a JOIN r b USING (id) WHERE a.own = 1 AND b.own = 0`))
  return o
})

// Do the intervals hold the mean of the whole journal when only n of its items are drawn?
await section('interval_check', async () => {
  const js = await db.rows(`WITH big AS (SELECT j, count(v) AS n FROM '${run}/normalized.parquet' WHERE v IS NOT NULL GROUP BY j HAVING count(v) BETWEEN 1000 AND 5000), pick AS (SELECT j FROM big ORDER BY hash(j) LIMIT 300)
    SELECT j, to_json(list(v ORDER BY w))::VARCHAR AS v FROM '${run}/normalized.parquet' JOIN pick USING (j) WHERE v IS NOT NULL GROUP BY j ORDER BY j`)
  let seed = 7; const rnd = () => { seed = (seed + 0x6D2B79F5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32 }
  const mean = a => a.reduce((x, y) => x + y, 0) / a.length, o = {}
  for (const n of [20, 50, 200]) {
    const hit = { log: 0, plain: 0, bootstrap: 0 }; let all = 0
    for (const { v } of js) { const vals = JSON.parse(v), truth = mean(vals)
      for (let k = 0; k < 10; k++) {
        const s = Array.from({ length: n }, () => vals[Math.floor(rnd() * vals.length)]), m = mean(s), sd = Math.sqrt(s.reduce((a, x) => a + (x - m) ** 2, 0) / (n - 1)), se = sd / Math.sqrt(n)
        all++
        const ci = meanInterval(m, sd, n), inside = (a, b) => truth >= a && truth <= b
        if (ci && inside(...ci)) hit.log++
        if (inside(m - 1.96 * se, m + 1.96 * se)) hit.plain++
        const b = Array.from({ length: 200 }, () => { let t = 0; for (let i = 0; i < n; i++) t += s[Math.floor(rnd() * n)]; return t / n }).sort((x, y) => x - y)
        if (inside(b[4], b[194])) hit.bootstrap++
      } }
    o[n] = { draws: all, ...Object.fromEntries(Object.entries(hit).map(([k, x]) => [k, r3(x / all)])) }
  }
  return { journals: js.length, share_of_intervals_holding_the_mean: o }
})

// Where expected citations are few, a journal's citations to itself can carry it far up.
await section('pnci_self_citations', async () => db.rows(`WITH x AS (SELECT s.cat, n.pnci_self AS self, percent_rank() OVER (PARTITION BY s.cat ORDER BY n.pnci) AS p, count(*) OVER (PARTITION BY s.cat) AS size FROM ${HEAD} WHERE ${STD})
  SELECT CASE WHEN p >= 0.95 THEN 'top 5%' WHEN p >= 0.75 THEN 'next 20%' ELSE 'others' END AS place_in_category, count(*) AS journals, round(median(self), 3) AS median_self_share, count(*) FILTER (self > 0.5) AS over_half,
    count(*) FILTER (self > 0.5 AND cat[1:2] IN ('P5', 'P6')) AS over_half_in_social_sciences_and_humanities FROM x WHERE size >= 20 GROUP BY 1 ORDER BY min(p) DESC`))

// Item counts far from the published ones: other document types, and what each source files under the journal.
await section('items_far_from_published', async () => tidy(await db.one(`SELECT count(*) AS journals, count(*) FILTER (n.pcs_n < 0.5 * p.n) AS under_half, count(*) FILTER (n.pcs_n < 0.5 * p.n AND n.pcs_s IN ('STANDARD', 'PROVISIONAL')) AS under_half_with_a_value,
  count(*) FILTER (n.pcs_n > 2 * p.n) AS over_twice, count(*) FILTER (n.pcs_n > 2 * p.n AND n.pcs_s = 'STANDARD') AS over_twice_standard FROM pub p JOIN new n USING (corpus_id) WHERE p.status = 'official'`)))

// Who gets a value: by main language of the items, and for the journals of related parties beside the others.
await section('who_gets_a_value', async () => {
  const langs = await db.rows(`WITH l AS (SELECT j, max_by(lang, (n, coalesce(lang, ''))) AS lang FROM (SELECT j, lang, count(*) AS n FROM '${graph}/journal-works-*.parquet' WHERE eligible AND y BETWEEN ${year - 3} AND ${year} GROUP BY j, lang) GROUP BY j)
    SELECT coalesce(lang, 'unknown') AS lang, count(*) AS journals, ${['pci', 'pcs', 'pnci'].map(k => `round(avg((${k}_s IN ('STANDARD', 'PROVISIONAL'))::INT), 3) AS ${k}`).join(', ')}, round(median(pnci), 3) AS median_pnci FROM new JOIN ids USING (corpus_id) JOIN l USING (j) GROUP BY 1 HAVING count(*) >= 200 ORDER BY 2 DESC`)
  const core = JSON.parse(readFileSync(join(data, 'corpus/core-collection.json'), 'utf-8')), parties = JSON.parse(readFileSync(join(data, 'governance/related-parties.json'), 'utf-8'))
  const related = new Map(parties.parties.flatMap(p => p.publisher_names.map(n => [n, p.relation]))), byId = new Map(lines.map(l => [l.corpus_id, l])), groups = {}
  for (const c of core.filter(x => x.collection_status !== 'withdrawn')) {
    const g = (groups[related.get(c.publisher) ?? 'other'] ??= { journals: 0, in_the_graph: 0, with_items: 0, pci: 0, pcs: 0, pnci: 0 })
    const l = [c.posi_id, ...[c.issn_online, c.issn_print].filter(Boolean).map(i => `ISSNL-${i}`)].map(i => byId.get(i)).find(Boolean)
    g.journals++
    if (l) { g.in_the_graph++; if (l.pcs.items) g.with_items++; for (const k of ['pci', 'pcs', 'pnci']) if (l[k].value != null) g[k]++ }
  }
  const old = `SELECT count(*) AS n FROM pub WHERE status IN ('official', 'provisional')`
  const joint = await db.one(`SELECT count(*) FILTER (p.status IN ('official', 'provisional') AND n.pnci IS NOT NULL) AS both, count(*) FILTER (p.status IN ('official', 'provisional') AND n.pnci IS NULL) AS published_only, count(*) FILTER (coalesce(p.pnci IS NULL, true) AND n.pnci IS NOT NULL) AS new_only FROM new n LEFT JOIN pub p USING (corpus_id)`)
  return { by_language: langs, core_collection_with_a_value: groups, ranked_in_the_published_edition: (await db.one(old)).n, ...joint }
})
writeFileSync(arg('out'), JSON.stringify(report, null, 2) + '\n')
console.log(JSON.stringify(report, null, 1))
