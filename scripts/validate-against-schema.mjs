#!/usr/bin/env node
/**
 * validate-against-schema.mjs
 *
 * Validates every committed journals/core/**\/*.json and
 * journals/discovered/*.jsonl record,
 * metrics/**\/*.json record, and rankings/**\/*.json record (each a JSON
 * array of 1+ ranking records for one journal) in a posi-data checkout
 * against that repo's own schema/journal.schema.json,
 * schema/metric.schema.json, and schema/ranking.schema.json — real ajv
 * validation (draft 2020-12), not a hand-rolled required-field check.
 * Also checks that corpus/core-collection.json and journals/core agree on
 * each journal's title and alternate titles, and that no alternate title
 * repeats the title. Also checks that no posi_id is duplicated across
 * journals/core + journals/discovered, that registry/superseded-ids.csv
 * satisfies the supersession invariants, and that any DOI recorded on a
 * journal record is well-formed and unique after normalization (a missing
 * DOI is missing data, not an error). A check that cannot run at all
 * (missing/corrupt directory or file) is an error, never a silent skip:
 * "skipped" must not be able to produce ALL VALID. Exits non-zero if
 * anything fails, so it's usable as a CI gate (posi-data's validate
 * workflow).
 *
 * Usage:
 *   node scripts/validate-against-schema.mjs /path/to/posi-data [--data-dir /path/to/metrics-and-rankings-root]
 *
 * `--data-dir` lets the metrics/rankings tree being checked live somewhere
 * other than the posi-data checkout itself (e.g. a staging/sample-output
 * directory) while schema/ and journals/discovered/ are still read from
 * the posi-data checkout — see run-pjr-seed-pipeline.mjs's
 * --metrics-rankings-output-dir for why that split exists.
 */
import { snapshotFindings } from '../src/benchmark/snapshot.mjs'
import Ajv2020 from 'ajv/dist/2020.js'
import addFormats from 'ajv-formats'
import { readFileSync, readdirSync, existsSync } from 'fs'
import { gunzipSync } from 'zlib'
import { join } from 'path'
import { titleKey, alternateTitleText } from '../src/global-index.mjs'
import { issnIntegrityFindings, findingKey, journalCodeAliasConflicts, parseOpenIssues } from '../src/issn-integrity.mjs'
import { duplicateJournalIdFindings, doiFindings, parseSupersessionCsv } from '../src/data-integrity.mjs'
import { validateSupersessionRows } from '../src/migration/supersession.mjs'
import { lineageFindings } from '../src/identity/journal-identity.mjs'
import { taxonomyFindings } from '../src/subjects/taxonomy.mjs'
import { TOPICS } from '../src/subjects/classify.mjs'
import { governanceFindings } from '../src/governance.mjs'

function arg(name, fallback = null) {
  const i = process.argv.indexOf(`--${name}`)
  return i !== -1 ? process.argv[i + 1] : fallback
}

const posiDataDir = process.argv[2]
if (!posiDataDir) {
  console.error('Usage: node scripts/validate-against-schema.mjs /path/to/posi-data [--data-dir /path/to/metrics-and-rankings-root]')
  process.exit(1)
}
const dataDir = arg('data-dir', posiDataDir)
const ajv = new Ajv2020({ strict: false, allErrors: true })
addFormats(ajv)

const journalSchema = JSON.parse(readFileSync(join(posiDataDir, 'schema/journal.schema.json'), 'utf-8'))
const metricSchema = JSON.parse(readFileSync(join(posiDataDir, 'schema/metric.schema.json'), 'utf-8'))
const rankingSchema = JSON.parse(readFileSync(join(posiDataDir, 'schema/ranking.schema.json'), 'utf-8'))

const validateJournal = ajv.compile(journalSchema)
const validateMetric = ajv.compile(metricSchema)
const validateRanking = ajv.compile(rankingSchema)
const validatePcsEdition = ajv.compile(JSON.parse(readFileSync(join(posiDataDir, 'schema/pcs-edition.schema.json'), 'utf-8')))
const validateCitationRecord = ajv.compile(JSON.parse(readFileSync(join(posiDataDir, 'schema/citation-ranking.schema.json'), 'utf-8')))

let errors = 0

