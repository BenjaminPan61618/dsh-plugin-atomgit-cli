/**
 * AtomGit plugin for DeepSeek Harness: one model-facing `atomgit` tool over
 * `ag-cli`, plus an `atomgit` skill that explains the command tree, the output
 * conventions, and the authorization rules for changing AtomGit state.
 *
 * The tool takes an argument list rather than a command string, so nothing is
 * interpreted by a shell, and it refuses a state change unless the caller
 * declares `mutation: true`.
 */

import { readFileSync, statSync } from 'node:fs'
import { isAbsolute, resolve } from 'node:path'
import { classifyCommand, stripExecutableName } from './lib/classify.js'
import { commandLine, resolveCommand, runCli } from './lib/run.js'

/** Plugin name registered with the Loader. */
export const name = 'atomgit-cli'

/** Services required before activation. The skill registry is optional. */
export const inject = ['tools']

/** Deployment defaults; every field is overridable from the Loader row's `config`. */
const DEFAULTS = Object.freeze({
  command: 'ag-cli',
  timeoutMs: 120_000,
  maxTimeoutMs: 600_000,
  maxOutputBytes: 262_144,
  maxRenderChars: 24_000,
  allowMutations: true,
  extraPath: [],
})

/** Largest standard input accepted, in bytes. */
const MAX_STDIN_BYTES = 2 * 1024 * 1024
/** Largest argument list accepted, in elements. */
const MAX_ARGS = 256
/** Largest total argument text accepted, in bytes. */
const MAX_ARGS_BYTES = 64 * 1024

const SKILL_DESCRIPTION =
  'Operate AtomGit (AtomGit 仓库、Issue、Pull Request、Release、Tag、Actions、组织与用户) through the `atomgit` tool, '
  + 'which runs the `ag-cli` command line. Use for any AtomGit task: finding or creating issues, reviewing, fixing or '
  + 'merging pull requests, triaging Actions runs, publishing releases, inspecting repositories, searching AtomGit, or '
  + 'calling an AtomGit API endpoint. Load it before the first `atomgit` call for the command map, JSON and paging '
  + 'conventions, repository inference, and the rules that gate writes and merges.'

const TOOL_DESCRIPTION = [
  'Run the AtomGit CLI (`ag-cli`) for AtomGit repositories, issues, pull requests, releases, tags, Actions runs, organizations, users, and raw API calls.',
  '`args` is the argument list after `ag-cli`, one element per argument: ["pr", "view", "owner/repo", "42", "--json"]. Never pass one shell-style string.',
  'Repository-scoped commands infer owner/repo from the Git remote of `cwd` (default: the session directory), so pass `owner/repo` explicitly when that directory is not the target repository.',
  'Read-only commands run directly. A command that changes AtomGit state is refused unless `mutation` is true, so set it only for a change the user asked for.',
  'Use `--json` where the CLI supports it, keep list commands small with `-L`, and read exact flags for the installed version with ["schema", "pr", "create"].',
  'A non-zero exit code is returned together with the CLI stderr.',
].join(' ')

const PARAMETERS = {
  type: 'object',
  properties: {
    args: {
      type: 'array',
      items: { type: 'string' },
      description: 'Arguments after `ag-cli`, one element per argument, with each flag in its own element. Example: ["issue", "view", "owner/repo", "12", "--json"].',
    },
    cwd: {
      type: 'string',
      description: 'Directory that supplies Git repository context and relative paths; defaults to the session working directory.',
    },
    stdin: {
      type: 'string',
      description: 'Text for standard input, used by `--body-file -` and `api --input -`. Never pass a credential this way; it is kept in the session log.',
    },
    mutation: {
      type: 'boolean',
      description: 'Set true only to authorize a command that changes AtomGit state (create, edit, comment, close, merge, delete, upload, cancel, rerun). Read-only calls must omit it.',
    },
    timeout_ms: {
      type: 'integer',
      description: 'Deadline for the whole command in milliseconds. Defaults to the plugin timeout and is capped by its maximum.',
    },
  },
  required: ['args'],
}

const OUTPUT_SCHEMA = {
  type: 'object',
  properties: {
    command: { type: 'string' },
    exitCode: { type: 'integer' },
    stdout: { type: 'string' },
    stderr: { type: 'string' },
    truncated: { type: 'boolean' },
    timedOut: { type: 'boolean' },
    durationMs: { type: 'integer' },
  },
  required: ['command', 'exitCode', 'stdout', 'stderr', 'truncated', 'timedOut', 'durationMs'],
}

/**
 * Reject a configuration value that would silently change tool behavior.
 * @param {string} key - configuration field.
 * @param {unknown} value - configured value.
 * @returns {unknown} the value to store.
 */
