/**
 * Run `ag-cli` as a child process: locate the executable, pass literal
 * arguments without a shell, and bound time and captured output.
 */

import { spawn } from 'node:child_process'
import { accessSync, constants, statSync } from 'node:fs'
import { createRequire } from 'node:module'
import { homedir } from 'node:os'
import { basename, delimiter, dirname, isAbsolute, join, resolve } from 'node:path'

/** Directories searched after `PATH` when the executable is not on it. */
const FALLBACK_DIRECTORIES = [
  '/opt/homebrew/bin',
  '/usr/local/bin',
  '/usr/bin',
  '/bin',
  join(homedir(), '.local/bin'),
  join(homedir(), 'bin'),
  join(homedir(), '.npm-global/bin'),
]

/** Platform packages of the npm CLI, each carrying the native binary. */
const PLATFORM_PACKAGES = {
  'darwin-arm64': '@hust-open-atom-club/atomgit-cli-darwin-arm64',
  'darwin-x64': '@hust-open-atom-club/atomgit-cli-darwin-x64',
  'linux-arm64': '@hust-open-atom-club/atomgit-cli-linux-arm64',
  'linux-loong64': '@hust-open-atom-club/atomgit-cli-linux-loong64',
  'linux-x64': '@hust-open-atom-club/atomgit-cli-linux-x64',
  'win32-arm64': '@hust-open-atom-club/atomgit-cli-win32-arm64',
  'win32-x64': '@hust-open-atom-club/atomgit-cli-win32-x64',
}

/** Resolves package subpaths the way this installed plugin would. */
const requireFromPlugin = createRequire(import.meta.url)

/** Thrown when the CLI executable cannot be found. */
export class CommandUnavailableError extends Error {
  /**
   * @param {string} message - what could not be found.
   * @param {readonly string[]} searched - directories that were searched.
   */
  constructor(message, searched) {
    super(message)
    this.name = 'CommandUnavailableError'
    this.searched = searched
  }
}

/**
 * Expand a leading `~` and resolve a user-supplied path.
 * @param {string} value - configured or requested command/path.
 * @returns {string} an absolute path.
 */
function expandPath(value) {
  if (value === '~') return homedir()
  if (value.startsWith('~/')) return join(homedir(), value.slice(2))
  return isAbsolute(value) ? value : resolve(value)
}

/**
 * Whether a path is an executable regular file.
 * @param {string} candidate - absolute path to test.
 * @returns {boolean} true when it can be executed.
 */
function isExecutableFile(candidate) {
  try {
    if (!statSync(candidate).isFile()) return false
    accessSync(candidate, constants.X_OK)
    return true
  } catch {
    return false
  }
}

/**
 * Directories searched for a bare executable name, in order.
 * @param {Readonly<Record<string, string | undefined>>} env - child environment.
 * @param {readonly string[]} extraDirectories - additional directories, highest priority after PATH.
 * @param {readonly string[]} [fallbacks] - directories searched last, defaulting to the well-known install paths.
 * @returns {string[]} unique absolute directories.
 */
export function searchDirectories(env, extraDirectories = [], fallbacks = FALLBACK_DIRECTORIES) {
  const fromPath = (env.PATH ?? '').split(delimiter).filter(directory => directory.length > 0)
  const ordered = [...extraDirectories.map(directory => expandPath(directory)), ...fromPath, ...fallbacks]
  return [...new Set(ordered)]
}

/**
 * Resolve the native binary shipped by this plugin's `@hust-open-atom-club/atomgit-cli`
 * optional dependency. Registry installs of the plugin have it; a linked
 * directory install does not, and PATH resolution covers that case.
 * @param {object} [options] - overrides for tests.
 * @param {string} [options.platform] - target platform, defaults to `process.platform`.
 * @param {string} [options.arch] - target architecture, defaults to `process.arch`.
 * @param {(specifier: string) => string} [options.resolve] - module resolver to use.
 * @returns {string | undefined} absolute binary path, or undefined when unavailable.
 */