// Every journal record seen, for the cross-collection checks below
// (duplicate posi_id, DOI uniqueness). Collected while the schema checks
// read the records, so no file is read twice for these.
const journalIdEntries = []
const doiEntries = []
function collectJournalIdentity(obj, source, collection) {
  journalIdEntries.push({ id: obj.id, source, collection })
  for (const field of ['doi', 'DOI', 'sample_doi']) {
    if (obj[field] !== undefined) doiEntries.push({ doi: obj[field], source: `${source} (${field})`, id: obj.id })
  }
}

function walk(dir) {
  let out = []
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, entry.name)
    if (entry.isDirectory()) out = out.concat(walk(p))
    else if (entry.name.endsWith('.json')) out.push(p)
  }
  return out
}

// journals/core/**/*.json
const coreRecords = new Map()
try {
  let count = 0
  for (const f of walk(join(posiDataDir, 'journals/core'))) {
    const obj = JSON.parse(readFileSync(f, 'utf-8'))
    count++
    coreRecords.set(obj.id, obj)
    collectJournalIdentity(obj, f, 'core')
    if (!validateJournal(obj)) {
      errors++
      console.log(`INVALID journal ${f}:`, JSON.stringify(validateJournal.errors))
    }
  }
  console.log(`Validated ${count} journal records in journals/core`)
} catch (e) { errors++; console.log('INVALID journals/core check could not run:', e.message) }

// corpus/core-collection.json agrees with journals/core on titles
try {
  const corpus = JSON.parse(readFileSync(join(posiDataDir, 'corpus/core-collection.json'), 'utf-8'))
  const texts = j => (j.alternate_titles ?? []).map(a => alternateTitleText(a))
  let count = 0
  for (const j of corpus) {
    const rec = coreRecords.get(j.posi_id)
    if (!rec) continue
    count++
    const problems = []
    if (rec.title !== j.title) problems.push(`title "${j.title}" in corpus/core-collection.json, "${rec.title}" in journals/core`)
    if (JSON.stringify(texts(rec)) !== JSON.stringify(texts(j))) problems.push(`alternate_titles differ between corpus/core-collection.json and journals/core`)
    for (const t of texts(j)) if (titleKey(t) === titleKey(j.title)) problems.push(`alternate title "${t}" repeats the title`)
    if (problems.length) {
      errors++
      console.log(`INCONSISTENT journal ${j.posi_id}: ${problems.join('; ')}`)
    }
  }
  console.log(`Checked titles of ${count} Core Collection journals`)
} catch (e) { errors++; console.log('INVALID core-collection title check could not run:', e.message) }

// taxonomy/psc: every version file is well formed, current.json names one that exists, and the level 3 draft defines
// every code the shadow crosswalk uses.
try {
  const dir = join(posiDataDir, 'taxonomy/psc'), files = readdirSync(dir).filter(f => /^v.*\.json$/.test(f))
  const validateCategory = ajv.compile(JSON.parse(readFileSync(join(posiDataDir, 'schema/category.schema.json'), 'utf-8')))
  const current = JSON.parse(readFileSync(join(dir, 'current.json'), 'utf-8')).file
  const problems = files.includes(current) ? [] : [`current.json names ${current}, which is not there`]
  for (const f of files) {
    const taxonomy = JSON.parse(readFileSync(join(dir, f), 'utf-8'))
    for (const c of taxonomy.categories) if (!validateCategory(c)) problems.push(`${f} ${c.code}: ${JSON.stringify(validateCategory.errors)}`)
    const targets = f === 'v1.1-draft.json' ? [...TOPICS.values()].map(t => t.psc).filter(Boolean) : []
    problems.push(...taxonomyFindings(taxonomy, targets).map(p => `${f}: ${p}`))
  }
  for (const p of problems) { errors++; console.log(`INVALID taxonomy ${p}`) }
  console.log(`Validated ${files.length} taxonomy files`)
} catch (e) { errors++; console.log('INVALID taxonomy check could not run:', e.message) }

// journals/discovered/*.jsonl
try {
  const jsonlFiles = readdirSync(join(posiDataDir, 'journals/discovered')).filter(f => f.endsWith('.jsonl'))
  for (const f of jsonlFiles) {
    // An empty batch file is a valid zero-record output (materialization
    // scripts write one when there is nothing to write), not a parse error.
    const lines = readFileSync(join(posiDataDir, 'journals/discovered', f), 'utf-8').split('\n').filter(l => l.trim())
    let count = 0
    for (const line of lines) {
      const obj = JSON.parse(line)
      const valid = validateJournal(obj)
      count++
      collectJournalIdentity(obj, `${f} ${obj.id}`, 'discovered')
      if (!valid) {
        errors++
        console.log(`INVALID journal ${obj.id}:`, JSON.stringify(validateJournal.errors))
      }
    }
    console.log(`Validated ${count} journal records in ${f}`)
  }
} catch (e) { errors++; console.log('INVALID journals/discovered check could not run:', e.message) }

