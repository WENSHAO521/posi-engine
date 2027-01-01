#!/usr/bin/env node
/**
 * candidate.mjs — builds or checks a release candidate (posi-data release-candidates/<name>/, RELEASE-RUNBOOK.md).
 *
 * plan.json is written by hand: the proposed versions, their result files and what is still open. manifest.json is
 * made from it and from posi-data at one commit: versions and checksums of the collections in force, and the conditions
 * each proposed version meets. Nothing is published, and a candidate lies outside releases/, so no site or data layer
 * can take it for a release.
 *
 * Usage:
 *   node scripts/release/candidate.mjs build <posi-data> <name> --data-commit <sha> --engine-commit <sha>
 *   node scripts/release/candidate.mjs check <posi-data> <name> [--results <dir>]
 *     check makes the manifest again and compares; --results also checks the result files themselves.
 * <posi-data> is a clone that has the data commit.
 */
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { createReadStream, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { pipeline } from 'node:stream/promises'
import { parseArgs } from 'node:util'
import { planFindings, proposals } from '../../src/release-candidate.mjs'

const { values, positionals: [mode, repo, name] } = parseArgs({ allowPositionals: true, options: { 'data-commit': { type: 'string' }, 'engine-commit': { type: 'string' }, results: { type: 'string' } } })
if (!['build', 'check'].includes(mode) || !repo || !name) { console.error('Usage: candidate.mjs build|check <posi-data> <name> [--data-commit <sha> --engine-commit <sha>] [--results <dir>]'); process.exit(1) }

const dir = join(resolve(repo), 'release-candidates', name), file = join(dir, 'manifest.json')
const plan = JSON.parse(readFileSync(join(dir, 'plan.json'), 'utf-8'))
const was = mode === 'check' ? JSON.parse(readFileSync(file, 'utf-8')) : null
const dataCommit = was?.data_commit ?? values['data-commit'], engineCommit = was?.engine_commit ?? values['engine-commit']
if (!dataCommit || !engineCommit) { console.error('build needs --data-commit and --engine-commit'); process.exit(1) }

const git = (...args) => execFileSync('git', args, { encoding: 'utf-8', stdio: ['ignore', 'pipe', 'inherit'] }).trim()
const sha256 = b => createHash('sha256').update(b).digest('hex')

/** The manifest, from posi-data as it was at the data commit. */
function make() {
  const at = mkdtempSync(join(tmpdir(), 'posi-candidate-'))
  try {
    git('clone', '--quiet', '--shared', '--no-checkout', resolve(repo), at)
    git('-C', at, 'checkout', '--quiet', dataCommit)
    const read = f => readFileSync(join(at, f), 'utf-8')
    const { methods } = JSON.parse(read('governance/methodologies.json'))
    const reviews = read('governance/reviews.jsonl').split('\n').filter(l => l.trim()).map(l => JSON.parse(l))
    const wrong = planFindings({ plan, methods })
    if (plan.candidate !== name) wrong.push(`plan.json is of ${plan.candidate}`)
    if (wrong.length) { for (const w of wrong) console.error(`PLAN ${w}`); process.exit(1) }
    const { _versions, ...files } = JSON.parse(execFileSync('node', ['scripts/publish-data-snapshot.mjs', '--checksums-only', '--with-versions'], { cwd: at, encoding: 'utf-8', maxBuffer: 64 * 1024 * 1024 }))
    const proposed = proposals({ plan, methods, reviews, specSha256: f => sha256(read(f)) })
    return {
      candidate: name, status: 'candidate', is_official_release: false, for_release: plan.for_release, due: plan.due,
      note: 'Not a release. Nothing here replaces a published value. The collections are those in force; a proposed version enters the release only if it is ready.',
      data_commit: dataCommit, engine_commit: engineCommit,
      in_force: { versions: _versions, files },
      proposed, ready: proposed.filter(p => p.ready).map(p => `${p.method} ${p.version}`), not_ready: proposed.filter(p => !p.ready).length,
    }
  } finally { rmSync(at, { recursive: true, force: true }) }
}

const text = JSON.stringify(make(), null, 2) + '\n'
if (mode === 'build') {
  writeFileSync(file, text)
  console.log(`${name}: ${plan.components.length} proposed versions, ${JSON.parse(text).ready.length} ready -> ${file}`)
} else {
  let bad = 0
  const fail = m => { bad++; console.log(`FAILED ${m}`) }
  if (text !== readFileSync(file, 'utf-8')) fail('manifest.json does not follow from plan.json and the data commit')
  if (values.results) {
    const seen = new Map(plan.components.flatMap(c => c.results.map(r => [r.file, r.sha256])))
    for (const [f, want] of seen) {
      const path = join(values.results, f)
      if (!existsSync(path)) { fail(`${f} is missing`); continue }
      const hash = createHash('sha256')
      await pipeline(createReadStream(path), hash)
      if (hash.digest('hex') !== want) fail(`${f} differs from its SHA-256`)
    }
    console.log(`${seen.size} result files read`)
  }
  console.log(bad ? `${bad} problem(s)` : `${name}: consistent`)
  process.exit(bad ? 1 : 0)
}
