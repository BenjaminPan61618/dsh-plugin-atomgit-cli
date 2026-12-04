import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { classifyCommand, readCommandPath, stripExecutableName } from '../lib/classify.js'

/** Classify one argument list. */
const kind = args => classifyCommand(args).kind

describe('classifyCommand', () => {
  it('runs read-only commands directly', () => {
    const reads = [
      ['pr', 'list', 'owner/repo', '--json'],
      ['pr', 'view', 'owner/repo', '42', '--json'],
      ['pr', 'diff', 'owner/repo', '42'],
      ['issue', 'list', '--assignee', '@me'],
      ['repo', 'view', 'owner/repo'],
      ['repo', 'content', 'list', 'owner/repo', 'src'],
      ['search', 'repositories', 'harness', '-L', '5'],
      ['schema', 'pr', 'create'],
      ['doctor', '--json'],
      ['version'],
      ['auth', 'status', '--json'],
      ['auth', 'list'],
      ['run', 'list', 'owner/repo', '--status', 'failed'],
      ['release', 'view', 'owner/repo', 'v1.0.0', '--json'],
      ['issue', 'branches', 'owner/repo', '42'],
    ]
    for (const args of reads) assert.equal(kind(args), 'read', args.join(' '))
  })

  it('treats a bare family command as help', () => {
    assert.equal(kind(['pr']), 'read')
    assert.equal(kind([]), 'read')
  })

  it('requires a declared mutation for state changes', () => {
    const writes = [
      ['pr', 'create', 'owner/repo', '--title', 'x'],
      ['pr', 'merge', 'owner/repo', '42'],
      ['pr', 'comment', 'create', 'owner/repo', '42', '-b', 'hi'],
      ['issue', 'close', 'owner/repo', '42'],
      ['repo', 'delete', 'owner/repo'],
      ['release', 'upload', 'owner/repo', 'v1', 'file.tgz'],
      ['ssh-key', 'add', '--title', 'laptop'],
      ['notification', 'mark-read', 'owner/repo'],
      ['issue', 'branches', 'owner/repo', '42', '--add', 'feature/x'],
    ]
    for (const args of writes) {
      const verdict = classifyCommand(args)
      assert.equal(verdict.kind, 'write', args.join(' '))
      assert.notEqual(verdict.reason, '')
    }
  })

  it('parses nested read commands that share a word with a write command', () => {
    assert.equal(classifyCommand(['repo', 'fork', 'list']).kind, 'read')
    assert.equal(classifyCommand(['repo', 'fork', 'owner/repo']).kind, 'write')
    assert.equal(classifyCommand(['completion', 'zsh']).kind, 'read')
    assert.deepEqual(readCommandPath(['repo', 'fork', 'list']), ['repo', 'fork', 'list'])
  })

  it('keeps local-only commands available', () => {
    assert.equal(kind(['alias', 'set', 'co', 'pr', 'checkout']), 'read')
    assert.equal(kind(['pr', 'checkout', 'owner/repo', '42']), 'read')
    assert.equal(kind(['repo', 'clone', 'owner/repo']), 'read')
    assert.equal(kind(['release', 'download', 'owner/repo', 'v1', 'a.tgz', '-o', 'a.tgz']), 'read')
  })

  it('classifies api calls by HTTP method', () => {
    assert.equal(kind(['api', '/user']), 'read')
    assert.equal(kind(['api', '/repos/owner/repo/issues', '--field', 'state=open']), 'read')
    assert.equal(kind(['api', '/repos/o/r', '--method', 'POST', '--field', 'title=x']), 'write')
    assert.equal(kind(['api', '/repos/o/r', '--method=PATCH', '--input', '-']), 'write')
    assert.equal(kind(['api', '/repos/o/r', '-X', 'DELETE']), 'write')
    assert.equal(kind(['api', '/repos/o/r', '-XDELETE']), 'write')
    assert.equal(kind(['api', '/repos/o/r', '--method', 'POST', '--dry-run']), 'read')
  })

  it('refuses commands that need a terminal or the CLI package manager', () => {
    for (const args of [
      ['auth', 'token'],
      ['auth', 'login'],
      ['auth', 'logout'],
      ['auth', 'switch', 'alice'],
      ['auth', 'refresh'],
      ['update'],
      ['check-update'],
      ['browse', 'owner/repo'],
    ]) {
      const verdict = classifyCommand(args)
      assert.equal(verdict.kind, 'denied', args.join(' '))
      assert.notEqual(verdict.reason, '')
    }
  })

  it('refuses a credential in the argument list', () => {
    for (const args of [
      ['repo', 'list', '--token', 'abc'],
      ['repo', 'list', '--token=abc'],
      ['repo', 'archive', '--password-stdin'],
    ]) {
      const verdict = classifyCommand(args)
      assert.equal(verdict.kind, 'denied', args.join(' '))
      assert.match(verdict.reason, /session log/)
    }
  })

  it('sees the command behind leading global flags', () => {
    assert.deepEqual(readCommandPath(['--raw-output', 'pr', 'merge', 'owner/repo', '1']), ['pr', 'merge'])
    assert.equal(classifyCommand(['--raw-output', 'pr', 'merge', 'owner/repo', '1']).kind, 'write')
    assert.equal(classifyCommand(['--raw-output', 'pr', 'list']).kind, 'read')
    assert.equal(classifyCommand(['--base-url', 'https://api.example', 'repo', 'list']).kind, 'read')
    assert.equal(classifyCommand(['--raw-output', 'auth', 'token']).kind, 'denied')
    assert.equal(classifyCommand(['--raw-output', 'frobnicate']).kind, 'write')
    assert.equal(classifyCommand(['--token', 'abc', 'pr', 'list']).kind, 'denied')
  })

  it('sees the command behind interleaved global flags', () => {
    // ag-cli is cobra-based: persistent flags are accepted between command words,
    // so `ag-cli pr --raw-output merge` runs `pr merge`.
    assert.deepEqual(readCommandPath(['pr', '--raw-output', 'merge', 'owner/repo', '1']), ['pr', 'merge'])
    assert.equal(classifyCommand(['pr', '--raw-output', 'merge', 'owner/repo', '1']).kind, 'write')
    assert.equal(classifyCommand(['repo', '--raw-output', 'delete', 'owner/repo']).kind, 'write')
    assert.equal(classifyCommand(['repo', '--raw-output', 'webhook', 'create', 'owner/repo']).kind, 'write')
    assert.equal(classifyCommand(['auth', '--raw-output', 'token']).kind, 'denied')
    assert.equal(classifyCommand(['pr', '--raw-output', 'list']).kind, 'read')
    assert.equal(classifyCommand(['repo', 'webhook', '--raw-output', 'list']).kind, 'read')
  })

  it('does not let an inline boolean global flag hide the command', () => {
    // pflag accepts `--flag=true`, so the name before `=` has to decide.
    assert.equal(classifyCommand(['--raw-output=true', 'pr', 'merge', 'owner/repo', '1']).kind, 'write')
    assert.equal(classifyCommand(['--raw-output=1', 'repo', 'delete', 'owner/repo']).kind, 'write')
    assert.equal(classifyCommand(['auth', '--raw-output=true', 'token']).kind, 'denied')
    assert.equal(classifyCommand(['--base-url=https://api.example', 'repo', 'list']).kind, 'read')
  })

  it('fails closed on an unknown flag before the command', () => {
    assert.equal(classifyCommand(['--verbose', 'pr', 'merge', 'owner/repo', '1']).kind, 'write')
  })

  it('treats the version shorthand as a read', () => {
    assert.equal(classifyCommand(['-v']).kind, 'read')
    assert.equal(classifyCommand(['--version']).kind, 'read')
    assert.equal(classifyCommand(['-h']).kind, 'read')
    assert.deepEqual(readCommandPath(['-v']), [])
  })

  it('treats an unknown command as a state change', () => {
    assert.equal(kind(['frobnicate', 'now']), 'write')
    assert.equal(kind(['pr', 'unknown-verb']), 'write')
  })

  it('parses the command path past flags and positionals', () => {
    assert.deepEqual(readCommandPath(['pr', 'list', '--limit', '5']), ['pr', 'list'])
    assert.deepEqual(readCommandPath(['pr', 'comment', 'create', 'owner/repo', '42']), ['pr', 'comment', 'create'])
    assert.deepEqual(readCommandPath(['-h']), [])
    assert.deepEqual(readCommandPath(['--raw-output', 'pr', 'list']), ['pr', 'list'])
    assert.deepEqual(readCommandPath(['repo', 'content', 'view', 'owner/repo', 'README.md']), ['repo', 'content', 'view'])
  })

  it('accepts a pasted command that starts with the executable name', () => {
    assert.deepEqual(stripExecutableName(['ag-cli', 'pr', 'list']), ['pr', 'list'])
    assert.equal(classifyCommand(['ag-cli', 'pr', 'merge', 'owner/repo', '1']).kind, 'write')
    assert.equal(classifyCommand(['ag-cli', 'pr', 'list']).command, 'pr list')
  })
})
