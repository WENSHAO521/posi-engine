import { test } from 'node:test'
import assert from 'node:assert/strict'
import { planFindings, proposals } from '../src/release-candidate.mjs'
import { checksumMap, drillSample, sameCollections } from '../src/restore-drill.mjs'

const hash = 'a'.repeat(64)
const inForce = { id: 'PNCI', version: 'PNCI-1.0', status: 'in_force', engine_constant: { module: 'src/pnci.mjs', export: 'X' }, previous_versions: [], stamps: ['PNCI-1.0'], spec: 'a.md' }
const next = (over = {}) => ({ id: 'PNCI', version: 'PNCI-2.0', status: 'experimental', engine_constant: { module: 'src/p.mjs', export: 'X' }, previous_versions: [], stamps: ['PNCI-2.0'], spec: 'b.md', ...over })
const review = { review_id: 'POSI-V-000001', completed: '2027-06-01', subject: { type: 'method', method: 'PNCI', version: 'PNCI-2.0' }, outcome: 'confirmed', findings: [] }
const plan = (over = {}) => ({ candidate: 'POSI-R-2027.1-rc.1', for_release: 'POSI-R-2027.1', components: [{ method: 'PNCI', version: 'PNCI-2.0', role: 'replaces', open: [], results: [{ file: 'x', sha256: hash }], ...over }] })
const propose = (m, p = plan(), reviews = [review]) => proposals({ plan: p, methods: [inForce, m], reviews, specSha256: () => hash })[0]

test('a version is ready only when every condition is met', () => {
  assert.equal(propose(next()).ready, true)
  assert.equal(propose(next()).in_force_now, 'PNCI-1.0')
  assert.equal(propose(next(), plan(), []).ready, false)
  assert.equal(propose(next({ engine_constant: null })).ready, false)
  assert.equal(propose(next(), plan({ open: [{ kind: 'data', text: 'missing citations' }] })).ready, false)
  const shadow = 'PNCI-2.0-shadow.3', p = plan({ version: shadow })
  assert.equal(propose(next({ version: shadow }), p, [{ ...review, subject: { ...review.subject, version: shadow } }]).conditions.final_version, false)
})

test('a review of another version, or one that did not confirm, does not count', () => {
  assert.equal(propose(next(), plan(), [{ ...review, subject: { ...review.subject, version: 'PNCI-1.0' } }]).conditions.independent_review, false)
  assert.equal(propose(next(), plan(), [{ ...review, outcome: 'not_confirmed' }]).conditions.independent_review, false)
})

test('a plan names every experimental version once, and no other', () => {
  const methods = [inForce, next()]
  assert.deepEqual(planFindings({ plan: plan(), methods }), [])
  assert.equal(planFindings({ plan: { ...plan(), components: [] }, methods }).length, 1)
  assert.equal(planFindings({ plan: plan({ version: 'PNCI-1.0' }), methods }).length, 2)
  assert.equal(planFindings({ plan: { ...plan(), candidate: 'POSI-R-2027.1' }, methods }).length, 1)
  assert.equal(planFindings({ plan: { ...plan(), for_release: 'POSI-R-2028.1' }, methods }).length, 1)
  assert.equal(planFindings({ plan: plan({ open: [{ kind: 'other', text: 'x' }] }), methods }).length, 1)
  assert.equal(planFindings({ plan: plan({ results: [{ file: 'x' }] }), methods }).length, 1)
})

test('collections are compared by path and content, without the manifest', () => {
  const a = checksumMap(`${hash}  collections/a.json\n${hash}  manifest.json\n`)
  assert.equal(sameCollections(a, checksumMap(`${hash}  collections/a.json\n`)), true)
  assert.equal(sameCollections(a, checksumMap(`${'b'.repeat(64)}  collections/a.json\n`)), false)
  assert.equal(sameCollections(a, checksumMap(`${hash}  collections/a.json\n${hash}  collections/b.json\n`)), false)
  assert.equal(sameCollections(new Map(), new Map()), false)
})

test('the drill always takes releases and the newest snapshot', () => {
  const m = new Map(Array.from({ length: 30 }, (_, i) => [`2026-10-${String(i + 1).padStart(2, '0')}`, { generated_at: `2026-10-${String(i + 1).padStart(2, '0')}T00:00:00Z`, is_official_release: i === 6 }]))
  const s = drillSample(m, 5)
  assert.equal(s.length, 5)
  assert.ok(s.includes('2026-10-07') && s.includes('2026-10-30'))
  assert.equal(drillSample(m, 100).length, 30)
  assert.deepEqual(drillSample(new Map([['2026-08-13', { generated_at: 'x' }]]), 3), [])
})
