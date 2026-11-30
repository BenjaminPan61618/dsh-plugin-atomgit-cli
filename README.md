# AtomGit CLI

[![CI](https://github.com/hust-open-atom-club/dsh-plugin-atomgit-cli/actions/workflows/ci.yml/badge.svg)](https://github.com/hust-open-atom-club/dsh-plugin-atomgit-cli/actions/workflows/ci.yml)

Development happens on [GitHub](https://github.com/hust-open-atom-club/dsh-plugin-atomgit-cli);
[AtomGit](https://atomgit.com/hust-open-atom-club/dsh-plugin-atomgit-cli) mirrors `main`.

Run [AtomGit](https://atomgit.com) from DeepSeek Harness. The bundle adds one model-facing
tool, `atomgit`, that calls the locally installed [`ag-cli`](https://atomgit.com/hust-open-atom-club/atomgit-cli)
command line, plus an `atomgit` skill with the command map, output conventions, and the rules
that gate writes (adapted from [AtomGit Skills](https://atomgit.com/hust-open-atom-club/atomgit-skills)).

## Install

The bundle is published to npm as [`@hust-open-atom-club/dsh-plugin-atomgit-cli`](https://www.npmjs.com/package/@hust-open-atom-club/dsh-plugin-atomgit-cli) — a scoped package, so a registry install also pulls the `ag-cli` dependency.

- **Plugins page**: *Add plugin* and give the package name.
- **Agent tool**: `plugin_manager` with `action: install_bundle` and the same name.
- **From a checkout**: install the directory instead. A `link:` install receives no `optionalDependencies`, so install `ag-cli` separately in that mode (`brew install atomgit-cli` or `npm install -g @hust-open-atom-club/atomgit-cli`).

Registry mirrors can lag behind npm for a newly published version, and an install then resolves an
older one. If that happens, point the install at the official registry — with `plugin_manager`,
pass `registry: https://registry.npmjs.org/` alongside the package name.

## Requirements

- `ag-cli`, either on `PATH`, at the path in `command`, or brought along by the plugin itself.
  The npm package declares `@hust-open-atom-club/atomgit-cli` as an optional dependency, so a registry
  install (Plugins page, `plugin_manager`, or `npm`/market install) also downloads the CLI and its
  platform binary (about 12 MB on macOS arm64). A **linked directory** install (`link:`) gets no
  dependencies from pnpm, so that install mode still needs `brew install atomgit-cli` or
  `npm install -g @hust-open-atom-club/atomgit-cli`.
  `ag-cli version` must report v0.7 or newer for `schema`, `doctor --json`, and the flag names the skill quotes
  (command classification and quoted flags are verified against 0.7.4 and 0.7.5).
- One-time sign-in, in a terminal: `ag-cli auth login`, or `echo "$TOKEN" | ag-cli auth login --with-token`.
  The plugin never signs in and never prints a token.

## What it adds

- **Tool `atomgit`** — argument array, `cwd`, `stdin`, `mutation`, `timeout_ms`. It runs the CLI without a
  shell, bounds time and output, and reports the exit code with the CLI's stderr.
- **Skill `atomgit`** — the command families, `--json` coverage, paging, repository inference, merge
  authorization rules, and the failures worth reporting instead of retrying.

Example calls:

```
atomgit  args=["version"]
atomgit  args=["auth", "status", "--json"]
atomgit  args=["pr", "list", "owner/repo", "--state", "open", "-L", "10", "--json"]
atomgit  args=["issue", "view", "owner/repo", "12", "--json"]
atomgit  args=["api", "/repos/owner/repo/issues", "--paginate"]
atomgit  args=["issue", "create", "owner/repo", "--title", "…", "--body-file", "-"],  stdin="…",  mutation=true
```

## Safety model

- Read-only commands run directly: `list`, `view`, `diff`, `files`, `checks`, `schema`, `doctor`, `search`, `download`, `clone`, and plain `GET`/`--dry-run` `api` calls.
- Any other command is refused unless the call sets `mutation: true`, which is recorded in the session log with the call.
- Refused outright, with the reason: `auth login|logout|switch|refresh|token` (needs the human's terminal or would print a credential), `update`/`check-update` (replaces the CLI; use its package manager), `browse` (opens a desktop window), and any argument that carries `--token`, `--password`, or `--password-stdin`.
- `allowMutations: false` turns the whole tool read-only, for a profile where writes should not be possible at all.

The CLI itself runs on the host, outside the session's file sandbox, and the access token lives in
`~/.config/ag-cli/token.json` — the same trust boundary as the `bash` tool. Use `allowMutations: false`
if the profile should not reach AtomGit writes at all.

`mutation: true` is an authorization claim recorded in the session, not a sandbox: once a session may
write, the CLI acts with the token's own scopes. Give the token only the scopes this work needs.

## Configuration

Set these on the `atomgit-cli` row of the bundle in the profile's `cordis.patch.yml`:

| Key | Default | Meaning |
|---|---|---|
| `command` | `ag-cli` | Executable name or absolute path. Bare names are searched on `PATH`, then in Homebrew and user bin directories, then inside the plugin's own `node_modules` (the optional dependency). |
| `timeoutMs` | `120000` | Default deadline per call; `timeout_ms` can raise it up to `maxTimeoutMs`. |
| `maxTimeoutMs` | `600000` | Upper bound for a single call. |
| `maxOutputBytes` | `262144` | Captured bytes per stream; beyond this the result is marked truncated. |
| `maxRenderChars` | `24000` | Characters shown to the model; the middle is elided, both ends kept. |
| `allowMutations` | `true` | `false` refuses every state-changing command. |
| `extraPath` | `[]` | Extra directories searched for `command`, ahead of `PATH`. |

```yaml
- id: atomgit-cli
  config:
    allowMutations: false
```

## How the CLI is found

1. An explicit path in `command` is used as-is.
2. A bare `command` name is searched on `PATH`, then in `extraPath`, then in the well-known install
   directories (Homebrew, `/usr/local/bin`, `~/.local/bin`, `~/.npm-global/bin`, and so on).
3. Only for the default name `ag-cli`, the native binary of the plugin's
   `@hust-open-atom-club/atomgit-cli` dependency is used when the first two steps find nothing.
   The delivered binary is resolved from the platform package (`…-darwin-arm64`, `…-linux-x64`, …).

A different configured command never silently falls back to the bundled CLI.

On Windows, a global npm install puts an `ag-cli.cmd` shim on `PATH`; the resolver follows that
shim to the package's real `atomgit-cli-win32-<arch>\bin\ag-cli.exe`, so arguments never pass
through `cmd.exe`. A registry install of this plugin provides the executable directly.

## Limits

- No terminal: interactive prompts and password entry cannot be answered. The tool reports the command a
  human should run instead.
- No sandbox: commands spawn directly, so `repo clone` and `release download` write wherever the CLI writes.
- Output is bounded twice (capture and render); a wider `maxOutputBytes` costs context, so narrow the command first.
- The skill is registered only when the profile mounts the skills service; the tool works regardless.

## Troubleshooting

- **`ag-cli` answers 401.** The stored token expired or was revoked. In a terminal run
  `ag-cli auth refresh` (OAuth login) or `ag-cli auth login --force`, then retry. `ag-cli auth status
  --verify` confirms the identity on the server without printing the token.
- **`ag-cli` is not found.** The tool error lists the directories it searched. Install the CLI with
  Homebrew or npm, or install this plugin from the registry so its dependency brings the CLI.
- **Output was truncated.** Narrow the command (`-L`, `--state`, `--json`, one commit) instead of
  raising `maxOutputBytes`.

## Development

```bash
npm test                          # classification, argument validation, process limits, live CLI calls
node scripts/check-bundle.mjs     # manifest, patch, locales, icon
node scripts/audit-commands.mjs   # classify every command of the installed ag-cli
```

`lib/classify.js` decides read versus write and holds the refusal list; `lib/run.js` locates and runs the
executable; `index.js` registers the tool and the skill.

## Contributing

`main` is protected: every change lands through a pull request with review and green CI. See
[CONTRIBUTING.md](CONTRIBUTING.md) for the branch, test, and safety-model workflow.

## License

Mulan Permissive Software License, version 2 — see [LICENSE](LICENSE).

[![](https://img.shields.io/badge/powered_by-dsh-4D6BFE?style=flat-square&logo=deepseek&logoColor=white)](https://github.com/deepseek-ai/deepseek-harness)
