/**
 * Audit the safety model against the installed `ag-cli`: every public command
 * is classified, and a command path the parser cannot read is reported as a
 * tree gap. Run it after an `ag-cli` upgrade and after editing
 * `lib/classify.js`.
 *
 *   node scripts/audit-commands.mjs [--fail-on-gaps] [--show-reads]
 */

import { execFileSync } from 'node:child_process'
import { classifyCommand, readCommandPath } from '../lib/classify.js'
import { resolveCommand } from '../lib/run.js'

const args = new Set(process.argv.slice(2))
const failOnGaps = args.has('--fail-on-gaps')
const showReads = args.has('--show-reads')

/** @type {string} */
let raw
try {
  // Same resolution as the plugin, so a Windows npm shim is followed to the
  // real executable instead of being handed to a shell.
  const { path: cli } = resolveCommand(process.env.AG_CLI_PATH ?? 'ag-cli', { env: process.env })
  raw = execFileSync(cli, ['schema'], { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 })
} catch (error) {
  console.error(`cannot read the command tree: run this where ag-cli is installed (${error.message})`)
  process.exit(2)
}

const tree = JSON.parse(raw)
const counts = { read: 0, write: 0, denied: 0 }
const reads = []
const gaps = []

for (const entry of tree.commands) {
  const parts = entry.path.split(' ').slice(1)
  if (parts.length === 0) continue
  const verdict = classifyCommand(parts)
  counts[verdict.kind] += 1
  if (verdict.kind === 'read' && showReads) reads.push(entry.path)
  if (readCommandPath(parts).length !== parts.length) gaps.push(entry.path)
}

console.log(`ag-cli ${tree.cliVersion.version}: ${counts.read} read-only, ${counts.write} gated, ${counts.denied} refused`)
if (showReads) console.log(`\nread-only:\n  ${reads.join('\n  ')}`)

if (gaps.length > 0) {
  console.error(`\ncommand paths the classifier does not parse (${gaps.length}):\n  ${gaps.join('\n  ')}`)
  if (failOnGaps) process.exit(1)
} else {
  console.log('every command path is parsed')
}