// Duplicate posi_id across journals/core + journals/discovered: the id
// namespace is shared, and a Map keyed by id would silently overwrite a
// duplicate instead of reporting it. Severity follows how posi-data loads
// records (core first, first wins): a duplicate inside core is an error;
// core shadowing a discovered copy, or the same id in several discovered
// batches, is reported for review with a total count, because that state
// exists in production data and needs cleanup, not silent acceptance.
try {
  const { errors: dupErrors, reviews: dupReviews } = duplicateJournalIdFindings(journalIdEntries)
  for (const f of dupErrors) { errors++; console.log(`INVALID journal identity: ${f}`) }
  for (const f of dupReviews.slice(0, 20)) console.log(`REVIEW journal identity: ${f}`)
  if (dupReviews.length > 20) console.log(`... and ${dupReviews.length - 20} more shadowed/duplicate posi_id record(s) under review`)
  console.log(`Checked posi_id uniqueness across ${journalIdEntries.length} core+discovered journal records: ${dupErrors.length} error(s), ${dupReviews.length} under review`)
} catch (e) { errors++; console.log('INVALID posi_id uniqueness check could not run:', e.message) }

// DOI format/uniqueness for any DOI recorded on a journal record, after
// normalization (resolver prefix and case do not make a second DOI).
// Records without a DOI field are not findings: missing is not malformed.
try {
  const findings = doiFindings(doiEntries)
  for (const f of findings) { errors++; console.log(`INVALID DOI: ${f}`) }
  console.log(`Checked ${doiEntries.length} recorded journal DOI(s) for format and uniqueness`)
} catch (e) { errors++; console.log('INVALID DOI check could not run:', e.message) }

// registry/superseded-ids.csv invariants (no self-supersession, no
// duplicate old id, no chains, every surviving id exists) in the main
// gate, not only in one-off migration scripts. An absent file is stated
// explicitly; a present-but-invalid file is an error.
try {
  const supersededFile = join(posiDataDir, 'registry/superseded-ids.csv')
  if (!existsSync(supersededFile)) {
    console.log('No registry/superseded-ids.csv in this posi-data; supersession invariants not checked')
  } else {
    const rows = parseSupersessionCsv(readFileSync(supersededFile, 'utf-8'))
    const registryFile = join(posiDataDir, 'registry/journal-id-map.csv')
    let knownPosiIds
    if (existsSync(registryFile)) {
      const lines = readFileSync(registryFile, 'utf-8').split('\n')
      const idIdx = lines[0].split(',').map(h => h.trim()).indexOf('posi_id')
      if (idIdx === -1) throw new Error('registry/journal-id-map.csv header has no posi_id column')
      knownPosiIds = new Set(lines.slice(1).map(l => (l.split(',')[idIdx] ?? '').trim()).filter(Boolean))
    } else {
      knownPosiIds = new Set(journalIdEntries.map(e => e.id).filter(Boolean))
    }
    const { valid, errors: supersessionErrors } = validateSupersessionRows(rows, { knownPosiIds })
    if (!valid) for (const e of supersessionErrors) { errors++; console.log(`INVALID superseded-ids.csv: ${e}`) }
    else console.log(`Checked ${rows.length} supersession row(s): all invariants pass`)
  }
} catch (e) { errors++; console.log('INVALID supersession check could not run:', e.message) }

