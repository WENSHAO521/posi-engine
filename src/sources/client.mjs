/**
 * HTTP client shared by the source adapters: the registry's permission check, one request at a time at the source's
 * own pace, retries with back-off, a circuit breaker, a cache that keeps the last good answer, and provenance.
 *
 * get() never throws for a failed request and never turns one into an empty answer: the result's `state` says what
 * happened (src/observation.mjs), and `stale: true` marks an earlier answer served while the source is down.
 */
import { assertUse } from './registry.mjs'
import { stateOfFailure } from '../observation.mjs'

const wait = ms => new Promise(r => setTimeout(r, ms))
const retryable = status => status == null || status === 429 || status >= 500

/**
 * @param {string} sourceId
 * @param {{ uses?: string[], fetchImpl?: Function, sleep?: (ms: number) => Promise<void>, now?: () => number,
 *   minIntervalMs?: number, maxAttempts?: number, timeoutMs?: number, breakAfter?: number, breakMs?: number,
 *   cache?: Map<string, object>, cacheMs?: number, headers?: object }} [opts] - `breakAfter` failed requests in a row
 *   stop calls to the source for `breakMs`.
 */
export function createSourceClient(sourceId, opts = {}) {
  const source = assertUse(sourceId, 'lookup', ...(opts.uses ?? []))
  const {
    fetchImpl = fetch, sleep = wait, now = Date.now, minIntervalMs = source.min_interval_ms, maxAttempts = 4, timeoutMs = 30_000,
    breakAfter = 5, breakMs = 300_000, cache = new Map(), cacheMs = 86_400_000, headers = {},
  } = opts
  const stats = { requests: 0, cache_hits: 0, failures: 0, short_circuited: 0 }
  let nextAt = 0
  let failuresInRow = 0
  let openUntil = 0
  let queue = Promise.resolve()

  const answer = (url, status, body, retrievedAt, extra = {}) => ({
    ok: status >= 200 && status < 300, status, state: status >= 200 && status < 300 ? 'OK' : stateOfFailure(status), body, stale: false,
    provenance: { source: sourceId, url, retrieved_at: retrievedAt == null ? null : new Date(retrievedAt).toISOString() }, ...extra,
  })
  function unavailable(url, status, error) {
    const old = cache.get(url)
    if (old) return answer(url, old.status, old.body, old.at, { stale: true, error })
    return answer(url, status, null, null, { error })
  }

  async function request(url) {
    const hit = cache.get(url)
    if (hit && now() - hit.at < cacheMs) { stats.cache_hits++; return answer(url, hit.status, hit.body, hit.at) }
    if (now() < openUntil) { stats.short_circuited++; return unavailable(url, null, 'circuit open') }
    let status = null
    let error = null
    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      if (nextAt > now()) await sleep(nextAt - now())
      nextAt = now() + minIntervalMs
      stats.requests++
      let retryAfter = 0
      try {
        const res = await fetchImpl(url, { signal: AbortSignal.timeout(timeoutMs), headers })
        status = res.status
        error = res.ok ? null : `HTTP ${status}`
        if (res.ok) {
          const body = await res.json()
          failuresInRow = 0
          cache.set(url, { status, body, at: now() })
          return answer(url, status, body, now())
        }
        if (!retryable(status)) { failuresInRow = 0; return answer(url, status, null, now(), { error }) }
        retryAfter = Number(res.headers?.get?.('retry-after')) * 1000 || 0
      } catch (e) {
        status = null
        error = e?.message ?? String(e)
      }
      if (attempt < maxAttempts) await sleep(Math.min(60_000, retryAfter || 500 * 2 ** attempt))
    }
    stats.failures++
    if (++failuresInRow >= breakAfter) { openUntil = now() + breakMs; failuresInRow = 0 }
    return unavailable(url, status, error)
  }

  return {
    source, stats,
    /** Requests run one after another, so the pace holds however many callers there are. */
    get(url) {
      const run = queue.then(() => request(url))
      queue = run.catch(() => {})
      return run
    },
  }
}
