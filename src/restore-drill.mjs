/** restore-drill.mjs — the parts of scripts/release/restore-drill.mjs without I/O. */

/** A SHA256SUMS file as path -> hash. */
export const checksumMap = text => new Map(text.split('\n').filter(l => l.trim()).map(l => l.trim().split(/\s+/)).map(([hash, path]) => [path, hash]))

/** The same collection files with the same content. manifest.json holds the time it was made and is left out. */
export function sameCollections(a, b) {
  const of = m => [...m].filter(([path]) => path.startsWith('collections/')).map(x => x.join(' ')).sort()
  const x = of(a), y = of(b)
  return x.length > 0 && x.length === y.length && x.every((line, i) => line === y[i])
}

/**
 * Snapshots to build again: every official release, the newest, and others spread evenly over time. Those from before
 * the publishing script was in posi-data (2026-08-13) cannot be rebuilt; their files are in the releases.
 * @param {Map<string, { generated_at: string, is_official_release?: boolean }>} manifests
 */
export function drillSample(manifests, size) {
  const ids = [...manifests.keys()].filter(id => id > '2026-08-13').sort((a, b) => manifests.get(a).generated_at.localeCompare(manifests.get(b).generated_at))
  const out = new Set(ids.filter(id => manifests.get(id).is_official_release))
  if (ids.length) out.add(ids.at(-1))
  const wanted = Math.min(size, ids.length)
  for (let i = 0; out.size < wanted && i < wanted; i++) out.add(ids[Math.floor(i * ids.length / wanted)])
  for (const id of ids) { if (out.size >= wanted) break; out.add(id) }
  return [...out].sort()
}
