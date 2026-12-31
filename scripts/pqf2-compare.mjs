#!/usr/bin/env node
/**
 * pqf2-compare.mjs — PQF 1.0 beside the PQF 2.0 shadow results, for the same journals.
 *
 * Every figure is counted from the two inputs; a journal whose site could not be
 * read is reported as such and left out of the rates that need a reading.
 *
 * Usage: node scripts/pqf2-compare.mjs --journals <sample.jsonl | core-collection.json> --results <results.jsonl>… [--totals] [--out <summary.json>]
 *        --totals leaves out the breakdowns, whose small groups would single out journals.
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { parseArgs } from 'node:util'
import { compareRuns } from '../src/pqf2/compare.mjs'

const { values } = parseArgs({ options: { journals: { type: 'string' }, results: { type: 'string', multiple: true, default: [] }, out: { type: 'string' }, totals: { type: 'boolean', default: false } } })
if (!values.journals || !values.results.length) { console.error('Usage: pqf2-compare.mjs --journals <file> --results <results.jsonl>… [--out <summary.json>]'); process.exit(1) }
const lines = p => readFileSync(p, 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l))
const journals = values.journals.endsWith('.json') ? JSON.parse(readFileSync(values.journals, 'utf8')) : lines(values.journals)
const summary = compareRuns(journals, values.results.flatMap(lines))
if (values.totals) for (const k of ['by_language', 'by_doaj', 'by_size']) delete summary[k]
const text = JSON.stringify(summary, null, 1)
if (values.out) writeFileSync(values.out, text + '\n')
else console.log(text)