function checkValue(key, value) {
  const fail = (expectation) => {
    throw new TypeError(`atomgit-cli config "${key}" ${expectation}`)
  }
  switch (key) {
    case 'command':
      if (typeof value !== 'string' || value.trim().length === 0) fail('must be a non-empty executable name or path')
      return value.trim()
    case 'allowMutations':
      if (typeof value !== 'boolean') fail('must be true or false')
      return value
    case 'timeoutMs':
    case 'maxTimeoutMs':
    case 'maxOutputBytes':
    case 'maxRenderChars':
      if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) fail('must be a positive number')
      return Math.floor(value)
    case 'extraPath':
      if (!Array.isArray(value) || value.some(entry => typeof entry !== 'string')) fail('must be an array of directories')
      return [...value]
    default:
      return value
  }
}

/**
 * Merge a Loader row's config over the defaults, reporting unknown keys.
 * @param {unknown} raw - the row's `config` mapping.
 * @param {(message: string) => void} [warn] - sink for unknown keys.
 * @returns {Readonly<typeof DEFAULTS> & Record<string, unknown>} the effective configuration.
 */
export function configWithDefaults(raw, warn = () => {}) {
  /** @type {Record<string, unknown>} */
  const config = { ...DEFAULTS }
  if (raw !== undefined && raw !== null) {
    if (typeof raw !== 'object' || Array.isArray(raw)) throw new TypeError('atomgit-cli config must be a mapping')
    for (const [key, value] of Object.entries(raw)) {
      if (!Object.hasOwn(DEFAULTS, key)) {
        warn(`ignoring unknown config key "${key}"; known keys are ${Object.keys(DEFAULTS).join(', ')}`)
        continue
      }
      config[key] = checkValue(key, value)
    }
  }
  if (config.maxTimeoutMs < config.timeoutMs) {
    throw new TypeError('atomgit-cli config "maxTimeoutMs" must be greater than or equal to "timeoutMs"')
  }
  if (/** @type {number} */ (config.maxRenderChars) < 2000) {
    throw new TypeError('atomgit-cli config "maxRenderChars" must be at least 2000')
  }
  return Object.freeze(config)
}

/**
 * Validate the model-supplied call. With `soft`, report failure as undefined
 * instead of throwing, so a presenter can fall back to the generic card.
 * @param {unknown} raw - tool arguments.
 * @param {{soft?: boolean, maxTimeoutMs?: number}} [options] - validation mode.
 * @returns {{args: string[], cwd?: string, stdin?: string, mutation: boolean, timeoutMs?: number} | undefined}
 *   the normalized input.
 */
export function parseInput(raw, options = {}) {
  /** @param {string} message - failure reason. */
  const reject = (message) => {
    if (options.soft === true) return undefined
    throw new Error(message)
  }
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return reject('arguments must be an object')

  const record = /** @type {Record<string, unknown>} */ (raw)
  const args = record.args
  if (!Array.isArray(args) || args.length === 0) return reject('`args` must be a non-empty array of strings')
  if (args.length > MAX_ARGS) return reject(`\`args\` accepts at most ${MAX_ARGS} elements`)
  const strings = []
  for (const entry of args) {
    if (typeof entry !== 'string') return reject('every `args` element must be a string')
    if (entry.includes('\u0000')) return reject('`args` elements cannot contain a NUL byte')
    strings.push(entry)
  }
  if (strings.every(entry => entry.trim().length === 0)) return reject('`args` must name a command')

  const totalBytes = strings.reduce((sum, entry) => sum + Buffer.byteLength(entry), 0)
  if (totalBytes > MAX_ARGS_BYTES) return reject(`\`args\` totals more than ${MAX_ARGS_BYTES} bytes; pass long text through \`stdin\` or a file`)

  if (strings.length === 1 && /\s/.test(strings[0].trim()) && !strings[0].startsWith('-')) {
    return reject('`args` takes one element per argument, not a single command string; split it into ["pr", "view", "owner/repo", "42"]')
  }

  const cwd = record.cwd
  if (cwd !== undefined && (typeof cwd !== 'string' || cwd.length === 0)) return reject('`cwd` must be a non-empty directory path')

  const stdin = record.stdin
  if (stdin !== undefined) {
    if (typeof stdin !== 'string') return reject('`stdin` must be a string')
    if (Buffer.byteLength(stdin) > MAX_STDIN_BYTES) return reject(`\`stdin\` exceeds ${MAX_STDIN_BYTES} bytes; write a file and pass its path instead`)
  }

  const mutation = record.mutation
  if (mutation !== undefined && typeof mutation !== 'boolean') return reject('`mutation` must be true or false')

  const timeout = record.timeout_ms
  if (timeout !== undefined) {
    if (typeof timeout !== 'number' || !Number.isFinite(timeout) || timeout < 1000) return reject('`timeout_ms` must be a number of at least 1000')
    if (options.maxTimeoutMs !== undefined && timeout > options.maxTimeoutMs) {
      return reject(`\`timeout_ms\` cannot exceed the plugin maximum of ${options.maxTimeoutMs}ms`)
    }
  }

  return {
    args: strings,
    ...(cwd === undefined ? {} : { cwd }),
    ...(stdin === undefined ? {} : { stdin }),
    mutation: mutation === true,
    ...(timeout === undefined ? {} : { timeoutMs: Math.floor(timeout) }),
  }
}