// registry/journal-lineage.jsonl: each event against schema/journal-lineage.schema.json, naming registered journals
// only. A posi-data without the schema has no lineage registry yet; with the schema, the file must be there.
try {
  const schemaFile = join(posiDataDir, 'schema/journal-lineage.schema.json')
  if (!existsSync(schemaFile)) {
    console.log('No schema/journal-lineage.schema.json in this posi-data; journal lineage not checked')
  } else {
    const validateLineage = ajv.compile(JSON.parse(readFileSync(schemaFile, 'utf-8')))
    const events = readFileSync(join(posiDataDir, 'registry/journal-lineage.jsonl'), 'utf-8').split('\n').filter(l => l.trim()).map(l => JSON.parse(l))
    const registered = new Set(readFileSync(join(posiDataDir, 'registry/journal-id-map.csv'), 'utf-8').split('\n').slice(1).map(l => l.split(',')[0].trim()).filter(Boolean))
    for (const e of events) if (!validateLineage(e)) { errors++; console.log(`INVALID lineage ${e.event_id}:`, JSON.stringify(validateLineage.errors)) }
    for (const f of lineageFindings(events, registered)) { errors++; console.log(`INVALID lineage ${f}`) }
    console.log(`Validated ${events.length} journal lineage event(s)`)
  }
} catch (e) { errors++; console.log('INVALID journal lineage check could not run:', e.message) }

// governance/: the methodology, related-party, decision and review registers against schema/governance.schema.json, and
// against each other, the Core Collection and this engine's version constants (GOVERNANCE-1.0.md). A posi-data without
// the schema has no governance registers yet; with the schema, every file must be there.
try {
  const schemaFile = join(posiDataDir, 'schema/governance.schema.json')
  if (!existsSync(schemaFile)) {
    console.log('No schema/governance.schema.json in this posi-data; governance registers not checked')
  } else {
    const schema = JSON.parse(readFileSync(schemaFile, 'utf-8'))
    ajv.addSchema(schema)
    const read = f => readFileSync(join(posiDataDir, 'governance', f), 'utf-8')
    const load = (name, def) => {
      const validate = ajv.getSchema(`${schema.$id}#/$defs/${def}`)
      const items = name.endsWith('.jsonl') ? read(name).split('\n').filter(l => l.trim()).map(l => JSON.parse(l)) : [JSON.parse(read(name))]
      for (const item of items) if (!validate(item)) { errors++; console.log(`INVALID governance/${name} ${item.decision_id ?? item.review_id ?? ''}:`, JSON.stringify(validate.errors)) }
      return items
    }
    const before = errors
    const [{ methods }] = load('methodologies.json', 'methodologies')
    const [{ parties }] = load('related-parties.json', 'related_parties')
    const decisions = load('decisions.jsonl', 'decision')
    const reviews = load('reviews.jsonl', 'review')
    const [status] = load('review-status.json', 'review_status')
    // Contradictions are only worth reporting between files that have the right shape.
    if (errors === before) {
      const engineVersions = new Map()
      for (const { engine_constant: c } of methods.filter(m => m.status === 'in_force' && m.engine_constant)) {
        engineVersions.set(`${c.module}#${c.export}`, (await import(new URL(`../${c.module}`, import.meta.url)))[c.export])
      }
      const core = JSON.parse(readFileSync(join(posiDataDir, 'corpus/core-collection.json'), 'utf-8'))
      for (const f of governanceFindings({ methods, parties, decisions, reviews, status, core, engineVersions })) { errors++; console.log(`INVALID governance ${f}`) }
    }
    console.log(`Checked governance registers: ${methods.length} methods, ${parties.length} related parties, ${decisions.length} decisions, ${reviews.length} independent reviews`)
  }
} catch (e) { errors++; console.log('INVALID governance check could not run:', e.message) }

// metrics/**/*.json
try {
  const files = walk(join(dataDir, 'metrics'))
  let count = 0
  for (const f of files) {
    const obj = JSON.parse(readFileSync(f, 'utf-8'))
    const valid = validateMetric(obj)
    count++
    if (!valid) {
      errors++
      console.log(`INVALID metric ${f}:`, JSON.stringify(validateMetric.errors))
    }
  }
  console.log(`Validated ${count} metric records`)
} catch (e) { errors++; console.log('INVALID metrics check could not run:', e.message) }

// rankings/**/*.json (each file is an array of ranking records)
try {
  const files = walk(join(dataDir, 'rankings'))
  let count = 0
  for (const f of files) {
    const arr = JSON.parse(readFileSync(f, 'utf-8'))
    if (!Array.isArray(arr)) continue // edition summaries, not per-journal ranking records
    for (const obj of arr) {
      const valid = validateRanking(obj)
      count++
      if (!valid) {
        errors++
        console.log(`INVALID ranking in ${f}:`, JSON.stringify(validateRanking.errors))
      }
    }
  }
  console.log(`Validated ${count} ranking records`)
} catch (e) { errors++; console.log('INVALID rankings check could not run:', e.message) }

