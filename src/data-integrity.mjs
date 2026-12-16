/**
 * data-integrity.mjs
 *
 * Pure, dependency-free integrity checks shared by the main validator
 * (scripts/validate-against-schema.mjs) and unit tests:
 *
 * - duplicate posi_id detection across journals/core + journals/discovered
 *   (a Map keyed by id silently overwrites duplicates, so this must be an
 *   explicit check, not a side effect of building an index);
 * - DOI format / uniqueness after normalization (a missing DOI is missing
 *   data, not an invalid DOI and not a zero: absent values are skipped,
 *   present-but-malformed or duplicated values are findings);
 * - registry/superseded-ids.csv parsing for the main validator, so the
 *   supersession invariants in src/migration/supersession.mjs run in the
 *   main validation gate instead of only in one-off migration scripts.
 */

/**
 * Normalize a DOI for comparison: trim, drop a resolver/`doi:` prefix, and
 * lowercase (DOIs are case-insensitive). Returns null for absent/empty
 * input so callers can tell "no DOI recorded" apart from "bad DOI".
 *
 * Deliberately does NOT strip trailing punctuation or percent-decode:
 * suffixes may legitimately end in `)` or contain encoded characters, and
 * guessing would merge distinct DOIs.
 *
 * @param {unknown} value
 * @returns {string|null}
 */
export function normalizeDoi(value) {
  if (typeof value !== 'string') return null
  let doi = value.trim()
  if (!doi) return null
  doi = doi.replace(/^(?:https?:\/\/(?:dx\.)?doi\.org\/|doi:\s*)/i, '')
  doi = doi.trim().toLowerCase()
  return doi || null
}

/**
 * Format check on an already-normalized DOI: `10.<registrant>/<suffix>`
 * with a 4-9 digit registrant code and a non-empty, whitespace-free suffix.
 *
 * @param {string|null} normalized output of normalizeDoi()
 * @returns {boolean}
 */
export function isValidDoi(normalized) {
  if (!normalized) return false
  return /^10\.\d{4,9}\/\S+$/.test(normalized) && !normalized.endsWith('/')
}

/**
 * @param {{ doi: unknown, source: string }[]} entries
 * @returns {string[]} findings (empty when every present DOI is well-formed and unique)
 */
export function doiFindings(entries) {
  const findings = []
  const seen = new Map() // normalized doi -> first source
  for (const { doi, source } of entries) {
    // Absent (null/undefined/empty string) is missing data, not a finding.
    // A present value of the wrong type is malformed, not missing.
    if (doi === null || doi === undefined || (typeof doi === 'string' && !doi.trim())) continue
    if (typeof doi !== 'string') {
      findings.push(`malformed DOI ${JSON.stringify(doi)} in ${source}: not a string`)
      continue
    }
    const normalized = normalizeDoi(doi)
    if (!isValidDoi(normalized)) {
      findings.push(`malformed DOI "${doi}" in ${source}`)
      continue
    }
    if (seen.has(normalized)) {
      findings.push(`duplicate DOI ${normalized} in ${seen.get(normalized)} and ${source}`)
    } else {
      seen.set(normalized, source)
    }
  }
  return findings
}

/**
 * @param {{ id: unknown, source: string }[]} entries one per journal record,
 *   across every collection that shares the posi_id namespace
 * @returns {string[]} findings for missing or duplicated ids
 */
export function duplicateIdFindings(entries) {
  const findings = []
  const seen = new Map() // id -> [sources]
  for (const { id, source } of entries) {
    if (typeof id !== 'string' || !id) {
      findings.push(`missing posi_id in ${source}`)
      continue
    }
    if (!seen.has(id)) seen.set(id, [])
    seen.get(id).push(source)
  }
  for (const [id, sources] of seen) {
    if (sources.length > 1) {
      findings.push(`duplicate posi_id ${id} in ${sources.join(' and ')}`)
    }
  }
  return findings
}

/**
 * Minimal RFC 4180 row parser: quoted fields may contain commas, escaped
 * quotes ("") and newlines. Returns an array of string arrays.
 *
 * @param {string} text
 * @returns {string[][]}
 */
export function parseCsvRows(text) {
  const rows = []
  let row = []
  let field = ''
  let inQuotes = false
  const src = text.replace(/^\uFEFF/, '')
  for (let i = 0; i < src.length; i++) {
    const ch = src[i]
    if (inQuotes) {
      if (ch === '"') {
        if (src[i + 1] === '"') { field += '"'; i++ }
        else inQuotes = false
      } else field += ch
    } else if (ch === '"') {
      inQuotes = true
    } else if (ch === ',') {
      row.push(field); field = ''
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && src[i + 1] === '\n') i++
      row.push(field); field = ''
      rows.push(row); row = []
    } else field += ch
  }
  // An unclosed quote swallows every following row into one field; that is
  // a corrupt file, not a smaller valid one.
  if (inQuotes) throw new Error('unterminated quoted field in CSV input')
  if (field !== '' || row.length > 0) { row.push(field); rows.push(row) }
  return rows.filter(r => r.some(cell => cell.trim() !== ''))
}

/**
 * Parse registry/superseded-ids.csv into the row shape
 * validateSupersessionRows() expects. The `reason` column is free text
 * with commas, so this must go through the real CSV parser. Throws on a
 * missing/renamed header rather than silently returning no rows: an
 * unreadable registry file is an error, not an empty registry.
 *
 * @param {string} text
 * @returns {{ old_posi_id: string, superseded_by_posi_id: string }[]}
 */
export function parseSupersessionCsv(text) {
  const rows = parseCsvRows(text)
  if (rows.length === 0) throw new Error('superseded-ids.csv is empty (no header row)')
  const header = rows[0].map(h => h.trim())
  const oldIdx = header.indexOf('old_posi_id')
  const byIdx = header.indexOf('superseded_by_posi_id')
  if (oldIdx === -1 || byIdx === -1) {
    throw new Error(`superseded-ids.csv header must contain old_posi_id and superseded_by_posi_id, got: ${header.join(',')}`)
  }
  return rows.slice(1).map(r => ({
    old_posi_id: (r[oldIdx] ?? '').trim(),
    superseded_by_posi_id: (r[byIdx] ?? '').trim(),
  }))
}