/**
 * Build the child environment: the parent's variables minus credential-shaped
 * names, with paging and color disabled so output stays machine-readable.
 * @param {Readonly<Record<string, string | undefined>>} [parent] - source environment.
 * @returns {Record<string, string>} the child environment.
 */
export function buildChildEnv(parent = process.env) {
  const sensitive = /KEY|PASSWORD|PASSWD|SECRET|TOKEN|CREDENTIAL|AUTH/i
  /** @type {Record<string, string>} */
  const env = {}
  /** @type {string | undefined} */
  let path
  for (const [key, value] of Object.entries(parent)) {
    if (value === undefined) continue
    // Windows spells the variable `Path`; one canonical `PATH` keeps the
    // resolver's own lookup working on every platform.
    if (key.toLowerCase() === 'path') {
      path ??= value
      continue
    }
    if (key !== 'SSH_AUTH_SOCK' && sensitive.test(key)) continue
    env[key] = value
  }
  if (path !== undefined) env.PATH = path
  env.NO_COLOR = '1'
  env.CLICOLOR = '0'
  env.GIT_TERMINAL_PROMPT = '0'
  env.GIT_PAGER = 'cat'
  env.PAGER = 'cat'
  return env
}

/**
 * Shorten one result stream for the model while keeping both ends.
 * @param {string} text - captured output.
 * @param {number} limit - maximum characters.
 * @returns {string} the bounded text.
 */
export function boundText(text, limit) {
  if (text.length <= limit) return text
  const headLength = Math.floor(limit * 0.6)
  const tailLength = Math.floor(limit * 0.35)
  const elided = text.length - headLength - tailLength
  return `${text.slice(0, headLength)}\n\n… ${elided} characters elided …\n\n${text.slice(-tailLength)}`
}

/**
 * Render one invocation for the model.
 * @param {ReturnType<typeof configWithDefaults>} config - effective configuration.
 * @param {string} command - displayed command line.
 * @param {{exitCode: number, stdout: string, stderr: string, truncated: boolean}} result - captured result.
 * @returns {Array<{type: 'text', text: string}>} the model-facing content.
 */
export function renderResult(config, command, result) {
  const sections = []
  if (result.stdout.trim().length > 0) sections.push(result.stdout.trimEnd())
  if (result.stderr.trim().length > 0) sections.push(`stderr:\n${result.stderr.trimEnd()}`)

  let text = boundText(sections.join('\n\n'), /** @type {number} */ (config.maxRenderChars))
  if (text.length === 0) text = `\`${command}\` produced no output.`
  if (result.truncated) text += '\n\n[output truncated at maxOutputBytes; raise the plugin\'s maxOutputBytes or narrow the command]'
  if (result.exitCode !== 0) text += `\n\n[exit code: ${result.exitCode}]`
  return [{ type: 'text', text }]
}

/**
 * Register the tool and the skill.
 * @param {import('@deepseek-ai/cordis').Context} ctx - plugin context.
 * @param {unknown} rawConfig - the Loader row's `config`.
 * @returns {void}
 */
