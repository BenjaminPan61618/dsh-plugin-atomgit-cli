/**
 * Classify an `ag-cli` argument list before it runs.
 *
 * The tool refuses three things without a human decision: commands that need a
 * terminal (sign-in, credential rewriting), commands that replace the CLI
 * itself, and remote state changes. Remote changes are allowed only when the
 * caller declares them with `mutation: true`, so a careless read-only habit
 * cannot close an issue or merge a pull request by accident.
 */

/** Top-level commands, each with its public subcommands. Used only to parse a command path. */
const COMMAND_TREE = {
  alias: ['delete', 'list', 'set'],
  api: [],
  auth: ['list', 'login', 'logout', 'refresh', 'setup-git', 'status', 'switch', 'token'],
  branch: ['create', 'delete', 'list', 'protection', 'view'],
  browse: [],
  'check-update': [],
  commit: ['comment', 'compare', 'diff', 'list', 'patch', 'view'],
  completion: ['bash', 'fish', 'powershell', 'zsh'],
  discussion: ['comment', 'create', 'delete', 'edit', 'list', 'view'],
  doctor: [],
  help: [],
  issue: ['activity', 'branches', 'close', 'comment', 'create', 'edit', 'history', 'label', 'list', 'prs', 'reactions', 'reopen', 'view'],
  kanban: ['items', 'list', 'view'],
  label: ['create', 'delete', 'edit', 'list'],
  license: ['check'],
  milestone: ['close', 'create', 'delete', 'edit', 'list', 'reopen', 'view'],
  notification: ['list', 'mark-read'],
  org: ['create', 'discussion', 'edit', 'followers', 'list', 'member', 'members', 'repos', 'roles', 'runner-group', 'runner-job-history', 'view'],
  pr: [
    'activity', 'checkout', 'checks', 'close', 'comment', 'commits', 'create', 'diff', 'edit', 'files',
    'history', 'issues', 'link-issues', 'list', 'merge', 'ready', 'reactions', 'reopen', 'review',
    'unlink-issues', 'view',
  ],
  release: ['create', 'delete-asset', 'download', 'edit', 'list', 'upload', 'view'],
  repo: [
    'archive', 'cla', 'clone', 'collaborator', 'content', 'create', 'delete', 'edit', 'fork', 'insights',
    'list', 'mirror', 'module', 'permissions', 'policy', 'push-rule', 'read-dir', 'read-file', 'roles',
    'settings', 'sync', 'transfer', 'unarchive', 'view', 'webhook',
  ],
  run: ['artifact', 'cancel', 'list', 'rerun', 'retry', 'step-log', 'stop', 'view'],
  runner: ['list', 'shared'],
  schema: [],
  search: ['by-type', 'issues', 'orgs', 'prs', 'repositories', 'users'],
  'ssh-key': ['add', 'delete', 'list'],
  tag: ['create', 'delete', 'list', 'protection'],
  update: [],
  user: ['edit', 'emails', 'events', 'followers', 'following', 'namespaces', 'starred', 'view', 'watching'],
  version: [],
  workflow: ['list', 'run', 'validate'],
}

/** Nested command words accepted below a multi-word parent, such as `pr comment create`. */
const NESTED = {
  'branch protection': ['delete', 'list', 'set', 'view'],
  'commit comment': ['create', 'delete', 'edit', 'list', 'view'],
  'discussion comment': ['create', 'delete', 'edit', 'reply'],
  'issue comment': ['create', 'delete', 'edit', 'view'],
  'org discussion': ['comment', 'create', 'delete', 'edit', 'list', 'view'],
  'org discussion comment': ['create', 'delete', 'edit', 'reply'],
  'org member': ['invite', 'remove'],
  'org runner-group': ['list', 'namespaces', 'runner-sets', 'runners', 'view'],
  'pr comment': ['create', 'delete', 'edit', 'refresh-position', 'reply', 'resolve', 'unresolve', 'view'],
  'repo cla': ['disable', 'list', 'set'],
  'repo collaborator': ['add', 'edit', 'list', 'remove', 'view'],
  'repo content': ['create', 'delete', 'list', 'update', 'view'],
  'repo fork': ['list'],
  'repo insights': ['contributors', 'downloads', 'events', 'languages', 'stargazers', 'watchers'],
  'repo mirror': ['list', 'view'],
  'repo module': ['edit'],
  'repo policy': ['edit', 'view'],
  'repo push-rule': ['edit', 'view'],
  'repo settings': ['edit', 'view'],
  'repo webhook': ['create', 'delete', 'edit', 'list', 'test', 'view'],
  'run artifact': ['delete', 'view'],
  'tag protection': ['delete', 'list', 'set', 'view'],
}

