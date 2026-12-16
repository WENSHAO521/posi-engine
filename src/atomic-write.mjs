/**
 * atomic-write.mjs
 *
 * Write a file so a crash or kill mid-write can never leave a truncated
 * file behind: write to a temp file in the same directory, fsync, then
 * rename over the target (rename within one filesystem is atomic).
 * Readers only ever see the old complete file or the new complete file.
 *
 * Adoption is incremental: new/central write paths use this helper;
 * existing one-off scripts migrate as they are touched. A leftover
 * `.tmp-*` file after a crash is safe to delete.
 */
import { closeSync, fsyncSync, openSync, renameSync, unlinkSync, writeFileSync } from 'fs'
import { basename, dirname, join } from 'path'
import { randomBytes } from 'crypto'

/**
 * @param {string} file target path
 * @param {string|Buffer} data
 * @param {BufferEncoding} [encoding] for string data
 */
export function writeFileAtomicSync(file, data, encoding = 'utf8') {
  const dir = dirname(file)
  const tmp = join(dir, `.${basename(file)}.tmp-${process.pid}-${randomBytes(6).toString('hex')}`)
  let fd
  try {
    fd = openSync(tmp, 'w')
    writeFileSync(fd, data, encoding)
    fsyncSync(fd)
    closeSync(fd)
    fd = undefined
    renameSync(tmp, file)
  } catch (e) {
    if (fd !== undefined) { try { closeSync(fd) } catch { /* already closed */ } }
    try { unlinkSync(tmp) } catch { /* temp may not exist */ }
    throw e
  }
}
