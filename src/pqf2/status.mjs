/**
 * status.mjs — reviewers' decisions, expiry, and the PQF 2.0 outcome. Pure.
 */
import { CRITERIA, CRITERION_BY_ID } from './criteria.mjs'

/** Evidence older than this is checked again (the yearly review of the published policy). */
export const EVIDENCE_VALID_DAYS = 365
const REVIEW_STATUSES = new Set(['verified', 'confirmed_noncompliant', 'not_applicable', 'no_public_evidence'])
const DAY = 86_400_000
const isDate = d => typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d) && !Number.isNaN(Date.parse(d))
const isUrl = u => { try { return /^https?:$/.test(new URL(u).protocol) } catch { return false } }

/** Problems of one entry in a review log; empty when it can be applied. */
export function reviewProblems(r) {
  const out = []
  if (!CRITERION_BY_ID[r?.criterion_id]) out.push('unknown criterion_id')
  if (typeof r?.posi_id !== 'string' || !r.posi_id) out.push('posi_id is missing')
  if (typeof r?.review_id !== 'string' || !r.review_id) out.push('review_id is missing')
  if (!isDate(r?.date)) out.push('date must be YYYY-MM-DD')
  if (typeof r?.reviewer !== 'string' || !r.reviewer.trim()) out.push('reviewer is missing')
  if (r?.action === 'decision') {
    if (!REVIEW_STATUSES.has(r.status)) out.push('status is not one a reviewer can set')
    if (typeof r.note !== 'string' || !r.note.trim()) out.push('note is missing')
    // An adverse finding, and evidence claimed, must point to what was seen.
    if (['confirmed_noncompliant', 'verified'].includes(r.status) && !isUrl(r.evidence_url)) out.push('evidence_url is missing')
    if (CRITERION_BY_ID[r.criterion_id]?.class === 'mandatory' && r.status === 'not_applicable') out.push('a mandatory criterion applies to every journal')
  } else if (r?.action === 'appeal') {
    if (typeof r.note !== 'string' || !r.note.trim()) out.push('note is missing')
    if (typeof r.appeals !== 'string') out.push('appeals must name the review_id it contests')
  } else out.push('action must be decision or appeal')
  return out
}

/**
 * Applies a journal's review log (append-only, in any order) to its automated
 * records. The latest decision holds. An appeal against the decision in force
 * puts the criterion back to pending until a later decision, made by someone
 * else, answers it. Every applied entry stays in `history`.
 */
export function applyReviews(records, reviews) {
  for (const r of reviews) {
    const p = reviewProblems(r)
    if (p.length) throw new Error(`review ${r?.review_id ?? '?'}: ${p.join('; ')}`)
  }
  const ids = new Set(reviews.map(r => r.review_id))
  if (ids.size !== reviews.length) throw new Error('duplicate review_id')
  return records.map(rec => {
    // Array.sort is stable, so entries of one day keep the log's order.
    const log = reviews.filter(r => r.criterion_id === rec.criterion_id).sort((a, b) => a.date.localeCompare(b.date))
    if (!log.length) return rec
    let current = null, appeal = null
    for (const r of log) {
      if (r.action === 'decision') {
        if (appeal && current && r.reviewer === current.reviewer) throw new Error(`review ${r.review_id}: an appeal is decided by another reviewer than ${current.reviewer}`)
        current = r; appeal = null
      } else {
        if (!current || r.appeals !== current.review_id) throw new Error(`review ${r.review_id}: appeals ${r.appeals}, which is not the decision in force`)
        appeal = r
      }
    }
    const history = log.map(({ review_id, action, status, reviewer, date, evidence_url, note, appeals }) => ({ review_id, action, status: status ?? null, reviewer, date, evidence_url: evidence_url ?? null, note, appeals: appeals ?? null }))
    const base = { ...rec, automated_status: rec.status, history }
    if (appeal) return { ...base, status: 'pending_verification', reason: 'under_appeal', assessed_by: appeal.reviewer, assessed_at: appeal.date }
    return { ...base, status: current.status, reason: null, source_url: current.evidence_url ?? null, excerpt: current.note, page_sha256: null, retrieved_at: null, assessed_by: current.reviewer, assessed_at: current.date }
  })
}

/** Records whose evidence is out of date become pending. A confirmed non-compliance stays until it is reviewed. */
export function expireEvidence(records, today) {
  const now = Date.parse(today)
  return records.map(r => ['verified', 'not_applicable', 'no_public_evidence'].includes(r.status) && now - Date.parse(r.assessed_at) > EVIDENCE_VALID_DAYS * DAY
    ? { ...r, status: 'pending_verification', reason: 'evidence_expired', expired_status: r.status } : r)
}

const count = (records, cls) => {
  const rs = records.filter(r => CRITERION_BY_ID[r.criterion_id].class === cls)
  const n = s => rs.filter(r => r.status === s).length
  return { criteria: rs.length, verified: n('verified'), no_public_evidence: n('no_public_evidence'), confirmed_noncompliant: n('confirmed_noncompliant'), not_applicable: n('not_applicable'), pending_verification: n('pending_verification') }
}

/**
 * The outcome, in the four published PQF statuses. It follows from the
 * mandatory criteria and confirmed critical concerns alone; there is no score.
 *   not_eligible           a critical concern or a mandatory criterion is confirmed non-compliant
 *   insufficient_evidence  the site was read and a mandatory criterion has no public evidence
 *   review_required        a mandatory criterion could not be settled automatically
 *   eligible               every mandatory criterion is verified
 * @param {string[]} [mandatory] - criterion ids to test another mandatory set with
 */
export function pqf2Outcome(records, mandatory = CRITERIA.filter(c => c.class === 'mandatory').map(c => c.id)) {
  const by = Object.fromEntries(records.map(r => [r.criterion_id, r]))
  const missing = mandatory.filter(id => !by[id])
  if (missing.length) throw new Error(`no record for ${missing.join(', ')}`)
  const has = s => mandatory.filter(id => by[id].status === s)
  const critical = records.filter(r => CRITERION_BY_ID[r.criterion_id].class === 'critical' && r.status === 'confirmed_noncompliant').map(r => r.criterion_id)
  const bad = [...critical, ...has('confirmed_noncompliant')]
  const absent = has('no_public_evidence')
  const open = has('pending_verification')
  const status = bad.length ? 'not_eligible' : absent.length ? 'insufficient_evidence' : open.length ? 'review_required' : 'eligible'
  return { status, noncompliant: bad, no_public_evidence: absent, pending: open }
}

export const pqf2Counts = records => ({ mandatory: count(records, 'mandatory'), recommended: count(records, 'recommended') })
