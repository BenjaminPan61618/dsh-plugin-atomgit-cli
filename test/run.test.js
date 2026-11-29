import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { buildChildEnv } from '../index.js'
import { commandLine, resolveCommand, runCli } from '../lib/run.js'

/**
 * Resolve the CLI for these tests, or undefined when it is not installed.
 * @returns {string | undefined} absolute executable path.
 */
function findCli() {
  try {
    return resolveCommand('ag-cli', { env: buildChildEnv(), extraDirectories: [] }).path
  } catch {
    return undefined
  }
}

const executable = findCli()
const env = buildChildEnv()

describe('resolveCommand', () => {
  it('reports a missing executable with the searched directories', () => {
    assert.throws(
      () => resolveCommand('definitely-not-a-real-ag-cli', { env: { PATH: '/usr/bin' } }),
      error => error.name === 'CommandUnavailableError'
        && error.searched.includes('/usr/bin')
        && /not installed or not on PATH/.test(error.message),
    )
  })

  it('rejects a configured path that is not executable', () => {
    assert.throws(() => resolveCommand('/etc/hosts', { env }), /not executable/)
  })

  it('finds a known executable on PATH', () => {
    const resolved = resolveCommand('sh', { env: { PATH: '/bin:/usr/bin' } })
    assert.match(resolved.path, /\/(bin|usr\/bin)\/sh$/)
  })
})

describe('commandLine', () => {
  it('quotes only the arguments that need it', () => {
    assert.equal(commandLine(['pr', 'create', '--title', 'fix the bug']), 'ag-cli pr create --title "fix the bug"')
  })
})

describe('runCli', { skip: executable === undefined ? 'ag-cli is not installed' : false }, () => {
  const base = {
    executable,
    cwd: process.cwd(),
    timeoutMs: 30_000,
    maxOutputBytes: 262_144,
    env,
  }

  it('runs ag-cli version', async () => {
    const result = await runCli({ ...base, args: ['version'] })
    assert.equal(result.exitCode, 0)
    assert.match(result.stdout, /ag-cli version/)
    assert.equal(result.truncated, false)
    assert.equal(result.timedOut, false)
  })

  it('returns the command tree as JSON', async () => {
    const result = await runCli({ ...base, args: ['--raw-output', 'schema', 'pr', 'create'] })
    assert.equal(result.exitCode, 0)
    const parsed = JSON.parse(result.stdout)
    assert.equal(parsed.formatVersion, 1)
    assert.equal(parsed.command.path, 'ag-cli pr create')
    assert.ok(parsed.command.flags.some(flag => flag.name === 'title'))
  })

  it('feeds standard input to the process', async () => {
    const result = await runCli({ ...base, executable: '/bin/cat', args: [], stdin: 'hello\nworld' })
    assert.equal(result.exitCode, 0)
    assert.equal(result.stdout, 'hello\nworld')
  })

  it('reports a non-zero exit code rather than throwing', async () => {
    const result = await runCli({ ...base, args: ['schema', 'not-a-command'] })
    assert.notEqual(result.exitCode, 0)
    assert.notEqual(result.stderr.trim(), '')
  })

  it('marks captured output as truncated', async () => {
    const result = await runCli({ ...base, args: ['schema'], maxOutputBytes: 200 })
    assert.equal(result.exitCode, 0)
    assert.equal(result.truncated, true)
    assert.ok(result.stdout.length <= 200)
  })

  it('kills a command that outlives its deadline', async () => {
    await assert.rejects(
      runCli({ ...base, executable: '/bin/sleep', args: ['30'], timeoutMs: 500 }),
      /timed out after 500ms/,
    )
  })

  it('honours cancellation', async () => {
    const controller = new AbortController()
    const running = runCli({ ...base, executable: '/bin/sleep', args: ['30'], timeoutMs: 30_000, signal: controller.signal })
    controller.abort(new Error('user cancelled'))
    await assert.rejects(running, /user cancelled/)
  })
})