export function resolveBundledBinary(options = {}) {
  const platform = options.platform ?? process.platform
  const arch = options.arch ?? process.arch
  const resolveSpecifier = options.resolve ?? (specifier => requireFromPlugin.resolve(specifier))
  const packageName = PLATFORM_PACKAGES[`${platform}-${arch}`]
  if (packageName === undefined) return undefined
  const executable = platform === 'win32' ? 'ag-cli.exe' : 'ag-cli'
  try {
    return resolveSpecifier(`${packageName}/bin/${executable}`)
  } catch {
    return undefined
  }
}

/** Shim suffixes that Windows installers put on `PATH` instead of the binary. */
const WINDOWS_SHIMS = ['.cmd', '.bat']

/**
 * Whether a path is npm's shim for this CLI.
 *
 * Only `ag-cli.cmd`/`.bat` may be followed: any other `.cmd` in a searched
 * directory must not be silently replaced by the AtomGit binary.
 * @param {string} shim - candidate shim path.
 * @returns {boolean} true when the shim exists and belongs to ag-cli.
 */
function isAtomGitShim(shim) {
  const name = basename(shim).toLowerCase()
  return (name === 'ag-cli.cmd' || name === 'ag-cli.bat') && isRegularFile(shim)
}

/**
 * Follow a Windows npm shim to the platform binary it wraps.
 *
 * `npm install -g` writes `<prefix>\\ag-cli.cmd` and the real executable to
 * `<prefix>\\node_modules\\@hust-open-atom-club\\atomgit-cli-win32-<arch>\\bin\\ag-cli.exe`.
 * Running that executable avoids handing arguments to `cmd.exe`.
 * @param {string} shim - absolute path of the `.cmd` or `.bat` shim.
 * @param {string} arch - target architecture.
 * @returns {string | undefined} the sibling executable when it exists.
 */
function executableBehindWindowsShim(shim, arch) {
  if (!isAtomGitShim(shim)) return undefined
  const prefix = dirname(shim)
  const packageName = `@hust-open-atom-club/atomgit-cli-win32-${arch}`

  // npm's cmd shim runs the CLI package, so resolve the platform binary the
  // way that package does. This works whether npm hoisted the optional
  // dependency to the prefix or nested it inside the CLI package.
  const cliPackage = join(prefix, 'node_modules', '@hust-open-atom-club', 'atomgit-cli')
  if (isDirectory(cliPackage)) {
    try {
      const resolved = createRequire(join(cliPackage, 'noop.js')).resolve(`${packageName}/bin/ag-cli.exe`)
      if (isExecutableFile(resolved)) return resolved
    } catch {
      // Fall through to the hoisted layout below.
    }
  }

  const hoisted = join(prefix, 'node_modules', packageName, 'bin', 'ag-cli.exe')
  return isExecutableFile(hoisted) ? hoisted : undefined
}

/**
 * Whether a path is an existing regular file.
 * @param {string} candidate - absolute path to test.
 * @returns {boolean} true when it is a file.
 */
function isRegularFile(candidate) {
  try {
    return statSync(candidate).isFile()
  } catch {
    return false
  }
}

/**
 * Whether a path is an existing directory.
 * @param {string} candidate - absolute path to test.
 * @returns {boolean} true when it is a directory.
 */
function isDirectory(candidate) {
  try {
    return statSync(candidate).isDirectory()
  } catch {
    return false
  }
}

/** Whether a candidate name is a Windows command shim. */
function isWindowsShim(name) {
  return WINDOWS_SHIMS.some(suffix => name.toLowerCase().endsWith(suffix))
}

/**
 * Resolve the CLI executable.
 * @param {string} command - configured executable name or path.
 * @param {object} options - resolution inputs.
 * @param {Readonly<Record<string, string | undefined>>} options.env - child environment.
 * @param {readonly string[]} [options.extraDirectories] - extra directories to search.
 * @param {readonly string[]} [options.fallbacks] - directories searched after PATH.
 * @param {string} [options.platform] - target platform, defaults to `process.platform`.
 * @param {string} [options.arch] - target architecture, defaults to `process.arch`.
 * @param {string | undefined} [options.bundled] - pre-resolved bundled binary, `undefined` to look it up.
 * @returns {{ path: string, searched: string[], source: 'config-path'|'path'|'bundled' }} the executable, the
 *   searched directories, and where it came from.
 * @throws {CommandUnavailableError} when nothing executable matches.
 */
