import { test } from 'node:test'
import assert from 'node:assert/strict'
import { buildReport, dueReviews } from '../scripts/pqf-review.mjs'

const j = (posi_id, evaluated_at, total = 81) => ({ posi_id, title: `Journal | ${posi_id}`, pqf: evaluated_at ? { total, evaluated_at } : null })

test('a review is due a year after the evaluation, listed from --days before', () => {
  const all = [j('B', '2026-10-09'), j('A', '2026-08-11'), j('C', null)]
  assert.deepEqual(dueReviews(all, '2027-06-26', 45).map(r => r.journal.posi_id), [])
  assert.deepEqual(dueReviews(all, '2027-06-27', 45).map(r => r.journal.posi_id), ['A'])
  const late = dueReviews(all, '2027-09-01', 45)
  assert.deepEqual(late.map(r => [r.journal.posi_id, r.due, r.overdue]), [['A', '2027-08-11', true], ['B', '2027-10-09', false]])
})

test('a withdrawn journal is not reviewed', () => {
  assert.deepEqual(dueReviews([{ ...j('A', '2026-08-11'), collection_status: 'withdrawn' }], '2027-09-01', 45), [])
})

test('an unreadable evaluation date stops the run', () => {
  assert.throws(() => dueReviews([j('A', 'soon')], '2027-01-01', 45), /invalid pqf\.evaluated_at/)
})

test('the report is empty when nothing is due and names missing evidence', () => {
  assert.equal(buildReport([]), '')
  const [row] = dueReviews([j('A', '2026-08-11')], '2027-08-11', 45)
  assert.match(buildReport([{ ...row, prescore: null }]), /Journal \\\| A \| 81 \| .* \| no evidence could be read \| 2026-08-11 \| 2027-08-11 \|/)
  assert.match(buildReport([{ ...row, prescore: { total: 70, usedDoajFallback: true } }]), /70 \(from DOAJ, site unreachable\)/)
})