export function apply(ctx, rawConfig) {
  /** @param {string} message - diagnostic text. */
  const warn = (message) => {
    ctx.logger?.warn?.(`[atomgit-cli] ${message}`)
  }
  const config = configWithDefaults(rawConfig, warn)

  // Resolve once for an early, actionable warning; every call re-resolves so a
  // CLI installed while DSH runs is picked up.
  try {
    resolveCommand(config.command, { env: buildChildEnv(), extraDirectories: config.extraPath })
  } catch (error) {
    warn(error instanceof Error ? error.message : String(error))
  }

  ctx.tools.register({
    name: 'atomgit',
    description: TOOL_DESCRIPTION,
    parameters: PARAMETERS,
    output: {
      schema: OUTPUT_SCHEMA,
      render: (_args, value) => {
        const result = /** @type {{command: string, exitCode: number, stdout: string, stderr: string, truncated: boolean}} */ (value)
        return renderResult(config, result.command, result)
      },
    },
    async execute(rawArgs, exec) {
      const input = parseInput(rawArgs, { maxTimeoutMs: /** @type {number} */ (config.maxTimeoutMs) })
      if (input === undefined) throw new Error('invalid arguments for atomgit')

      const verdict = classifyCommand(input.args)
      if (verdict.kind === 'denied') {
        throw new Error(`ag-cli ${verdict.command} is not available through this tool: ${verdict.reason}`)
      }
      if (verdict.kind === 'write') {
        if (config.allowMutations !== true) {
          throw new Error(`ag-cli ${verdict.command} changes AtomGit state, and this plugin is configured read-only (allowMutations: false)`)
        }
        if (input.mutation !== true) {
          throw new Error(`ag-cli ${verdict.command} changes AtomGit state (${verdict.reason}); call again with mutation: true when the user asked for that change, otherwise use a read-only command`)
        }
      }

      const env = buildChildEnv()
      const { path: executable } = resolveCommand(config.command, { env, extraDirectories: config.extraPath })
      const cwd = await resolveWorkingDirectory(ctx, exec, input.cwd)
      const timeoutMs = Math.min(input.timeoutMs ?? /** @type {number} */ (config.timeoutMs), /** @type {number} */ (config.maxTimeoutMs))
      const args = stripExecutableName(input.args)

      const result = await runCli({
        executable,
        args,
        cwd,
        ...(input.stdin === undefined ? {} : { stdin: input.stdin }),
        timeoutMs,
        maxOutputBytes: /** @type {number} */ (config.maxOutputBytes),
        env,
        ...(exec.signal === undefined ? {} : { signal: exec.signal }),
      })

      return {
        command: commandLine(args),
        exitCode: result.exitCode,
        stdout: result.stdout,
        stderr: result.stderr,
        truncated: result.truncated,
        timedOut: result.timedOut,
        durationMs: result.durationMs,
      }
    },
    presentCall(rawArgs) {
      const input = parseInput(rawArgs, { soft: true, maxTimeoutMs: /** @type {number} */ (config.maxTimeoutMs) })
      if (input === undefined) return undefined
      const line = commandLine(input.args)
      const title = line.length > 90 ? `${line.slice(0, 89)}…` : line
      return { card: 'terminal', title, ...(input.cwd === undefined ? {} : { cwd: input.cwd }) }
    },
    presentResult(_rawArgs, result) {
      const text = result.content
        .filter(block => block.type === 'text')
        .map(block => /** @type {{type: 'text', text: string}} */ (block).text)
        .join('\n\n')
      return { card: 'terminal', output: text, ...(result.isError ? { title: 'AtomGit CLI failed' } : {}) }
    },
  })

  const skills = typeof ctx.get === 'function' ? ctx.get('skills') : undefined
  if (skills === undefined) {
    warn('the skills service is not mounted, so the atomgit skill was not registered')
    return
  }
  try {
    const content = readFileSync(new URL('./assets/atomgit-cli.md', import.meta.url), 'utf8')
    skills.register({
      name: 'atomgit',
      description: SKILL_DESCRIPTION,
      source: 'bundled',
      content,
    })
  } catch (error) {
    warn(`the atomgit skill could not be loaded: ${error instanceof Error ? error.message : String(error)}`)
  }
}

/**
 * Resolve the directory the CLI runs in.
 * @param {import('@deepseek-ai/cordis').Context} ctx - plugin context.
 * @param {{agent?: unknown, signal: AbortSignal}} exec - execution context.
 * @param {string | undefined} requested - model-supplied directory, when any.
 * @returns {Promise<string>} an existing absolute directory.
 */
async function resolveWorkingDirectory(ctx, exec, requested) {
  const workingDirectory = typeof ctx.get === 'function' ? ctx.get('workingDirectory') : undefined
  /** @type {string | undefined} */
  let base
  if (workingDirectory !== undefined && exec.agent !== undefined) {
    try {
      base = await workingDirectory.ensure(exec.agent, exec.signal)
    } catch {
      base = undefined
    }
  }
  // No session context (a programmatic caller): use the Harness default
  // directory, never the directory the application happens to run in.
  if (base === undefined && typeof workingDirectory?.defaultDirectory === 'string') {
    base = workingDirectory.defaultDirectory
  }
  base ??= process.cwd()
  if (requested === undefined) return base
  const target = isAbsolute(requested) ? requested : resolve(base, requested)
  try {
    if (!statSync(target).isDirectory()) throw new Error('not a directory')
  } catch {
    throw new Error(`cwd is not an existing directory: ${target}`)
  }
  return target
}
