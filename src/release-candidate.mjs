/**
 * release-candidate.mjs — what stands between an experimental method and a POSI-R release (posi-data
 * RELEASE-RUNBOOK.md). A candidate is never a release: it freezes versions and checksums, and says for every proposed
 * version which conditions are met. Pure functions, no I/O.
 */
import { reviewStatus, REVIEWED } from './governance.mjs'

export const CANDIDATE_NAME = /^POSI-R-\d{4}\.\d+-rc\.\d+$/

/** Kinds of open item a plan may list. Each stops a version until the item is removed from the plan. */
export const OPEN_KINDS = Object.freeze(['data', 'decision', 'people', 'software'])

/**
 * The conditions for one proposed version. The first three follow from the registers; the last from the plan.
 * @param {object} method - its entry in governance/methodologies.json
 * @param {{ open: object[] }} component - its entry in the plan
 */
export function conditions(method, component, { methods, reviews }) {
  // reviewStatus covers methods in force; ask it as if this version were the one.
  const asked = reviewStatus({ methods: [...methods.filter(m => m.id !== method.id), { ...method, status: 'in_force' }], reviews }).methods.find(m => m.id === method.id)
  return {
    final_version: !/shadow|^GRAPH-0\./.test(method.version),
    engine_constant: method.engine_constant != null,
    independent_review: asked.status === REVIEWED,
    nothing_open: component.open.length === 0,
  }
}

/** The proposed versions with their conditions, in the order of the plan. */
export function proposals({ plan, methods, reviews, specSha256 }) {
  return plan.components.map(c => {
    const method = methods.find(m => m.id === c.method && m.version === c.version)
    const met = conditions(method, c, { methods, reviews })
    return {
      method: c.method, version: c.version, in_force_now: methods.find(m => m.id === c.method && m.status === 'in_force')?.version ?? null,
      role: c.role, spec: method.spec, spec_sha256: specSha256(method.spec), conditions: met, ready: Object.values(met).every(Boolean), open: c.open, results: c.results,
    }
  })
}

/** What is wrong with a plan; empty when nothing is. Every experimental version must be in it, so none is forgotten. */
export function planFindings({ plan, methods }) {
  const out = []
  if (!CANDIDATE_NAME.test(plan.candidate)) out.push(`${plan.candidate}: not a candidate name`)
  if (plan.candidate.replace(/-rc\.\d+$/, '') !== plan.for_release) out.push(`${plan.candidate}: not a candidate for ${plan.for_release}`)
  const key = x => `${x.method ?? x.id} ${x.version}`
  const experimental = methods.filter(m => m.status === 'experimental').map(key), planned = plan.components.map(key)
  for (const k of planned) {
    if (!experimental.includes(k)) out.push(`${k}: not registered as experimental`)
    if (planned.indexOf(k) !== planned.lastIndexOf(k)) out.push(`${k}: listed twice`)
  }
  for (const k of experimental) if (!planned.includes(k)) out.push(`${k}: experimental, but not in the plan`)
  for (const c of plan.components) {
    for (const o of c.open) if (!OPEN_KINDS.includes(o.kind) || !o.text) out.push(`${key(c)}: an open item needs a kind (${OPEN_KINDS.join(', ')}) and a text`)
    for (const r of c.results) if (!/^[0-9a-f]{64}$/.test(r.sha256)) out.push(`${key(c)}: ${r.file} has no SHA-256`)
  }
  return out
}