export function resolveCommand(command, options) {
  const requested = String(command ?? '').trim()
  if (requested.length === 0) throw new CommandUnavailableError('No ag-cli command is configured', [])
  const platform = options.platform ?? process.platform
  const arch = options.arch ?? process.arch
  const searched = searchDirectories(options.env, options.extraDirectories ?? [], options.fallbacks)

  if (requested.includes('/') || requested.includes('\\')) {
    const candidate = expandPath(requested)
    if (isWindowsShim(candidate)) {
      const executable = executableBehindWindowsShim(candidate, arch)
      if (executable !== undefined) return { path: executable, searched: [candidate], source: 'config-path' }
    }
    if (isExecutableFile(candidate)) return { path: candidate, searched: [candidate], source: 'config-path' }
    throw new CommandUnavailableError(`Configured AtomGit CLI path is not executable: ${candidate}`, [candidate])
  }

  for (const directory of searched) {
    // A `.exe` is the real binary; `.cmd`/`.bat` are shims that are followed
    // to it, so no argument ever reaches a shell.
    const names = platform === 'win32'
      ? [`${requested}.exe`, `${requested}.cmd`, `${requested}.bat`]
      : [requested]
    for (const name of names) {
      const candidate = join(directory, name)
      if (isWindowsShim(name)) {
        const executable = executableBehindWindowsShim(candidate, arch)
        if (executable !== undefined) return { path: executable, searched, source: 'path' }
        continue
      }
      if (isExecutableFile(candidate)) return { path: candidate, searched, source: 'path' }
    }
  }

  // The npm package of this plugin depends on the CLI, so a registry install
  // already carries the native binary.
  if (requested === 'ag-cli') {
    const bundled = options.bundled === undefined ? resolveBundledBinary() : options.bundled
    if (bundled !== undefined && isExecutableFile(bundled)) return { path: bundled, searched, source: 'bundled' }
  }

  throw new CommandUnavailableError(
    `The AtomGit CLI "${requested}" is not installed or not on PATH. Install it with \`brew install atomgit-cli\` or \`npm install -g @hust-open-atom-club/atomgit-cli\`, install this plugin from its npm package so it brings the CLI, then sign in with \`ag-cli auth login\`.`,
    searched,
  )
}

/**
 * Remove ANSI escape sequences and normalize carriage returns.
 * @param {string} text - decoded output.
 * @returns {string} terminal-free text.
 */
export function stripTerminalSequences(text) {
  return text
    // eslint-disable-next-line no-control-regex
    .replace(/\u001B\][^\u0007\u001B]*(?:\u0007|\u001B\\)/g, '')
    // eslint-disable-next-line no-control-regex
    .replace(/\u001B\[[0-9;?]*[ -/]*[@-~]/g, '')
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
}

/** Captures one stream up to a byte limit and reports truncation. */
class ByteCollector {
  /**
   * @param {number} limit - maximum captured bytes.
   */
  constructor(limit) {
    this.limit = limit
    this.chunks = []
    this.length = 0
    this.truncated = false
  }

  /**
   * @param {Buffer} chunk - arriving output.
   * @returns {void}
   */
  push(chunk) {
    if (this.length >= this.limit) {
      this.truncated = true
      return
    }
    const room = this.limit - this.length
    if (chunk.length > room) {
      this.chunks.push(chunk.subarray(0, room))
      this.length = this.limit
      this.truncated = true
      return
    }
    this.chunks.push(chunk)
    this.length += chunk.length
  }

  /** @returns {string} captured text with terminal sequences removed. */
  get text() {
    return stripTerminalSequences(Buffer.concat(this.chunks).toString('utf8'))
  }
}

/**
 * Stop a child and, on POSIX, everything it spawned.
 * @param {import('node:child_process').ChildProcess} child - running process.
 * @param {NodeJS.Signals} signal - signal to send.
 * @returns {void}
 */
function signalProcessTree(child, signal) {
  if (child.pid === undefined) return
  try {
    if (process.platform === 'win32') child.kill(signal)
    else process.kill(-child.pid, signal)
  } catch {
    try {
      child.kill(signal)
    } catch {
      // The process already exited.
    }
  }
}

