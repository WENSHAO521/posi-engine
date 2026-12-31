/**
 * Annual benchmark snapshots: what one holds, whether it still agrees with its journal list, and what changed between
 * two. A snapshot is never edited; a correction is a new one that names the old. Pure functions, no I/O.
 */
import { createHash } from 'node:crypto'
import { composition } from './describe.mjs'
import { categoryUse, EXCLUSIONS } from './eligibility.mjs'

const count = (rows, test) => rows.reduce((n, r) => n + (test(r) ? 1 : 0), 0)

/** Sizes of the populations. They are nested, and none is a judgement of quality. */
export function populations(rows) {
  const sizes = categorySizes(rows), ranked = r => r.benchmark && categoryUse(sizes.get(r.category)) !== 'not_ranked'
  return {
    registry: rows.length, active: count(rows, r => r.active), evaluation_eligible: count(rows, r => r.evaluation_eligible),
    benchmark: count(rows, r => r.benchmark), benchmark_standard: count(rows, r => r.benchmark === 'standard'), benchmark_provisional: count(rows, r => r.benchmark === 'provisional'),
    ranking_eligible: count(rows, ranked), core_collection: count(rows, r => r.core), core_collection_in_benchmark: count(rows, r => r.core && r.benchmark),
  }
}

export function categorySizes(rows) {
  const sizes = new Map()
  for (const r of rows) if (r.benchmark) sizes.set(r.category, (sizes.get(r.category) ?? 0) + 1)
  return sizes
}

/** For every reason: journals that leave at it, and journals it applies to at all, whatever else does. */
export function exclusionCounts(rows) {
  return EXCLUSIONS.map(e => ({ ...e, left_here: count(rows, r => r.left_at === e.id), applies_to: count(rows, r => r.exclusions.includes(e.id)), only_reason: count(rows, r => r.exclusions.length === 1 && r.left_at === e.id) }))
}

/** By category. `left_out` counts active journals whose leading category this is, at any confidence, but which are not in its population. */
export function categoryTable(rows, names) {
  const out = new Map(Object.entries(names).map(([category, name]) => [category, { category, name, benchmark: 0, standard: 0, provisional: 0, items: 0, citations: 0, left_out: 0, left_out_for: { data: 0, subject: 0 } }]))
  const subject = new Set(EXCLUSIONS.filter(e => e.step === 'subject').map(e => e.id))
  for (const r of rows) {
    const c = out.get(r.leading_category)
    if (!c || !r.active) continue
    if (r.benchmark) { c.benchmark++; c[r.benchmark]++; c.items += r.items; c.citations += r.citations } else { c.left_out++; c.left_out_for[subject.has(r.left_at) ? 'subject' : 'data']++ }
  }
  return [...out.values()].map(c => ({ ...c, use: categoryUse(c.benchmark) })).sort((a, b) => (a.category < b.category ? -1 : 1))
}

/** Everything in a snapshot that follows from the journal list alone, so that verify can derive it again. */
export function derive(rows, names) {
  return {
    populations: populations(rows), exclusions: exclusionCounts(rows), categories: categoryTable(rows, names),
    composition: {
      region: composition(rows, r => r.region), country: composition(rows, r => r.country, { minimum: 100 }), language: composition(rows, r => r.language, { minimum: 100 }), subject: composition(rows, r => r.leading_category?.slice(0, 2)),
      items: composition(rows, r => r.items_band), age: composition(rows, r => r.age_band), publisher_journals: composition(rows, r => r.publisher_band), doi: composition(rows, r => r.doi_kind), access: composition(rows, r => r.access),
    },
  }
}

/** Two runs on the same inputs and rules give the same list, byte for byte. */
export const journalLine = r => JSON.stringify(r)

/**
 * Journals that joined, left or changed category, with the reason a journal left. Keys of the earlier list that are gone
 * are followed to their successor.
 * @param {{ id: string, category: string }[]} before
 * @param {object[]} after - rows of a snapshot
 * @param {Map<string, string>} successors - old key -> current key
 */
export function membershipChanges(before, after, successors = new Map()) {
  const now = new Map(after.map(r => [r.corpus_id, r])), seen = new Set()
  const out = { before: before.length, stayed: 0, stayed_other_category: 0, left: {}, gone: 0, merged: 0, joined: 0 }
  for (const b of before) {
    const id = now.has(b.id) ? b.id : successors.get(b.id), r = now.get(id)
    if (!r) { out.gone++; continue }
    if (seen.has(id)) { out.merged++; continue }
    seen.add(id)
    if (!r.benchmark) out.left[r.left_at] = (out.left[r.left_at] ?? 0) + 1
    else if (r.category === b.category) out.stayed++
    else out.stayed_other_category++
  }
  out.joined = count(after, r => r.benchmark && !seen.has(r.corpus_id))
  return out
}

const sha = text => createHash('sha256').update(text).digest('hex')

/**
 * What is wrong with a stored snapshot; empty when nothing is.
 * @param {string} folder - its folder name
 * @param {Record<string, string>} files - text by file name, manifest.json included
 * @param {string|null} [journals] - the journal list, when at hand: every total is then derived from it again
 */
export function snapshotFindings(folder, files, journals = null) {
  if (!files['manifest.json']) return [`${folder}: no manifest.json`]
  const manifest = JSON.parse(files['manifest.json']), out = []
  if (manifest.snapshot_id !== folder) out.push(`${folder}: the manifest names ${manifest.snapshot_id}`)
  if (manifest.replaces && !manifest.because) out.push(`${folder}: replaces ${manifest.replaces} without a reason`)
  for (const [name, expected] of Object.entries(manifest.files)) {
    if (files[name] == null) out.push(`${folder}: ${name} is missing`)
    else if (sha(files[name]) !== expected) out.push(`${folder}: ${name} is not the file the manifest describes`)
  }
  for (const name of Object.keys(files)) if (name !== 'manifest.json' && !(name in manifest.files)) out.push(`${folder}: ${name} is not in the manifest`)
  if (journals != null) {
    if (sha(journals) !== manifest.journal_list.sha256_uncompressed) out.push(`${folder}: the journal list is not the one the manifest describes`)
    const names = Object.fromEntries(JSON.parse(files['categories.json']).map(c => [c.category, c.name]))
    const again = derive(journals.split('\n').filter(Boolean).map(l => JSON.parse(l)), names)
    for (const k of Object.keys(again)) if (JSON.stringify(again[k]) !== JSON.stringify(JSON.parse(files[`${k}.json`]))) out.push(`${folder}: ${k}.json does not follow from the journal list`)
  }
  return out
}
