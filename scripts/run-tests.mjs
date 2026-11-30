/**
 * Run the test suite with explicit file paths.
 *
 * `node --test test/` and `node --test test/*.test.js` are not portable: the
 * directory argument is only expanded by newer runtimes, and a shell glob is
 * not expanded by `cmd.exe`. Discover the files here and pass them literally.
 */

import { spawnSync } from 'node:child_process'
import { readdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const testDirectory = join(dirname(fileURLToPath(import.meta.url)), '..', 'test')
const files = readdirSync(testDirectory)
  .filter(name => name.endsWith('.test.js'))
  .sort()
  .map(name => join(testDirectory, name))

if (files.length === 0) {
  console.error('no test files found in test/')
  process.exit(1)
}

const result = spawnSync(process.execPath, ['--test', ...files], { stdio: 'inherit' })
if (result.error) {
  console.error(result.error.message)
  process.exit(1)
}
process.exit(result.status ?? 1)
