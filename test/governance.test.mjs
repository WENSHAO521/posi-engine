import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  relatedPartyOf, reviewStatus, governanceFindings, unrecordedChanges, isPublishedEdition,
  NOT_REVIEWED, REVIEWED, NOT_CONFIRMED,
} from '../src/governance.mjs'

const parties = [{ id: 'op', name: 'Operator Press', publisher_names: ['Operator Press', 'Operator Press Ltd.'] }]
const method = (over = {}) => ({
  id: 'PQF', status: 'in_force', version: 'PQF-1.0', stamps: ['PQF v1.0'], previous_versions: [], formula: 'f',
  engine_constant: { module: 'src/pqf.mjs', export: 'PQF_METHODOLOGY_VERSION' }, ...over,
})
const review = (over = {}) => ({
  review_id: 'POSI-V-000001', completed: '2027-03-01', subject: { type: 'method', method: 'PQF', version: 'PQF-1.0' },
  reviewer: { affiliation: 'University of Somewhere' }, outcome: 'confirmed', findings: [], ...over,
})
const decision = (over = {}) => ({
  decision_id: 'POSI-G-000001', journals: ['POSI-J-000001'], paths: [], fields: ['pqf'], decided_by: 'operator',
  related_party: true, conflict_handling: 'how', independent_review: null, ...over,
})
const core = [
  { posi_id: 'POSI-J-000001', publisher: 'Operator Press', pqf: { total: 80, version: 'PQF v1.0' } },
  { posi_id: 'POSI-J-000002', publisher: 'Another House', pqf: { total: 60, version: 'PQF v1.0' } },
]
const findings = (over = {}) => {
  const g = { methods: [method()], parties, decisions: [decision()], reviews: [], core, ...over }
  return governanceFindings({ status: reviewStatus(g), ...g })
}

test('relatedPartyOf: whole publisher names, any of several, never part of a longer name', () => {
  assert.equal(relatedPartyOf({ publisher: 'OPERATOR  Press ltd' }, parties)?.id, 'op')
  assert.equal(relatedPartyOf({ publisher: 'Another House; Operator Press' }, parties)?.id, 'op')
  assert.equal(relatedPartyOf({ publisher: 'Cooperator Press' }, parties), null)
  assert.equal(relatedPartyOf({ publisher: null }, parties), null)
  assert.equal(relatedPartyOf(undefined, parties), null)
})

test('reviewStatus: nothing is reviewed until a review of that very version exists', () => {
  const status = reviews => reviewStatus({ methods: [method()], reviews }).methods[0]
  assert.equal(status([]).status, NOT_REVIEWED)
  assert.deepEqual(status([review()]), { id: 'PQF', versions: ['PQF-1.0'], status: REVIEWED, review_id: 'POSI-V-000001', valid_until: '2028-03-01' })
  assert.equal(status([review({ subject: { type: 'method', method: 'PQF', version: 'PQF-0.9' } })]).status, NOT_REVIEWED)
  assert.equal(status([review({ outcome: 'not_confirmed' })]).status, NOT_CONFIRMED)
})

test('reviewStatus: an unanswered major finding does not pass, and the newest review decides', () => {
  const major = response => review({ outcome: 'confirmed_with_findings', findings: [{ severity: 'major', finding: 'x', response }] })
  const status = reviews => reviewStatus({ methods: [method()], reviews }).methods[0]
  assert.equal(status([major(null)]).status, NOT_CONFIRMED)
  assert.equal(status([major('fixed')]).status, REVIEWED)
  assert.equal(status([review(), review({ review_id: 'POSI-V-000002', completed: '2027-09-01', outcome: 'not_confirmed' })]).status, NOT_CONFIRMED)
})

test('reviewStatus: a results review counts only for the versions now in force', () => {
  const results = versions => reviewStatus({ methods: [method()], reviews: [review({ subject: { type: 'related_party_results', layer: 'pqf', versions, journals_checked: ['POSI-J-000001'] } })] })
    .related_party_results.find(r => r.id === 'pqf').status
  assert.equal(results(['PQF-1.0']), REVIEWED)
  assert.equal(results(['PQF-2.0']), NOT_REVIEWED)
})

test('governanceFindings: a consistent set has none', () => assert.deepEqual(findings(), []))

test('governanceFindings: undisclosed or unhandled conflicts, and a reviewer who is not independent', () => {
  assert.match(findings({ decisions: [decision({ related_party: false })] })[0], /says it does not/)
  assert.match(findings({ decisions: [decision({ conflict_handling: null })] })[0], /conflict of interest/)
  assert.match(findings({ reviews: [review({ reviewer: { affiliation: 'Editorial Office, Operator Press' } })] })[0], /affiliated with Operator Press/)
})

