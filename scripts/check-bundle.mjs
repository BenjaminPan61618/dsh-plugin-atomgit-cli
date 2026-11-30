/**
 * Bundle preflight for CI: the manifest, the patch, the locales, and the icon
 * must describe files that exist, so a broken bundle cannot reach the Plugins
 * page. Dependency-free by design; the plugin itself has no runtime packages.
 */

import { readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('..', import.meta.url))
const problems = []

/**
 * Read and parse a JSON file under the package root.
 * @param {string} relative - package-relative path.
 * @returns {any} the parsed value.
 */
function json(relative) {
  try {
    return JSON.parse(readFileSync(join(root, relative), 'utf8'))
  } catch (error) {
    problems.push(`${relative}: ${error instanceof Error ? error.message : String(error)}`)
    return undefined
  }
}

/**
 * Record a missing or oversized file.
 * @param {string} relative - package-relative path.
 * @param {number} [maxBytes] - optional size ceiling.
 * @returns {void}
 */
function requireFile(relative, maxBytes) {
  try {
    const stats = statSync(join(root, relative))
    if (stats.isDirectory()) {
      if (maxBytes !== undefined) problems.push(`${relative}: expected a file, found a directory`)
      return
    }
    if (!stats.isFile()) problems.push(`${relative}: not a regular file`)
    else if (maxBytes !== undefined && stats.size > maxBytes) problems.push(`${relative}: ${stats.size} bytes exceeds ${maxBytes}`)
  } catch {
    problems.push(`${relative}: missing`)
  }
}

const pkg = json('package.json')
if (pkg !== undefined) {
  if (typeof pkg.name !== 'string' || pkg.name.length === 0) problems.push('package.json: name is required')
  if (typeof pkg.version !== 'string') problems.push('package.json: version is required')
  if (pkg.dsh?.bundle?.patch === undefined) problems.push('package.json: dsh.bundle.patch is required for a bundle')

  const patch = pkg.dsh?.bundle?.patch
  if (typeof patch === 'string') {
    requireFile(patch)
    try {
      const text = readFileSync(join(root, patch), 'utf8')
      if (!text.includes('- insert:')) problems.push(`${patch}: expected an insert list`)
      if (!text.includes(pkg.name)) problems.push(`${patch}: does not name the package "${pkg.name}"`)
    } catch {
      // requireFile already reported the missing patch.
    }
  }

  for (const [key, target] of Object.entries(pkg.exports ?? {})) {
    if (typeof target !== 'string' || target.includes('*')) continue
    if (!target.endsWith('.json') && !target.endsWith('.js') && !target.endsWith('.svg')) continue
    requireFile(target.replace(/^\.\//, ''), key === './icon' || target.endsWith('.svg') ? 256 * 1024 : undefined)
  }

  for (const entry of pkg.files ?? []) {
    const literal = entry.replace(/\/\*.*$/, '')
    if (literal !== entry) continue
    requireFile(literal)
  }
}

for (const locale of ['locale/en.json', 'locale/zh.json']) {
  const catalog = json(locale)
  if (catalog === undefined) continue
  if (typeof catalog.meta?.title !== 'string' || catalog.meta.title.length === 0) problems.push(`${locale}: meta.title is required`)
  if (typeof catalog.meta?.description !== 'string' || catalog.meta.description.length === 0) problems.push(`${locale}: meta.description is required`)
}

requireFile('README.md')
requireFile('LICENSE')
requireFile('assets/atomgit-cli.md')
requireFile('icon.svg', 256 * 1024)

if (problems.length > 0) {
  console.error(`bundle check failed:\n  - ${problems.join('\n  - ')}`)
  process.exit(1)
}
console.log(`bundle check passed: ${pkg?.name}@${pkg?.version}`)
