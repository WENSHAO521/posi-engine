/**
 * Observation states: what is known about one value read from an external source. A count of zero is
 * only ever OBSERVED_ZERO, i.e. the source answered and said zero; a failed request, a journal the source does
 * not index and a source without the figure each have a state of their own and carry no number.
 *
 * Pure functions, no I/O.
 */
export const OBSERVATION_STATES = Object.freeze([
  'OBSERVED_POSITIVE', 'OBSERVED_ZERO', 'NOT_INDEXED', 'NOT_OBSERVABLE', 'SOURCE_UNAVAILABLE',
  'UNRESOLVED_IDENTITY', 'PENDING_VERIFICATION', 'INSUFFICIENT_DATA', 'NOT_APPLICABLE',
])

const OBSERVED = new Set(['OBSERVED_POSITIVE', 'OBSERVED_ZERO'])
export const isObserved = o => OBSERVED.has(o?.state)

/** State of a request that did not return a usable answer. 404 and 410 are answers: the source does not hold the record. */
export function stateOfFailure(status) {
  return status === 404 || status === 410 ? 'NOT_INDEXED' : 'SOURCE_UNAVAILABLE'
}

/**
 * @param {{ status: number|null, value?: unknown, observable?: boolean }} answer - `status` null for a network failure;
 *   `observable: false` when the source never carries this figure.
 * @returns {{ state: string, value: number|null }}
 */
export function observeCount({ status, value, observable = true }) {
  if (!observable) return { state: 'NOT_OBSERVABLE', value: null }
  if (status == null || status < 200 || status >= 300) return { state: stateOfFailure(status), value: null }
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) return { state: 'INSUFFICIENT_DATA', value: null }
  return value === 0 ? { state: 'OBSERVED_ZERO', value: 0 } : { state: 'OBSERVED_POSITIVE', value }
}

/**
 * Sum of observed values, with how many of the inputs were observed. The total is null when nothing was observed.
 * @param {{ state: string, value: number|null }[]} observations
 */
export function sumObserved(observations) {
  const observed = observations.filter(isObserved)
  return {
    total: observed.length ? observed.reduce((s, o) => s + o.value, 0) : null,
    observed: observed.length,
    expected: observations.length,
    coverage: observations.length ? observed.length / observations.length : null,
  }
}