/** Command paths that only group subcommands, so a following word must be a subcommand. */
const GROUPS = new Set([
  'alias', 'auth', 'branch', 'branch protection', 'commit', 'commit comment', 'discussion',
  'discussion comment', 'issue', 'issue comment', 'kanban', 'label', 'license', 'milestone',
  'notification', 'org', 'org discussion', 'org discussion comment', 'org member', 'org runner-group',
  'pr', 'pr comment', 'release', 'repo', 'repo cla', 'repo collaborator', 'repo content',
  'repo insights', 'repo mirror', 'repo module', 'repo policy', 'repo push-rule', 'repo settings',
  'repo webhook', 'run', 'run artifact', 'runner', 'search', 'ssh-key', 'tag', 'tag protection',
  'user', 'workflow',
])

/** Verbs that only read AtomGit or print local information. */
const READ_VERBS = new Set([
  'activity', 'branches', 'by-type', 'check', 'checks', 'commits', 'compare', 'contributors', 'diff',
  'doctor', 'downloads', 'emails', 'events', 'files', 'followers', 'following', 'history', 'issues',
  'items', 'languages', 'list', 'members', 'namespaces', 'orgs', 'patch', 'permissions', 'prs', 'reactions', 'read-dir',
  'read-file', 'repositories', 'repos', 'roles', 'runner-job-history', 'runner-sets', 'runners', 'schema', 'search',
  'shared', 'stargazers', 'starred', 'status', 'step-log', 'users', 'validate', 'version', 'view', 'watchers',
  'watching', 'help',
])

/** Verbs that write only to the local machine, never to AtomGit. */
const LOCAL_VERBS = new Set(['alias', 'checkout', 'clone', 'completion', 'download'])

/** Command paths refused outright, with the reason shown to the caller. */
const DENIED = new Map([
  ['auth token', 'it prints the stored access token, and tool results are kept in the session log; read the token only where a human controls the output'],
  ['auth login', 'it starts an interactive browser sign-in that a tool call cannot complete; run `ag-cli auth login` (or `ag-cli auth login --with-token`) in a terminal'],
  ['auth logout', 'it deletes stored credentials for every ag-cli user; run it in a terminal'],
  ['auth switch', 'it changes the active account for every ag-cli user; run it in a terminal'],
  ['auth refresh', 'it rewrites stored credentials; run it in a terminal'],
  ['update', 'it replaces the installed ag-cli binary; update it with the package manager that installed it (brew or npm)'],
  ['check-update', 'it is deprecated and replaces nothing this tool should do; update ag-cli with its package manager'],
  ['browse', 'it opens a window in the desktop browser; report the AtomGit URL instead'],
])

/** Flags that would put a credential into the session log. */
const CREDENTIAL_FLAGS = ['--token', '--password', '--password-stdin']

/**
 * Drop a leading `ag-cli` token so a caller may paste a familiar command line.
 * @param {readonly string[]} args - arguments after the executable.
 * @returns {string[]} the tokens the CLI receives.
 */
export function stripExecutableName(args) {
  const tokens = [...args]
  if (tokens[0] === 'ag-cli' || tokens[0] === 'ag') tokens.shift()
  return tokens
}

/**
 * Global flags accepted anywhere in the argument list. Removing them keeps the
 * command path visible when a caller sets, for example, `--raw-output` first;
 * otherwise a state change could hide behind a leading flag.
 *
 * The shorthands are listed explicitly: the fail-closed branch below treats any
 * surviving flag before the command as a state change, so a documented
 * shorthand such as `-v` must be recognized here or a version check would
 * require `mutation: true` (and be refused entirely when mutations are off).
 */
const GLOBAL_FLAGS = new Set(['--raw-output', '--token', '--base-url', '--help', '--version', '-h', '-v'])

/** Global flags that consume the following token as their value. */
const GLOBAL_VALUE_FLAGS = new Set(['--token', '--base-url'])

/**
 * Drop global flags and their values wherever they appear.
 *
 * `ag-cli` is built on cobra, whose persistent flags are accepted before,
 * between, and after the command words (`ag-cli pr --raw-output merge` runs
 * `pr merge`). Stripping them only at the front let a state change hide behind
 * an interleaved flag, so every recognized global flag is removed from the
 * argument list before the command path is read.
 * @param {readonly string[]} tokens - arguments after the executable.
 * @returns {string[]} the arguments with global flags removed.
 */
export function commandTokens(tokens) {
  const kept = []
  for (let index = 0; index < tokens.length; index++) {
    const token = tokens[index]
    const equals = token.indexOf('=')
    // A pflag boolean accepts `--flag=true`, so the name before `=` decides
    // whether this token is a global flag.
    const name = equals === -1 ? token : token.slice(0, equals)
    if (GLOBAL_VALUE_FLAGS.has(name)) {
      // `--token=x` carries its value inline; the spaced form consumes the next token.
      if (equals === -1) index += 1
      continue
    }
    if (GLOBAL_FLAGS.has(name)) continue
    kept.push(token)
  }
  return kept
}

/**
 * Read the leading command words, stopping at the first flag or positional value.
 * @param {readonly string[]} tokens - arguments after the executable.
 * @returns {string[]} the command path, possibly empty.
 */