/**
 * Format one invocation for display.
 * @param {readonly string[]} args - arguments passed to the CLI.
 * @returns {string} a readable command line.
 */
export function commandLine(args) {
  return ['ag-cli', ...args].map(part => (/\s/.test(part) || part.length === 0 ? JSON.stringify(part) : part)).join(' ')
}

/**
 * Run the CLI once.
 * @param {object} options - invocation options.
 * @param {string} options.executable - resolved executable path.
 * @param {readonly string[]} options.args - literal arguments.
 * @param {string} options.cwd - working directory.
 * @param {string} [options.stdin] - text for standard input.
 * @param {number} options.timeoutMs - deadline for the whole command.
 * @param {number} options.maxOutputBytes - captured bytes per stream.
 * @param {Readonly<Record<string, string | undefined>>} options.env - child environment.
 * @param {AbortSignal} [options.signal] - cancellation.
 * @returns {Promise<{exitCode: number, signal: string | null, stdout: string, stderr: string,
 *   truncated: boolean, timedOut: boolean, durationMs: number}>} the settled result.
 */
export function runCli(options) {
  const { executable, args, cwd, stdin, timeoutMs, maxOutputBytes, env, signal } = options
  return new Promise((settle, fail) => {
    const startedAt = Date.now()
    let child
    try {
      child = spawn(executable, [...args], {
        cwd,
        env,
        stdio: [stdin === undefined ? 'ignore' : 'pipe', 'pipe', 'pipe'],
        detached: process.platform !== 'win32',
        windowsHide: true,
      })
    } catch (error) {
      fail(error)
      return
    }

    const stdout = new ByteCollector(maxOutputBytes)
    const stderr = new ByteCollector(maxOutputBytes)
    let timedOut = false
    let settled = false
    /** @type {NodeJS.Timeout | undefined} */
    let timer

    const stopTimer = () => {
      if (timer !== undefined) clearTimeout(timer)
    }
    const settleOnce = (result) => {
      if (settled) return
      settled = true
      stopTimer()
      signal?.removeEventListener('abort', onAbort)
      settle(result)
    }
    const failOnce = (error) => {
      if (settled) return
      settled = true
      stopTimer()
      signal?.removeEventListener('abort', onAbort)
      fail(error)
    }
    const onAbort = () => {
      signalProcessTree(child, 'SIGTERM')
      const hardKill = setTimeout(() => signalProcessTree(child, 'SIGKILL'), 3000)
      hardKill.unref?.()
    }

    timer = timeoutMs > 0
      ? setTimeout(() => {
        timedOut = true
        onAbort()
      }, timeoutMs)
      : undefined
    timer?.unref?.()

    if (signal !== undefined) {
      if (signal.aborted) onAbort()
      else signal.addEventListener('abort', onAbort, { once: true })
    }

    child.stdout?.on('data', chunk => stdout.push(chunk))
    child.stderr?.on('data', chunk => stderr.push(chunk))
    if (stdin !== undefined && child.stdin !== null) {
      child.stdin.on('error', () => {})
      child.stdin.end(stdin)
    }
    child.on('error', error => {
      const code = /** @type {NodeJS.ErrnoException} */ (error).code
      if (code === 'ENOENT') {
        failOnce(new CommandUnavailableError(`The AtomGit CLI could not start: ${executable} disappeared`, [executable]))
        return
      }
      failOnce(error)
    })
    child.on('close', (code, signalName) => {
      if (signal?.aborted) {
        const reason = signal.reason
        failOnce(reason instanceof Error ? reason : new Error('AtomGit CLI call cancelled'))
        return
      }
      if (timedOut) {
        failOnce(new Error(`AtomGit CLI call timed out after ${timeoutMs}ms (${commandLine(args)}); raise timeout_ms for a long-running command`))
        return
      }
      settleOnce({
        exitCode: code ?? -1,
        signal: signalName,
        stdout: stdout.text,
        stderr: stderr.text,
        truncated: stdout.truncated || stderr.truncated,
        timedOut,
        durationMs: Date.now() - startedAt,
      })
    })
  })
}
