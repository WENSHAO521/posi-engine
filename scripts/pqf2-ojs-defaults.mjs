#!/usr/bin/env node
/**
 * pqf2-ojs-defaults.mjs — fingerprints of the text Open Journal Systems shows
 * when a journal has written nothing itself (author guidelines, checklist,
 * notes for readers, authors, librarians). PQF 2.0 does not read that text as a
 * statement of the journal. Only hashes are kept.
 *
 * Usage: node scripts/pqf2-ojs-defaults.mjs <dir of locale/<x>/default.po files, any names, *.po>
 */
import { readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { textFingerprint } from '../src/pqf2/assess.mjs'

const dir = process.argv[2]
const out = new Set()
for (const f of readdirSync(dir).filter(f => f.endsWith('.po'))) {
  const po = readFileSync(join(dir, f), 'utf8')
  for (const m of po.matchAll(/msgid "default\.contextSettings\.(?:authorGuidelines|checklist|forReaders|forAuthors|forLibrarians)"\nmsgstr ((?:"(?:[^"\\]|\\.)*"\n?)+)/g)) {
    const html = [...m[1].matchAll(/"(?:[^"\\]|\\.)*"/g)].map(x => JSON.parse(x[0])).join('')
    for (const part of html.split(/<\/?(?:p|li|ul|ol|br|h\d|div)\b[^>]*>/)) {
      const text = part.replace(/<[^>]+>/g, '').trim()
      if (text.length >= 15) out.add(textFingerprint(text))
    }
  }
}
writeFileSync(new URL('../src/pqf2/ojs-default-text.json', import.meta.url), JSON.stringify({ source: 'https://github.com/pkp/ojs locale/*/default.po', read_at: new Date().toISOString().slice(0, 10), fingerprints: [...out].sort() }, null, 0) + '\n')
console.log(`${out.size} fingerprints`)
