#!/usr/bin/env node
/**
 * check-evaluation-changes.mjs — refuses a change to published evaluations that is not on record (posi-data
 * GOVERNANCE-1.0.md § 4). Run by posi-data's validate workflow on every pull request.
 *
 * Compares the working tree of a posi-data checkout with an earlier commit: watched Core Collection fields, published
 * editions and release manifests, the append-only logs and the registered methods. A change passes when a routine run
 * made it (recognised by its branch in this repository) or a decision added in the same change names it.
 *
 * Usage: node scripts/governance/check-evaluation-changes.mjs <posi-data> --base <commit> [--branch <name>]
 */
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { unrecordedChanges } from '../../src/governance.mjs'

const { values, positionals } = parseArgs({ allowPositionals: true, options: { base: { type: 'string' }, branch: { type: 'string' } } })
const dir = positionals[0] && resolve(positionals[0])
if (!dir || !values.base) { console.error('Usage: node scripts/governance/check-evaluation-changes.mjs <posi-data> --base <commit> [--branch <name>]'); process.exit(1) }

const git = (...args) => execFileSync('git', args, { cwd: dir, encoding: 'utf-8', maxBuffer: 512 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] })
const base = git('rev-parse', '--verify', `${values.base}^{commit}`).trim()
const inBase = new Set(git('ls-tree', '-r', '--name-only', base, 'governance', 'corpus').split('\n'))

const lines = text => text.split('\n').filter(l => l.trim())
const state = read => ({
  core: JSON.parse(read('corpus/core-collection.json')),
  methods: JSON.parse(read('governance/methodologies.json') ?? '{"methods":[]}').methods,
  decisions: lines(read('governance/decisions.jsonl') ?? ''),
  reviews: lines(read('governance/reviews.jsonl') ?? ''),
})
// A file the base commit does not have yet is empty; git failing for any other reason stops the check.
const before = state(path => (inBase.has(path) ? git('show', `${base}:${path}`) : null))
const after = state(path => (existsSync(join(dir, path)) ? readFileSync(join(dir, path), 'utf-8') : null))
const files = lines(git('diff', '--no-renames', '--name-status', base)).map(l => { const [status, path] = l.split('\t'); return { status, path } })

const findings = unrecordedChanges({ before, after, files, branch: values.branch || null })
for (const f of findings) console.log(`UNRECORDED ${f}`)
console.log(findings.length ? `\n${findings.length} change(s) not on record. Add a line to governance/decisions.jsonl (GOVERNANCE-1.0.md § 4).` : 'Every change to published evaluations is on record')
process.exit(findings.length ? 1 : 0)