// rankings/citation/citation-ranking-<year>.json[.gz]: the POSI Citation Ranking editions
// ({ ...edition fields, records: [...] }), each record against citation-ranking.schema.json.
// (The per-journal ranking check above only reads plain .json arrays, so it never sees these.)
try {
  const dir = join(dataDir, 'rankings/citation')
  const editions = existsSync(dir) ? readdirSync(dir).filter(f => /^citation-ranking-\d{4}\.json(\.gz)?$/.test(f)) : []
  if (editions.length === 0) console.log('No Citation Ranking edition found in rankings/citation')
  for (const f of editions) {
    const raw = readFileSync(join(dir, f))
    const edition = JSON.parse((f.endsWith('.gz') ? gunzipSync(raw) : raw).toString('utf-8'))
    // A missing or empty records array is an unusable edition, not an edition of zero records.
    if (!Array.isArray(edition.records) || edition.records.length === 0) {
      errors++
      console.log(`INVALID Citation Ranking edition ${f}: records must be a non-empty array`)
      continue
    }
    let count = 0
    let invalid = 0
    for (const rec of edition.records) {
      count++
      if (!validateCitationRecord(rec)) {
        errors++
        if (++invalid <= 20) console.log(`INVALID citation ranking record ${rec.journal_id} in ${f}:`, JSON.stringify(validateCitationRecord.errors))
      }
    }
    if (invalid > 20) console.log(`... and ${invalid - 20} more invalid records in ${f}`)
    console.log(`Validated ${count} Citation Ranking records in ${f}`)
  }
} catch (e) { errors++; console.log('INVALID Citation Ranking edition:', e.message) }

// rankings/pcs-q/pcs-q-<year>.json[.gz]: the PCS editions, against pcs-edition.schema.json.
try {
  const dir = join(dataDir, 'rankings/pcs-q')
  const editions = existsSync(dir) ? readdirSync(dir).filter(f => /^pcs-q-\d{4}\.json(\.gz)?$/.test(f)) : []
  if (editions.length === 0) console.log('No PCS edition found in rankings/pcs-q')
  for (const f of editions) {
    const raw = readFileSync(join(dir, f))
    const edition = JSON.parse((f.endsWith('.gz') ? gunzipSync(raw) : raw).toString('utf-8'))
    if (!validatePcsEdition(edition)) {
      // One line per distinct problem, not one per record: a bad field repeats across 158,000 records.
      const seen = new Map()
      for (const err of validatePcsEdition.errors) {
        const key = `${err.instancePath.replace(/\/records\/\d+/, '/records/*')} ${err.message}`
        seen.set(key, (seen.get(key) ?? 0) + 1)
      }
      errors++
      for (const [key, n] of [...seen].slice(0, 20)) console.log(`INVALID PCS edition ${f}: ${key} (${n}x)`)
    }
    console.log(`Validated ${Array.isArray(edition.records) ? edition.records.length : 0} PCS records in ${f}`)
  }
} catch (e) { errors++; console.log('INVALID PCS edition:', e.message) }

// screening/discovered-screening.jsonl: the screening data of discovered journals, against
// schema/screening.schema.json, with valid journal ids and an unambiguous code or alias for every URL.
// Skipped while posi-data has no such schema.
try {
  const schemaFile = join(posiDataDir, 'schema/screening.schema.json')
  const dataFile = join(posiDataDir, 'screening/discovered-screening.jsonl')
  if (existsSync(schemaFile) && existsSync(dataFile)) {
    const validateScreening = ajv.compile(JSON.parse(readFileSync(schemaFile, 'utf-8')))
    const knownIds = new Set()
    const collect = (dir) => {
      for (const e of readdirSync(dir, { withFileTypes: true })) {
        const p = join(dir, e.name)
        if (e.isDirectory()) collect(p)
        else if (e.name.endsWith('.json')) knownIds.add(JSON.parse(readFileSync(p, 'utf-8')).id)
      }
    }
    collect(join(posiDataDir, 'journals/core'))
    for (const f of readdirSync(join(posiDataDir, 'journals/discovered')).filter(f => f.endsWith('.jsonl'))) {
      for (const line of readFileSync(join(posiDataDir, 'journals/discovered', f), 'utf-8').split('\n')) if (line.trim()) knownIds.add(JSON.parse(line).id)
    }
    const ids = new Set(), codes = new Set()
    const screening = []
    let count = 0
    for (const line of readFileSync(dataFile, 'utf-8').split('\n')) {
      if (!line.trim()) continue
      const obj = JSON.parse(line)
      count++
      if (!validateScreening(obj)) { errors++; console.log(`INVALID screening ${obj.posi_id}:`, JSON.stringify(validateScreening.errors)); continue }
      if (!knownIds.has(obj.posi_id)) { errors++; console.log(`INVALID screening ${obj.posi_id}: no journal record has this id`) }
      if (ids.has(obj.posi_id)) { errors++; console.log(`INVALID screening ${obj.posi_id}: listed twice`) }
      if (codes.has(obj.journal_code)) { errors++; console.log(`INVALID screening ${obj.posi_id}: journal_code ${obj.journal_code} is already used`) }
      ids.add(obj.posi_id); codes.add(obj.journal_code)
      screening.push(obj)
    }
    for (const conflict of journalCodeAliasConflicts(screening)) {
      errors++
      console.log(`INVALID screening: ${conflict}`)
    }
    console.log(`Validated ${count} screening records`)
  }
} catch (e) { errors++; console.log('INVALID screening:', e.message) }

