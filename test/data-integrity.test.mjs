import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  normalizeDoi,
  isValidDoi,
  doiFindings,
  duplicateIdFindings,
  duplicateJournalIdFindings,
  parseSupersessionCsv,
} from '../src/data-integrity.mjs'

test('normalizeDoi strips resolver and doi: prefixes and lowercases', () => {
  assert.equal(normalizeDoi('https://doi.org/10.1000/XYZ123'), '10.1000/xyz123')
  assert.equal(normalizeDoi('http://dx.doi.org/10.5281/Zenodo.1234'), '10.5281/zenodo.1234')
  assert.equal(normalizeDoi('doi: 10.1016/J.JBMB.2020.01.001'), '10.1016/j.jbmb.2020.01.001')
  assert.equal(normalizeDoi('  10.48550/arXiv.2201.00001  '), '10.48550/arxiv.2201.00001')
})

test('normalizeDoi returns null for missing values, never an empty-string DOI', () => {
  assert.equal(normalizeDoi(null), null)
  assert.equal(normalizeDoi(undefined), null)
  assert.equal(normalizeDoi(''), null)
  assert.equal(normalizeDoi('   '), null)
  assert.equal(normalizeDoi(42), null)
})

test('isValidDoi accepts registrant/suffix form and rejects malformed values', () => {
  assert.equal(isValidDoi('10.1000/xyz123'), true)
  assert.equal(isValidDoi('10.1016/j.jbmb.2020.01.001'), true)
  assert.equal(isValidDoi(null), false)
  assert.equal(isValidDoi('10.1000'), false) // no suffix
  assert.equal(isValidDoi('10.1000/'), false) // empty suffix
  assert.equal(isValidDoi('10.12/abc'), false) // registrant code too short
  assert.equal(isValidDoi('11.1000/abc'), false) // not a DOI prefix
  assert.equal(isValidDoi('10.1000/has space'), false)
})

test('doiFindings flags malformed and duplicate DOIs but skips missing ones', () => {
  const findings = doiFindings([
    { doi: '10.1000/abc', source: 'core/POSI-J-000001' },
    { doi: 'https://doi.org/10.1000/ABC', source: 'discovered/POSI-J-000002' }, // same DOI, other spelling
    { doi: 'not-a-doi', source: 'core/POSI-J-000003' },
    { doi: null, source: 'core/POSI-J-000004' }, // missing: not a finding
    { doi: undefined, source: 'discovered/POSI-J-000005' },
    { doi: '10.5281/zenodo.9999', source: 'core/POSI-J-000006' },
  ])
  assert.equal(findings.length, 2)
  assert.ok(findings.some(f => f.includes('duplicate DOI 10.1000/abc')))
  assert.ok(findings.some(f => f.includes('malformed DOI "not-a-doi"')))
})

test('doiFindings reports present-but-non-string DOIs as malformed, not missing', () => {
  const findings = doiFindings([
    { doi: 42, source: 'core/POSI-J-000001' },
    { doi: false, source: 'core/POSI-J-000002' },
    { doi: { value: '10.1000/abc' }, source: 'core/POSI-J-000003' },
    { doi: '', source: 'core/POSI-J-000004' }, // empty: missing, not a finding
  ])
  assert.equal(findings.length, 3)
  assert.ok(findings.every(f => f.includes('malformed DOI') && f.includes('not a string')))
})

test('duplicateIdFindings catches core+discovered collisions and missing ids', () => {
  const findings = duplicateIdFindings([
    { id: 'POSI-J-000001', source: 'journals/core/a.json' },
    { id: 'POSI-J-000002', source: 'journals/core/b.json' },
    { id: 'POSI-J-000001', source: 'journals/discovered/x.jsonl' },
    { id: undefined, source: 'journals/discovered/y.jsonl' },
    { id: 'POSI-J-000003', source: 'journals/discovered/z.jsonl' },
  ])
  assert.equal(findings.length, 2)
  assert.ok(findings.some(f => f.includes('duplicate posi_id POSI-J-000001')))
  assert.ok(findings.some(f => f.includes('missing posi_id')))
})

