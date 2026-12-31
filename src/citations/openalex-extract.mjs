/** Pure parts of scripts/citations/extract-openalex-shard.mjs. */

const short = v => String(v ?? '').slice(String(v ?? '').lastIndexOf('/') + 1)
const clean = v => String(v ?? '').replace(/[\t\r\n]+/g, ' ')

/** Deals files to n shards, largest first, each to the shard with the least so far. */
export function dealBySize(files, n) {
  const shards = Array.from({ length: n }, () => ({ size: 0, files: [] }))
  const size = f => f.meta?.content_length ?? 0
  for (const f of [...files].sort((a, b) => size(b) - size(a) || (a.url < b.url ? -1 : 1))) {
    const s = shards.reduce((least, x) => (x.size < least.size ? x : least))
    s.files.push(f)
    s.size += size(f)
  }
  return shards.map(s => s.files)
}

/**
 * The lines one OpenAlex work contributes. A work is listed when its primary source is a journal, with or without a
 * DOI. Retracted works and paratext are marked, not left out: what counts is decided by the metric, not here.
 */
export function workLines(w, fromYear, untilYear) {
  const source = w.primary_location?.source
  const id = short(w.id), year = w.publication_year ?? ''
  const work = source?.type === 'journal'
    ? `${[id, year, w.type ?? '', short(source.id), source.issn_l ?? '', w.language ?? '', clean(w.doi).replace(/^https?:\/\/doi\.org\//i, '').toLowerCase(), w.is_retracted ? 1 : 0, w.is_paratext ? 1 : 0].join('\t')}\n`
    : null
  const cited = year >= fromYear && year <= untilYear ? [...new Set((w.referenced_works ?? []).map(short))].filter(c => /^W\d+$/.test(c) && c !== id) : []
  return { work, edges: cited.length ? cited.map(c => `${id}\t${c}\t${year}\n`).join('') : null, edge_count: cited.length }
}