export function readCommandPath(rawTokens) {
  const tokens = commandTokens(rawTokens)
  const path = []
  for (const token of tokens) {
    if (token.startsWith('-')) break
    if (path.length === 0) {
      if (!Object.hasOwn(COMMAND_TREE, token)) break
      path.push(token)
      continue
    }
    const parent = path.join(' ')
    const children = NESTED[parent] ?? COMMAND_TREE[parent] ?? []
    if (!children.includes(token)) break
    path.push(token)
  }
  return path
}

/**
 * The HTTP method of an `api` call; GET when the caller did not set one.
 * @param {readonly string[]} tokens - arguments after the executable.
 * @returns {string} the upper-cased method.
 */
export function apiMethod(tokens) {
  for (let index = 0; index < tokens.length; index++) {
    const token = tokens[index]
    if (token === '--method' || token === '-X') return String(tokens[index + 1] ?? 'GET').toUpperCase()
    if (token.startsWith('--method=')) return token.slice('--method='.length).toUpperCase()
    if (token.startsWith('-X') && token.length > 2) return token.slice(2).toUpperCase()
  }
  return 'GET'
}

/**
 * The command words a human would type, without flags, for display.
 * @param {readonly string[]} tokens - arguments after the executable.
 * @returns {string} the command path joined by spaces.
 */
export function displayCommand(tokens) {
  const path = readCommandPath(stripExecutableName(tokens))
  return path.length === 0 ? 'ag-cli' : path.join(' ')
}

/**
 * Classify one invocation.
 * @param {readonly string[]} rawArgs - arguments after the executable.
 * @returns {{kind: 'read'|'write'|'denied', command: string, reason: string}} the verdict;
 *   `command` is the command path without flags, and `reason` explains a denial or a write.
 */
export function classifyCommand(rawArgs) {
  const allTokens = stripExecutableName(rawArgs)
  const tokens = commandTokens(allTokens)
  const path = readCommandPath(tokens)
  const command = path.length === 0 ? 'ag-cli' : path.join(' ')

  for (const [deniedPath, reason] of DENIED) {
    if (command === deniedPath) return { kind: 'denied', command, reason }
  }

  for (const token of allTokens) {
    if (CREDENTIAL_FLAGS.some(flag => token === flag || token.startsWith(`${flag}=`))) {
      return {
        kind: 'denied',
        command,
        reason: 'it passes a credential as an argument, which would be recorded in the session log; authenticate once with `ag-cli auth login` in a terminal instead',
      }
    }
  }

  if (path[0] === 'api') {
    const method = apiMethod(allTokens)
    if (tokens.includes('--dry-run') || method === 'GET' || method === 'HEAD') {
      return { kind: 'read', command, reason: '' }
    }
    return { kind: 'write', command, reason: `it sends a ${method} request whose effect ag-cli cannot confirm` }
  }

  // A bare family or helper command prints help or local information, but a
  // name outside the tree cannot be assumed harmless.
  if (path.length === 0) {
    const first = tokens[0]
    // Every known global flag is stripped above, so a surviving flag before the
    // command is one this wrapper cannot reason about: fail closed.
    if (first !== undefined && first.startsWith('-')) {
      return {
        kind: 'write',
        command: first,
        reason: 'an unrecognized flag appears before the command, so it is treated as a state change',
      }
    }
    if (first !== undefined && !Object.hasOwn(COMMAND_TREE, first)) {
      return {
        kind: 'write',
        command: first,
        reason: 'the command is not one this wrapper recognizes, so it is treated as a state change',
      }
    }
    return { kind: 'read', command, reason: '' }
  }
  // A group needs a subcommand. An unrecognized word there may be a command
  // this wrapper does not know yet, so it is gated instead of assumed harmless.
  const next = tokens[path.length]
  // Global flags are already stripped, so any remaining token here (including
  // one that looks like a flag) is not a subcommand this wrapper knows.
  if (GROUPS.has(command) && next !== undefined) {
    return {
      kind: 'write',
      command: `${command} ${next}`,
      reason: `"${command} ${next}" is not a subcommand this wrapper recognizes, so it is treated as a state change`,
    }
  }

  if (path.length === 1) return { kind: 'read', command, reason: '' }

  const verb = path[path.length - 1]
  if (verb === 'branches' && path[0] === 'issue') {
    const mutating = tokens.some(token => token === '--add' || token === '--remove'
      || token.startsWith('--add=') || token.startsWith('--remove='))
    return mutating
      ? { kind: 'write', command, reason: 'it replaces the branches related to the issue' }
      : { kind: 'read', command, reason: '' }
  }
  if (READ_VERBS.has(verb)) return { kind: 'read', command, reason: '' }
  if (LOCAL_VERBS.has(verb) || path[0] === 'alias' || path[0] === 'completion') {
    return { kind: 'read', command, reason: '' }
  }

  if (!Object.hasOwn(COMMAND_TREE, path[0])) {
    return {
      kind: 'write',
      command,
      reason: 'the command is not one this wrapper recognizes as read-only, so it is treated as a state change',
    }
  }

  return { kind: 'write', command, reason: 'it changes AtomGit or remote repository state' }
}