test('duplicateIdFindings is empty for a clean id set', () => {
  assert.deepEqual(duplicateIdFindings([
    { id: 'POSI-J-000001', source: 'core' },
    { id: 'POSI-J-000002', source: 'discovered' },
  ]), [])
})

test('doiFindings scopes uniqueness to distinct journals, not copies of one journal', () => {
  assert.deepEqual(doiFindings([
    { doi: '10.1000/abc', source: 'core/POSI-J-000001', id: 'POSI-J-000001' },
    { doi: 'https://doi.org/10.1000/ABC', source: 'discovered/POSI-J-000001', id: 'POSI-J-000001' },
  ]), [])
  const findings = doiFindings([
    { doi: '10.1000/abc', source: 'core/POSI-J-000001', id: 'POSI-J-000001' },
    { doi: '10.1000/abc', source: 'core/POSI-J-000002', id: 'POSI-J-000002' },
  ])
  assert.equal(findings.length, 1)
  assert.ok(findings[0].includes('duplicate DOI 10.1000/abc'))
})

test('duplicateJournalIdFindings: within-core duplicate is an error, shadowing is review', () => {
  const { errors, reviews } = duplicateJournalIdFindings([
    { id: 'POSI-J-000001', source: 'core/a.json', collection: 'core' },
    { id: 'POSI-J-000001', source: 'core/b.json', collection: 'core' },
    { id: 'POSI-J-000002', source: 'core/c.json', collection: 'core' },
    { id: 'POSI-J-000002', source: 'discovered/x.jsonl', collection: 'discovered' },
    { id: 'POSI-J-000003', source: 'discovered/x.jsonl', collection: 'discovered' },
    { id: 'POSI-J-000003', source: 'discovered/y.jsonl', collection: 'discovered' },
    { id: undefined, source: 'discovered/z.jsonl', collection: 'discovered' },
    { id: 'POSI-J-000004', source: 'core/d.json', collection: 'core' },
  ])
  assert.equal(errors.length, 2)
  assert.ok(errors.some(f => f.includes('POSI-J-000001') && f.includes('within journals/core')))
  assert.ok(errors.some(f => f.includes('missing posi_id')))
  assert.equal(reviews.length, 2)
  assert.ok(reviews.some(f => f.includes('POSI-J-000002') && f.includes('shadows')))
  assert.ok(reviews.some(f => f.includes('POSI-J-000003') && f.includes('first wins')))
})

test('parseSupersessionCsv handles quoted reasons containing commas', () => {
  const rows = parseSupersessionCsv(
    'old_posi_id,superseded_by_posi_id,reason,date\n' +
    'POSI-J-023333,POSI-J-025606,"ISSN correction: wrong ISSN, confirmed via Crossref",2026-08-12\n' +
    'POSI-J-000001,POSI-J-000002,plain reason,2026-08-13\n',
  )
  assert.deepEqual(rows, [
    { old_posi_id: 'POSI-J-023333', superseded_by_posi_id: 'POSI-J-025606' },
    { old_posi_id: 'POSI-J-000001', superseded_by_posi_id: 'POSI-J-000002' },
  ])
})

test('parseSupersessionCsv throws on an unterminated quoted field instead of swallowing later rows', () => {
  assert.throws(() => parseSupersessionCsv(
    'old_posi_id,superseded_by_posi_id,reason,date\n' +
    'POSI-J-000001,POSI-J-000002,"unclosed reason,2026-08-12\n' +
    'POSI-J-000003,POSI-J-000003,self,2026-08-13\n',
  ), /unterminated quoted field/)
})

test('parseSupersessionCsv throws on an empty file or renamed header instead of returning no rows', () => {
  assert.throws(() => parseSupersessionCsv(''), /empty/)
  assert.throws(() => parseSupersessionCsv('old_id,new_id\nA,B\n'), /header/)
})
