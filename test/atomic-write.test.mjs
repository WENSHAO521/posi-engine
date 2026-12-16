import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'fs'
import { join } from 'path'
import { tmpdir } from 'os'
import { writeFileAtomicSync } from '../src/atomic-write.mjs'

function withTempDir(fn) {
  const dir = mkdtempSync(join(tmpdir(), 'posi-atomic-write-'))
  try { fn(dir) } finally { rmSync(dir, { recursive: true, force: true }) }
}

test('writeFileAtomicSync round-trips content and leaves no temp file', () => {
  withTempDir(dir => {
    const file = join(dir, 'records.json')
    writeFileAtomicSync(file, '[{"id":"POSI-J-000001","title":"期刊"}]\n')
    assert.equal(readFileSync(file, 'utf8'), '[{"id":"POSI-J-000001","title":"期刊"}]\n')
    assert.deepEqual(readdirSync(dir), ['records.json'])
  })
})

test('writeFileAtomicSync replaces an existing file completely', () => {
  withTempDir(dir => {
    const file = join(dir, 'records.json')
    writeFileSync(file, 'old contents that are much longer than the new ones')
    writeFileAtomicSync(file, 'new\n')
    assert.equal(readFileSync(file, 'utf8'), 'new\n')
    assert.deepEqual(readdirSync(dir), ['records.json'])
  })
})

test('writeFileAtomicSync throws and cleans up when the directory does not exist', () => {
  withTempDir(dir => {
    const file = join(dir, 'missing-subdir', 'records.json')
    assert.throws(() => writeFileAtomicSync(file, 'x'))
    assert.deepEqual(readdirSync(dir), [])
  })
})
