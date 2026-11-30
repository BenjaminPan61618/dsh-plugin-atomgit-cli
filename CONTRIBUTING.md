# Contributing

`main` is protected: every change lands through a pull request with review and green CI.
Direct pushes are rejected for everyone, administrators included. If you need an emergency
change, turn the rule off deliberately, push, and turn it back on.

## Repositories

- **GitHub** — `hust-open-atom-club/dsh-plugin-atomgit-cli`: review, pull requests, and CI live here.
- **AtomGit** — <https://atomgit.com/hust-open-atom-club/dsh-plugin-atomgit-cli>: mirrors `main`.
  After a merge, push the merge commit with `git push atomgit main` (add the remote with
  `git remote add atomgit https://atomgit.com/hust-open-atom-club/dsh-plugin-atomgit-cli.git`).
  Git authenticates through `ag-cli`: either run `ag-cli auth setup-git` once, or pass
  `-c credential.helper='!ag-cli auth git-credential'` on the push. Develop on GitHub only.

## Workflow

1. Branch from `main` as `feat/…`, `fix/…`, `docs/…`, or `chore/…`.
2. Make the change and its tests.
3. Run the checks locally:

   ```bash
   npm test                              # node --test test/*.test.js
   node scripts/check-bundle.mjs         # manifest, patch, locales, icon
   node scripts/audit-commands.mjs       # classify every command of the installed ag-cli
   ```

4. Open a pull request. CI runs the same checks on Node 20 and 22, installs `ag-cli`
   and runs the audit. Branch protection requires the `ci` check and resolved
   conversations. A single maintainer cannot approve their own pull request, so while the
   project has one maintainer the author posts a self-review (see pull request #1); raise
   the required approvals to 1 once a second maintainer can review.
5. Squash-merge when the checks are green.

## Testing the plugin in DSH

Install the checkout as a linked bundle (**Plugins → Add plugin**, or
`plugin_manager` with `install_bundle` and this directory), then exercise the tool in a
session: `atomgit` with `["version"]`, `["doctor", "--json"]`, and one read command against
a repository you can see. JavaScript changes need the bundle to be toggled off and on to
load a fresh module generation; changes to `assets/atomgit-cli.md` need the same reload.

A linked install receives no dependencies from pnpm. To exercise the bundled-CLI fallback,
install the packed tarball instead: `npm pack` and `pnpm add file:<tarball>` in a scratch
project — that mirrors a registry install.

## Evolving the safety model

`lib/classify.js` decides, for one argument list, whether a command runs directly, requires
`mutation: true`, or is refused:

- `COMMAND_TREE` / `NESTED` only parse command paths; add new subcommands there.
- `READ_VERBS` lists verbs that never change AtomGit. Adding one is a security decision:
  confirm it cannot write through any flag combination.
- `DENIED` is for commands that need the human's terminal, print credentials, or replace
  the CLI. Every entry needs an actionable `reason`.
- Anything unrecognized is gated as a state change. That default is deliberate — do not
  weaken it to make a new read command convenient.

Every classification change needs a case in `test/classify.test.js`, and
`node scripts/audit-commands.mjs --fail-on-gaps` must report no command-path gaps.

## Releasing

The package is not yet published. When it is: bump `version` in `package.json`, note the
change in the pull request, and tag the merge commit. The bundle depends on
`@hust-open-atom-club/atomgit-cli` through `optionalDependencies`; a range bump there is a
behavior change for every user and belongs in its own pull request.
