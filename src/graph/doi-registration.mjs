/** Which DOIs exist, as doi.org answers (https://doi.org/ra/<doi>,<doi>...). Pure functions, no I/O. */

/** The service splits its list at commas, so a DOI that contains one cannot be asked for. It stays unknown. */
export const askable = doi => !doi.includes(',')

/** Lists of DOIs that fit in one request. */
export function batches(dois, { size = 50, length = 5000 } = {}) {
  const out = []
  let now = [], used = 0
  for (const d of dois.filter(askable)) {
    const n = encodeURIComponent(d).length + 1
    if (now.length && (now.length === size || used + n > length)) { out.push(now); now = []; used = 0 }
    now.push(d); used += n
  }
  if (now.length) out.push(now)
  return out
}

/** The lists in an order that spreads the prefixes of one agency: a slow agency then delays few lists and is not asked by all lanes at once. */
export const mixed = lists => lists.map((l, i) => [(i * 7919) % 10007, i, l]).sort((a, b) => a[0] - b[0] || a[1] - b[1]).map(x => x[2])

/**
 * The answers in the order of the question. Any other answer than an agency or "DOI does not exist" (also "Invalid DOI")
 * means that the service failed, which must not be read as a DOI that does not exist.
 * @returns {{ doi: string, agency: string }[]} agency "none": doi.org does not know the DOI
 */
export function readRegistration(dois, answers) {
  if (!Array.isArray(answers) || answers.length !== dois.length) throw new Error(`${answers?.length} answers to ${dois.length} DOIs`)
  return dois.map((doi, i) => {
    const { RA, status } = answers[i]
    if (RA) return { doi, agency: RA }
    if (status === 'DOI does not exist' || status === 'Invalid DOI') return { doi, agency: 'none' }
    return { doi, agency: 'unknown' }
  })
}