test('governanceFindings: a hand-written review status is refused', () => {
  const status = reviewStatus({ methods: [method()], reviews: [] })
  status.methods[0].status = REVIEWED
  assert.match(findings({ status })[0], /does not follow from reviews\.jsonl/)
})

test('governanceFindings: engine and published scores must be on registered versions; a new one can be registered first', () => {
  const engineVersions = v => new Map([['src/pqf.mjs#PQF_METHODOLOGY_VERSION', v]])
  assert.deepEqual(findings({ engineVersions: engineVersions('PQF-1.0') }), [])
  assert.match(findings({ engineVersions: engineVersions('PQF-2.0') })[0], /registry does not have/)
  const next = method({ status: 'experimental', version: 'PQF-2.0', stamps: ['PQF-2.0'] })
  assert.deepEqual(findings({ methods: [method(), next], engineVersions: engineVersions('PQF-2.0') }), [])
  const stamped = [{ ...core[0], pqf: { total: 80, version: 'PQF-2.0' } }]
  assert.match(findings({ methods: [method(), next], core: stamped })[0], /not in the methodology registry/)
})

const state = (over = {}) => ({ core, methods: [method()], decisions: [], reviews: [], ...over })
const changes = (after, over = {}) => unrecordedChanges({ before: state(), after: state(after), files: [], branch: null, ...over })
const rescored = [{ ...core[0], pqf: { total: 95, version: 'PQF v1.0' } }, core[1]]

test('unrecordedChanges: a changed score needs its routine run or a decision naming journal and field', () => {
  assert.deepEqual(changes({}), [])
  assert.match(changes({ core: rescored })[0], /POSI-J-000001: pqf changed/)
  assert.deepEqual(changes({ core: rescored }, { branch: 'pqf-review/2027-08' }), [])
  assert.equal(changes({ core: rescored }, { branch: 'ajr-rerate/2027-08' }).length, 1)
  assert.equal(changes({ core: rescored }, { branch: 'pqf-review/2027-08-extra' }).length, 1)
  assert.deepEqual(changes({ core: rescored, decisions: [JSON.stringify(decision())] }), [])
  assert.equal(changes({ core: rescored, decisions: [JSON.stringify(decision({ journals: ['POSI-J-000002'] }))] }).length, 1)
})

test('unrecordedChanges: an earlier decision does not cover a new change, and logs are append-only', () => {
  const line = JSON.stringify(decision())
  const before = state({ decisions: [line] })
  assert.equal(changes({ core: rescored, decisions: [line] }, { before }).length, 1)
  assert.match(changes({ decisions: [] }, { before })[0], /append-only/)
  assert.match(changes({ decisions: [JSON.stringify(decision({ conflict_handling: 'other' }))] }, { before })[0], /append-only/)
})

test('unrecordedChanges: removal, hiding a publisher, editing an edition or a rule in place', () => {
  assert.match(changes({ core: [core[0]] })[0], /removed from the Core Collection/)
  assert.match(changes({ core: [{ ...core[0], publisher: 'Another House' }, core[1]] })[0], /publisher changed/)
  assert.match(changes({ methods: [method({ formula: 'g' })] })[0], /without a new version/)
  assert.deepEqual(changes({ methods: [method(), method({ formula: 'g', version: 'PQF-1.1', status: 'experimental' })] }), [])
  const path = 'rankings/citation/citation-ranking-2026.json.gz'
  assert.match(changes({}, { files: [{ status: 'M', path }] })[0], /published edition was changed/)
  assert.deepEqual(changes({}, { files: [{ status: 'A', path }] }), [])
  assert.ok(isPublishedEdition('releases/POSI-R-2026.1/manifest.json'))
  assert.ok(isPublishedEdition('benchmarks/GB-2025-shadow.1/categories.json'))
  assert.ok(!isPublishedEdition('rankings/citation/summary.json'))
})

test('unrecordedChanges: a version comes into force, or back into force, only by a decision', () => {
  const both = (one, two) => [method({ status: one }), method({ version: 'PQF-2.0', status: two })]
  const before = state({ methods: both('in_force', 'experimental') }), after = { methods: both('retired', 'in_force') }
  assert.match(changes(after, { before })[0], /PQF PQF-2.0: put in force without a decision/)
  const line = JSON.stringify(decision({ paths: ['governance/methodologies.json'] }))
  assert.deepEqual(changes({ ...after, decisions: [line] }, { before }), [])
  assert.match(changes({ methods: both('in_force', 'experimental') }, { before: state(after) })[0], /PQF PQF-1.0: put in force/)
})