// ISSN integrity across journals/core and journals/discovered: every check digit right, and no ISSN on two
// live ids (registry/superseded-ids.csv lists the ids that are no longer live). A finding already in the review
// queue, audits/data-quality/issn-integrity/open-issues.csv, is a warning; a new one is an error. Without the
// queue every finding is only reported, as with the other checks posi-data does not have the files for yet.
try {
  const records = []
  const collect = (dir) => {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      const p = join(dir, e.name)
      if (e.isDirectory()) collect(p)
      else if (e.name.endsWith('.json')) records.push(JSON.parse(readFileSync(p, 'utf-8')))
    }
  }
  collect(join(posiDataDir, 'journals/core'))
  for (const f of readdirSync(join(posiDataDir, 'journals/discovered')).filter(f => f.endsWith('.jsonl'))) {
    for (const line of readFileSync(join(posiDataDir, 'journals/discovered', f), 'utf-8').split('\n')) if (line.trim()) records.push(JSON.parse(line))
  }
  const supersededFile = join(posiDataDir, 'registry/superseded-ids.csv')
  const superseded = new Set(existsSync(supersededFile)
    ? readFileSync(supersededFile, 'utf-8').split('\n').slice(1).map(l => l.split(',')[0].trim()).filter(Boolean)
    : [])
  const queueFile = join(posiDataDir, 'audits/data-quality/issn-integrity/open-issues.csv')
  const queue = existsSync(queueFile) ? parseOpenIssues(readFileSync(queueFile, 'utf-8')) : null
  const findings = issnIntegrityFindings(records, superseded)
  let open = 0
  for (const f of findings) {
    const text = f.kind === 'checksum' ? `${f.ids[0]} ${f.field} ${f.issn}: wrong check digit` : `${f.issn} is held by ${f.ids.join(' and ')}`
    if (!queue || queue.has(findingKey(f))) { open++; console.log(`REVIEW ISSN ${text}`) }
    else { errors++; console.log(`INVALID ISSN ${text} (not in the review queue)`) }
  }
  console.log(`Checked ISSNs of ${records.length} journal records: ${open} under review${queue ? '' : ' (no review queue in this posi-data; not enforced)'}`)
} catch (e) { errors++; console.log('INVALID ISSN integrity:', e.message) }

// Benchmark snapshots: every file is the one its manifest describes.
try {
  const root = join(posiDataDir, 'benchmarks')
  const dirs = existsSync(root) ? readdirSync(root, { withFileTypes: true }).filter(e => e.isDirectory()).map(e => e.name) : []
  for (const dir of dirs) {
    const files = Object.fromEntries(readdirSync(join(root, dir)).filter(f => f.endsWith('.json')).map(f => [f, readFileSync(join(root, dir, f), 'utf-8')]))
    for (const f of snapshotFindings(dir, files)) { errors++; console.log(`INVALID benchmark snapshot ${f}`) }
  }
  console.log(`Checked ${dirs.length} benchmark snapshots`)
} catch (e) { errors++; console.log('INVALID benchmark snapshots:', e.message) }

console.log(errors === 0 ? '\nALL VALID' : `\n${errors} INVALID RECORDS`)
process.exit(errors === 0 ? 0 : 1)
