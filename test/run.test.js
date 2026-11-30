import assert from 'node:assert/strict'
import { chmodSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { describe, it } from 'node:test'
import { tmpdir } from 'node:os'
import { basename, dirname, join, resolve } from 'node:path'
import { buildChildEnv } from '../index.js'
import { commandLine, resolveBundledBinary, resolveCommand, runCli } from '../lib/run.js'

/**
 * Resolve the CLI for these tests, or undefined when it is not installed.
 * @returns {string | undefined} absolute executable path.
 */
function findCli() {
  try {
    return resolveCommand(process.env.AG_CLI_PATH ?? 'ag-cli', { env: buildChildEnv(), extraDirectories: [] }).path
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
    const directory = dirname(process.execPath)
    const name = basename(process.execPath).replace(/\.exe$/i, '')
    const resolved = resolveCommand(name, { env: { PATH: directory } })
    assert.equal(resolved.source, 'path')
    assert.equal(resolve(resolved.path), resolve(process.execPath))
  })

  it('follows a Windows npm shim to the platform binary', () => {
    const prefix = mkdtempSync(join(tmpdir(), 'ag-cli-shim-'))
    try {
      writeFileSync(join(prefix, 'ag-cli.cmd'), '@echo off\r\n')
      const binDirectory = join(prefix, 'node_modules', '@hust-open-atom-club', 'atomgit-cli-win32-x64', 'bin')
      mkdirSync(binDirectory, { recursive: true })
      const executablePath = join(binDirectory, 'ag-cli.exe')
      writeFileSync(executablePath, '')
      chmodSync(executablePath, 0o755)

      const resolved = resolveCommand('ag-cli', {
        env: { PATH: prefix }, fallbacks: [], platform: 'win32', arch: 'x64', bundled: undefined,
      })
      assert.equal(realpathSync(resolved.path), realpathSync(executablePath))
      assert.equal(resolved.source, 'path')
    } finally {
      rmSync(prefix, { recursive: true, force: true })
    }
  })

  it('never substitutes the AtomGit binary for another command', () => {
    const prefix = mkdtempSync(join(tmpdir(), 'ag-cli-other-'))
    try {
      writeFileSync(join(prefix, 'ag-cli.cmd'), '@echo off\r\n')
      const binDirectory = join(prefix, 'node_modules', '@hust-open-atom-club', 'atomgit-cli-win32-x64', 'bin')
      mkdirSync(binDirectory, { recursive: true })
      const executablePath = join(binDirectory, 'ag-cli.exe')
      writeFileSync(executablePath, '')
      chmodSync(executablePath, 0o755)

      assert.throws(
        () => resolveCommand('my-missing-custom-ag', {
          env: { PATH: prefix }, fallbacks: [], platform: 'win32', arch: 'x64', bundled: process.execPath,
        }),
        error => error.name === 'CommandUnavailableError',
      )
      assert.throws(
        () => resolveCommand(join(prefix, 'other.cmd'), {
          env: { PATH: prefix }, fallbacks: [], platform: 'win32', arch: 'x64', bundled: process.execPath,
        }),
        error => error.name === 'CommandUnavailableError',
      )
    } finally {
      rmSync(prefix, { recursive: true, force: true })
    }
  })

  it('follows the shim through a nested platform package', () => {
    const prefix = mkdtempSync(join(tmpdir(), 'ag-cli-nested-'))
    try {
      writeFileSync(join(prefix, 'ag-cli.cmd'), '@echo off\r\n')
      const cliPackage = join(prefix, 'node_modules', '@hust-open-atom-club', 'atomgit-cli')
      mkdirSync(cliPackage, { recursive: true })
      writeFileSync(join(cliPackage, 'package.json'), JSON.stringify({ name: '@hust-open-atom-club/atomgit-cli', version: '0.0.0' }))
      const binDirectory = join(cliPackage, 'node_modules', '@hust-open-atom-club', 'atomgit-cli-win32-x64', 'bin')
      mkdirSync(binDirectory, { recursive: true })
      const executablePath = join(binDirectory, 'ag-cli.exe')
      writeFileSync(executablePath, '')
      chmodSync(executablePath, 0o755)

      const resolved = resolveCommand('ag-cli', {
        env: { PATH: prefix }, fallbacks: [], platform: 'win32', arch: 'x64', bundled: undefined,
      })
      assert.equal(realpathSync(resolved.path), realpathSync(executablePath))
    } finally {
      rmSync(prefix, { recursive: true, force: true })
    }
  })

  it('falls back to the bundled CLI dependency when PATH has none', () => {
    const bundled = resolveCommand('ag-cli', {
      env: { PATH: '/nonexistent' }, fallbacks: [], bundled: process.execPath,
    })
    assert.deepEqual({ path: bundled.path, source: bundled.source }, { path: process.execPath, source: 'bundled' })
  })

  it('never substitutes the bundled CLI for another configured command', () => {
    assert.throws(
      () => resolveCommand('my-ag', { env: { PATH: '/nonexistent' }, fallbacks: [], bundled: process.execPath }),
      error => error.name === 'CommandUnavailableError' && /not installed or not on PATH/.test(error.message),
    )
  })
})

describe('resolveBundledBinary', () => {
  const resolveTo = expected => specifier => {
    if (specifier !== expected) throw new Error(`unexpected specifier: ${specifier}`)
    return '/fixture/ag-cli'
  }

  it('resolves the platform package of the bundled CLI', () => {
    assert.equal(
      resolveBundledBinary({ platform: 'darwin', arch: 'arm64', resolve: resolveTo('@hust-open-atom-club/atomgit-cli-darwin-arm64/bin/ag-cli') }),
      '/fixture/ag-cli',
    )
    assert.equal(
      resolveBundledBinary({ platform: 'win32', arch: 'x64', resolve: resolveTo('@hust-open-atom-club/atomgit-cli-win32-x64/bin/ag-cli.exe') }),
      '/fixture/ag-cli',
    )
  })

  it('reports no binary for an unsupported platform or a missing package', () => {
    assert.equal(resolveBundledBinary({ platform: 'plan9', arch: 'mips', resolve: () => '/fixture/ag-cli' }), undefined)
    assert.equal(resolveBundledBinary({ platform: 'linux', arch: 'arm64', resolve: () => { throw new Error('missing') } }), undefined)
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
    const result = await runCli({
      ...base,
      executable: process.execPath,
      args: ['-e', 'process.stdin.pipe(process.stdout)'],
      stdin: 'hello\nworld',
    })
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
      runCli({
        ...base,
        executable: process.execPath,
        args: ['-e', 'setTimeout(() => {}, 30000)'],
        timeoutMs: 500,
      }),
      /timed out after 500ms/,
    )
  })

  it('honours cancellation', async () => {
    const controller = new AbortController()
    const running = runCli({
      ...base,
      executable: process.execPath,
      args: ['-e', 'setTimeout(() => {}, 30000)'],
      timeoutMs: 30_000,
      signal: controller.signal,
    })
    controller.abort(new Error('user cancelled'))
    await assert.rejects(running, /user cancelled/)
  })
})
