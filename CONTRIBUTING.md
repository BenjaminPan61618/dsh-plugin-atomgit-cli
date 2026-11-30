# Contributing

`main` is protected: every change lands through a pull request with review and green CI.
Direct pushes are rejected for everyone, administrators included. If you need an emergency
change, turn the rule off deliberately, push, and turn it back on.

## Repositories

- **GitHub** — `hust-open-atom-club/dsh-plugin-atomgit-cli`: review, pull requests, and CI live here.
- **AtomGit** — <https://atomgit.com/hust-open-atom-club/dsh-plugin-atomgit-cli>: mirrors `main`.
  After a merge, push the merge commit and tags:

  ```bash
  git remote add atomgit git@atomgit.com:hust-open-atom-club/dsh-plugin-atomgit-cli.git
  git push atomgit main --tags
  ```

  SSH is the reliable transport here; if you prefer HTTPS, configure the credential helper once with
  `ag-cli auth setup-git` and expect to re-authenticate when the token expires. Develop on GitHub only.

## Workflow

1. Branch from `main` as `feat/…`, `fix/…`, `docs/…`, or `chore/…`.
2. Make the change and its tests.
3. Run the checks locally:

   ```bash
   npm test                              # node --test test/*.test.js
   node scripts/check-bundle.mjs         # manifest, patch, locales, icon
   node scripts/audit-commands.mjs       # classify every command of the installed ag-cli
   ```

4. Open a pull request. CI runs the same checks on Node 20, 22, and 24 on Linux, and on
   Windows with Node 22 against the win32 build of `ag-cli`, then runs the audit. Branch protection requires the `ci` check and resolved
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

CI pins `ag-cli` 0.7.5, so a new upstream release is invisible there. The weekly **ag-cli drift**
workflow installs `@latest` and runs the same audit; when it fails it opens — or comments on — an
issue titled "ag-cli drifted from the classifier". Update `lib/classify.js`, or the dependency
range, in a pull request and close the issue. A registry failure that prevents installing the CLI
fails the run without opening that issue, because it is not a drift verdict.

## Security

Report a vulnerability privately through the link in [SECURITY.md](SECURITY.md); it also states
what counts as in scope for this plugin.

## Releasing

The package is published to the public npm registry under the club's scope, as
`@hust-open-atom-club/dsh-plugin-atomgit-cli`.

1. Bump `version` in `package.json` in its own pull request and merge it after CI.
2. Tag the merge commit and push the tag. `.github/workflows/publish.yml` verifies the tag against
   the manifest, runs the checks, publishes with provenance, then creates the GitHub Release from
   the generated notes:

   ```bash
   git tag -a v<version> -m "dsh-plugin-atomgit-cli <version>" && git push origin v<version>
   ```
3. Sync the mirror and verify the registry copy:

   ```bash
   git push atomgit main --tags
   npm view @hust-open-atom-club/dsh-plugin-atomgit-cli@<version>
   ```

`v*` tags are protected by a repository ruleset: deleting or moving one is blocked. If a tag has to
be corrected, change the ruleset deliberately, re-tag, and restore it — do not bypass this silently.
AtomGit mirrors the tags and has its own `v*` rule that limits tag creation to maintainers; AtomGit
has no rule against deleting a tag, so GitHub remains the source of truth for them.

A published version cannot be overwritten; fix a mistake with a new patch version. The
`@hust-open-atom-club/atomgit-cli` dependency range is a behavior change for every user and
belongs in its own pull request.

### Trusted publishing setup (one-time)

The workflow publishes through npm's OIDC trusted publishing, so no token or one-time password is
involved. Configure it once on npm: the package's **Settings → Trusted publishing → GitHub
Actions**, repository `hust-open-atom-club/dsh-plugin-atomgit-cli`, workflow `publish.yml`, no
environment, with `npm publish` and `npm stage publish` allowed. The job also installs npm 11,
because the runner's Node runtime ships npm 10, which cannot exchange the OIDC token.

### Manual fallback

If the workflow is unavailable, publish from a terminal that has an authenticated `npm` session
(`npm publish`, which asks for the one-time password), or stage it with `npm stage publish` and
approve the staged version. `scripts/check-bundle.mjs` and `npm test` must pass first, and the
GitHub Release still has to be created for the tag.
