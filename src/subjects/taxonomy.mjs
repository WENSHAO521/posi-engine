/**
 * Problems in a PSC taxonomy file: codes that repeat, sit at the wrong level or have no parent, and (for the file
 * the crosswalk is written against) crosswalk targets that the taxonomy does not define.
 * @param {{ categories: { code: string, name: string, level: number, parent: string|null }[] }} taxonomy
 * @param {Iterable<string>} [targets] codes a classifier can produce
 * @returns {string[]}
 */
export function taxonomyFindings(taxonomy, targets = []) {
  const codes = new Set(), out = []
  for (const { code } of taxonomy.categories) { if (codes.has(code)) out.push(`${code} appears twice`); codes.add(code) }
  for (const { code, level, parent } of taxonomy.categories) {
    const parts = code.split('.'), above = parts.length > 1 ? parts.slice(0, -1).join('.') : null
    if (level !== parts.length) out.push(`${code} is marked level ${level}`)
    if (parent !== above) out.push(`${code} has parent ${parent}, expected ${above}`)
    if (above && !codes.has(above)) out.push(`${code} has no parent category in the file`)
  }
  for (const code of new Set(targets)) if (!codes.has(code)) out.push(`the crosswalk uses ${code}, which the taxonomy does not define`)
  return out
}
