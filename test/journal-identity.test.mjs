import { test } from 'node:test'
import assert from 'node:assert/strict'
import { corpusSuccessors, indexRegistry, lineageFindings, resolveCorpusIdentities } from '../src/identity/journal-identity.mjs'

const row = (posi_id, issns, title = 'T') => ({ posi_id, issns, title })

test('corpus entries resolve to permanent ids by ISSN, through supersession', () => {
  const index = indexRegistry([{ id: 'POSI-J-000001', issns: ['1111-1111'] }, { id: 'POSI-J-000002', issns: ['2222-2222'] }, { id: 'POSI-J-000003', issns: ['3333-3333'] }], new Map([['POSI-J-000001', 'POSI-J-000002']]))
  const r = resolveCorpusIdentities([row('ISSNL-1111-1111', ['1111-1111']), row('ISSNL-9999-9999', ['9999-9999']), row('ISSNL-3333-3333', ['3333-3333', '2222-2222'])], index)
  assert.deepEqual(r.map(x => [x.status, x.posi_journal_id]), [['registered', 'POSI-J-000002'], ['unregistered', null], ['conflict', null]])
})

test('two entries for one registered journal wait for a decision; the one keyed by its id keeps it', () => {
  const index = indexRegistry([{ id: 'POSI-J-000001', issns: ['1111-1111', '2222-2222'] }])
  const r = resolveCorpusIdentities([row('POSI-J-000001', ['1111-1111']), row('ISSNL-2222-2222', ['2222-2222'])], index)
  assert.deepEqual(r.map(x => [x.status, x.posi_journal_id]), [['registered', 'POSI-J-000001'], ['shared', null]])
})

test('a vanished key is linked to its successor only when there is exactly one', () => {
  const s = corpusSuccessors(
    [row('ISSNL-1111-1111', ['1111-1111', '2222-2222'], 'Old title'), row('ISSNL-3333-3333', ['3333-3333', '4444-4444']), row('ISSNL-5555-5555', ['5555-5555']), row('ISSNL-6666-6666', ['6666-6666'])],
    [row('ISSNL-2222-2222', ['2222-2222'], 'New title'), row('ISSNL-3333-333X', ['3333-3333']), row('ISSNL-4444-4444', ['4444-4444']), row('ISSNL-6666-6666', ['6666-6666'])])
  assert.deepEqual(s.map(x => [x.status, x.successor, x.same_title]), [['successor', 'ISSNL-2222-2222', false], ['ambiguous', null, null], ['gone', null, null]])
})

test('lineage events name registered journals and enough of them', () => {
  const known = new Set(['POSI-J-000001', 'POSI-J-000002'])
  const e = { event_id: 'L1', event: 'merged', from: ['POSI-J-000001'], to: ['POSI-J-000009'], continuity: 'review' }
  assert.equal(lineageFindings([e], known).length, 2)
  assert.deepEqual(lineageFindings([{ ...e, event: 'renamed', to: ['POSI-J-000002'] }], known), [])
  assert.equal(lineageFindings([{ ...e, event: 'duplicate_record', to: ['POSI-J-000002'] }], known).length, 1)
})
