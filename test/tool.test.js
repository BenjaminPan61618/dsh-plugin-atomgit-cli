import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import {
  boundText, buildChildEnv, configWithDefaults, parseInput, renderResult,
} from '../index.js'

describe('configWithDefaults', () => {
  it('applies defaults and keeps overrides', () => {
    const config = configWithDefaults({ command: 'ag-cli', timeoutMs: 5000 })
    assert.equal(config.command, 'ag-cli')
    assert.equal(config.timeoutMs, 5000)
    assert.equal(config.allowMutations, true)
    assert.equal(config.maxOutputBytes, 262144)
  })

  it('reports unknown keys and keeps going', () => {
    const warnings = []
    const config = configWithDefaults({ mutation: true }, message => warnings.push(message))
    assert.equal(warnings.length, 1)
    assert.match(warnings[0], /unknown config key "mutation"/)
    assert.equal(config.allowMutations, true)
  })

  it('rejects values that would break the tool', () => {
    assert.throws(() => configWithDefaults({ command: '' }), /non-empty/)
    assert.throws(() => configWithDefaults({ timeoutMs: 0 }), /positive/)
    assert.throws(() => configWithDefaults({ allowMutations: 'no' }), /true or false/)
    assert.throws(() => configWithDefaults({ extraPath: 'bin' }), /array of directories/)
    assert.throws(() => configWithDefaults({ timeoutMs: 900_000 }), /maxTimeoutMs/)
    assert.throws(() => configWithDefaults({ maxRenderChars: 100 }), /at least 2000/)
  })
})

describe('parseInput', () => {
  it('accepts a normal call', () => {
    const input = parseInput({ args: ['pr', 'list'], cwd: '/tmp', stdin: 'body', mutation: true, timeout_ms: 5000 })
    assert.deepEqual(input, { args: ['pr', 'list'], cwd: '/tmp', stdin: 'body', mutation: true, timeoutMs: 5000 })
  })

  it('defaults mutation to false', () => {
    assert.equal(parseInput({ args: ['pr', 'list'] }).mutation, false)
  })

  it('rejects a single shell-style string', () => {
    assert.throws(() => parseInput({ args: ['pr view owner/repo 42'] }), /one element per argument/)
  })

  it('rejects malformed arguments', () => {
    assert.throws(() => parseInput({}), /non-empty array/)
    assert.throws(() => parseInput({ args: [] }), /non-empty array/)
    assert.throws(() => parseInput({ args: [1] }), /must be a string/)
    assert.throws(() => parseInput({ args: ['   '] }), /must name a command/)
    assert.throws(() => parseInput({ args: ['pr', '--body', 'a\u0000b'] }), /NUL/)
    assert.throws(() => parseInput({ args: ['pr'], cwd: '' }), /cwd/)
    assert.throws(() => parseInput({ args: ['pr'], mutation: 'yes' }), /mutation/)
    assert.throws(() => parseInput({ args: ['pr'], timeout_ms: 10 }), /at least 1000/)
  })

  it('enforces the timeout ceiling of the caller', () => {
    assert.throws(() => parseInput({ args: ['pr'], timeout_ms: 900_000 }, { maxTimeoutMs: 600_000 }), /cannot exceed/)
  })

  it('caps standard input', () => {
    assert.throws(() => parseInput({ args: ['issue', 'create'], stdin: 'x'.repeat(2 * 1024 * 1024 + 1) }), /exceeds/)
  })

  it('reports failure without throwing in soft mode', () => {
    assert.equal(parseInput({ args: [] }, { soft: true }), undefined)
    assert.equal(parseInput('nope', { soft: true }), undefined)
  })
})

describe('boundText', () => {
  it('keeps short text intact', () => {
    assert.equal(boundText('short', 100), 'short')
  })

  it('keeps both ends and reports the elision', () => {
    const text = 'a'.repeat(500) + 'b'.repeat(500)
    const bounded = boundText(text, 100)
    assert.match(bounded, /characters elided/)
    assert.ok(bounded.startsWith('a'.repeat(60)))
    assert.ok(bounded.endsWith('b'.repeat(35)))
    assert.ok(bounded.length < text.length)
  })
})

describe('renderResult', () => {
  const config = configWithDefaults({ maxRenderChars: 2000 })

  it('shows stdout, stderr, and a non-zero exit code', () => {
    const [block] = renderResult(config, 'pr list', { exitCode: 1, stdout: 'out', stderr: 'boom', truncated: false })
    assert.match(block.text, /out/)
    assert.match(block.text, /stderr:\nboom/)
    assert.match(block.text, /\[exit code: 1\]/)
  })

  it('stays quiet about success and empty output', () => {
    const [block] = renderResult(config, 'pr list', { exitCode: 0, stdout: '', stderr: '', truncated: false })
    assert.match(block.text, /produced no output/)
  })

  it('keeps the stderr tail when large stdout is elided', () => {
    const [block] = renderResult(config, 'pr diff', {
      exitCode: 1,
      stdout: 'x'.repeat(5000),
      stderr: 'API request failed. status 404',
      truncated: false,
    })
    assert.match(block.text, /characters elided/)
    assert.match(block.text, /status 404/)
    assert.match(block.text, /\[exit code: 1\]/)
  })

  it('reports capture truncation', () => {
    const [block] = renderResult(config, 'run view', { exitCode: 0, stdout: 'log', stderr: '', truncated: true })
    assert.match(block.text, /truncated at maxOutputBytes/)
  })
})

describe('buildChildEnv', () => {
  it('drops credential-shaped variables but keeps PATH and the SSH agent', () => {
    const env = buildChildEnv({
      PATH: '/usr/bin', HOME: '/home/x', GITHUB_TOKEN: 't', ATOM_SECRET_KEY: 's', SSH_AUTH_SOCK: '/tmp/sock',
    })
    assert.equal(env.PATH, '/usr/bin')
    assert.equal(env.HOME, '/home/x')
    assert.equal(env.SSH_AUTH_SOCK, '/tmp/sock')
    assert.equal(env.GITHUB_TOKEN, undefined)
    assert.equal(env.ATOM_SECRET_KEY, undefined)
    assert.equal(env.NO_COLOR, '1')
  })

  it('canonicalizes the Windows Path spelling', () => {
    const env = buildChildEnv({ Path: 'C:\\Users\\me\\bin', HOME: 'C:\\Users\\me' })
    assert.equal(env.PATH, 'C:\\Users\\me\\bin')
    assert.equal(Object.keys(env).some(key => key.toLowerCase() === 'path' && key !== 'PATH'), false)
    assert.equal(env.GIT_TERMINAL_PROMPT, '0')
  })
})
