#!/usr/bin/env node
/**
 * restore-drill.mjs — can published data be brought back? (posi-data RELEASE-RUNBOOK.md)
 *
 *   archive   every file of every data snapshot is in its GitHub release with the SHA-256 recorded in git
 *   rebuild   snapshots made again from posi-data at their data commit are the published ones, byte for byte
 *   rollback  a faulty publication, then the way back: undoing it on the data layer alone does not last, undoing it in
 *             posi-data brings back the same collections
 *
 * Works in a temporary directory on clones of the two repositories and never pushes.
 *
 * Usage: node scripts/release/restore-drill.mjs --posi-data <clone> --delivery <clone> [--sample 6] [--report <file>]
 * Both clones need their full history. The list of releases comes through the GitHub CLI (gh).
 */
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { checksumMap, drillSample, sameCollections } from '../../src/restore-drill.mjs'

const { values: o } = parseArgs({ options: { 'posi-data': { type: 'string' }, delivery: { type: 'string' }, sample: { type: 'string', default: '6' }, report: { type: 'string' } } })
if (!o['posi-data'] || !o.delivery) { console.error('Usage: restore-drill.mjs --posi-data <clone> --delivery <clone> [--sample 6] [--report <file>]'); process.exit(1) }
const data = resolve(o['posi-data']), delivery = resolve(o.delivery), work = mkdtempSync(join(tmpdir(), 'posi-drill-'))

const run = (cwd, cmd, ...args) => execFileSync(cmd, args, { cwd, encoding: 'utf-8', maxBuffer: 256 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] })
const json = f => JSON.parse(readFileSync(f, 'utf-8'))
const sums = (root, id) => checksumMap(readFileSync(join(root, 'snapshots', id, 'SHA256SUMS'), 'utf-8'))
const clone = (from, to, commit) => {
  run(work, 'git', 'clone', '--quiet', '--shared', '--no-checkout', from, to)
  run(join(work, to), 'git', 'checkout', '--quiet', commit)
  run(join(work, to), 'git', 'config', 'user.name', 'drill'); run(join(work, to), 'git', 'config', 'user.email', 'drill@invalid')
  return join(work, to)
}
const publish = (from, out, id, engine) => run(from, 'node', 'scripts/publish-data-snapshot.mjs', '--out', out, '--snapshot-id', id, '--engine-commit', engine)

const report = { run_at: new Date().toISOString(), posi_data: run(data, 'git', 'rev-parse', 'HEAD').trim(), delivery: run(delivery, 'git', 'rev-parse', 'HEAD').trim() }
const failures = []
const expect = (ok, what) => { console.log(`${ok ? 'ok    ' : 'FAILED'} ${what}`); if (!ok) failures.push(what) }

const ids = readdirSync(join(delivery, 'snapshots')).filter(id => existsSync(join(delivery, 'snapshots', id, 'manifest.json')))
const manifests = new Map(ids.map(id => [id, json(join(delivery, 'snapshots', id, 'manifest.json'))]))
try {
  // archive
  const releases = new Map()
  for (let page = 1; ; page++) {
    const batch = JSON.parse(run(work, 'gh', 'api', `repos/WENSHAO521/posi-data-delivery/releases?per_page=100&page=${page}`))
    for (const r of batch) releases.set(r.tag_name, new Map(r.assets.map(a => [a.name, a.digest])))
    if (batch.length < 100) break
  }
  let files = 0
  const wrong = []
  for (const id of ids) {
    for (const [path, hash] of sums(delivery, id)) {
      files++
      if (releases.get(`snapshot-${id}`)?.get(path.split('/').pop()) !== `sha256:${hash}`) wrong.push(`${id} ${path}`)
    }
  }
  expect(!wrong.length, `archive: ${files - wrong.length} of ${files} files of ${ids.length} snapshots are in their releases, unchanged${wrong.length ? `; not: ${wrong.slice(0, 10).join(', ')}` : ''}`)
  report.archive = { snapshots: ids.length, files, wrong }

  // rebuild
  report.rebuild = []
  for (const id of drillSample(manifests, Number(o.sample))) {
    const m = manifests.get(id), from = clone(data, `data-${id}`, m.data_commit), out = join(work, `out-${id}`), start = Date.now()
    mkdirSync(out)
    let identical = false
    try { publish(from, out, id, m.engine_commit); identical = sameCollections(sums(delivery, id), sums(out, id)) } catch (e) { console.log(String(e.stderr ?? e.message).split('\n').find(l => /Error/.test(l)) ?? e.message) }
    report.rebuild.push({ snapshot: id, release: m.release ?? null, data_commit: m.data_commit, identical, seconds: Math.round((Date.now() - start) / 1000) })
    expect(identical, `rebuild: ${id}${m.release ? ` (${m.release})` : ''} from ${m.data_commit.slice(0, 8)}, every collection the same`)
    rmSync(from, { recursive: true, force: true }); rmSync(out, { recursive: true, force: true })
  }

  // rollback
  const good = json(join(delivery, 'current.json')).snapshot, m = manifests.get(good)
  const d = clone(data, 'data', m.data_commit), l = clone(delivery, 'layer', 'HEAD')
  const needed = () => {
    writeFileSync(join(work, 'next.json'), run(d, 'node', 'scripts/publish-data-snapshot.mjs', '--checksums-only', '--with-versions'))
    return run(l, 'node', 'scripts/collections-changed.mjs', join(work, 'next.json')).trim() === 'yes'
  }
  expect(!needed(), `rollback: the sync has nothing to do at ${good}`)
  const core = json(join(d, 'corpus/core-collection.json'))
  core.find(j => j.early_stage_rating?.total != null).early_stage_rating.total = 1
  writeFileSync(join(d, 'corpus/core-collection.json'), JSON.stringify(core, null, 2) + '\n')
  run(d, 'git', 'commit', '--quiet', '-am', 'a wrong score')
  const before = readFileSync(join(l, 'current.json'), 'utf-8')
  publish(d, l, 'drill-faulty', m.engine_commit)
  expect(json(join(l, 'current.json')).snapshot === 'drill-faulty' && !sameCollections(sums(l, good), sums(l, 'drill-faulty')), 'rollback: the faulty snapshot is live')
  writeFileSync(join(l, 'current.json'), before)
  expect(needed(), 'rollback: after going back on the data layer alone, the sync would publish the fault again (so it needs HOLD)')
  run(d, 'git', 'revert', '--no-edit', 'HEAD')
  publish(d, l, 'drill-corrected', m.engine_commit)
  expect(sameCollections(sums(l, good), sums(l, 'drill-corrected')), `rollback: after the revert in posi-data the collections are those of ${good}`)
  expect(!needed(), 'rollback: and the sync has nothing more to do')
} finally { rmSync(work, { recursive: true, force: true }) }

report.failures = failures
if (o.report) writeFileSync(o.report, JSON.stringify(report, null, 2) + '\n')
console.log(failures.length ? `\n${failures.length} check(s) failed` : '\nEverything could be brought back')
process.exit(failures.length ? 1 : 0)
