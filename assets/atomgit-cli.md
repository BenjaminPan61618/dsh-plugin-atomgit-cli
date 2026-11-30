# AtomGit operations

AtomGit work runs through the `atomgit` tool, which executes the `ag-cli` CLI against AtomGit API v5 (Actions: v8). This skill is the command map, the output conventions, and the rules that keep changes safe. `ag-cli` is installed and authenticated by the human; the tool only calls it.

## Ground rules

- Pass one array element per argument. `["pr", "view", "owner/repo", "42", "--json"]` works; `"pr view owner/repo 42 --json"` is rejected.
- Commands are read-only unless the user asked for a change. A state-changing command needs `mutation: true`; without it the tool refuses and names the command.
- Never put a credential in `args` or `stdin`: both are recorded in the session log. Sign-in and account switching happen in the human's terminal.
- Pass `owner/repo` explicitly unless the session directory is the target repository. Repository-scoped commands infer it from the Git remote in `cwd`, and a wrong inference writes to the wrong repository.
- Bound every listing: `-L 10`, `--state open`, `--json`. Diff and log output is large; read the smallest view that answers the question.
- Confirm flags for the installed version with `["schema", "pr", "create"]` instead of remembering them; `["schema"]` lists every command.
- Some commands ask for confirmation and have no terminal here. If a command reports a pending confirmation, add `--yes` where its help offers it.

## Preflight

- `["version"]` — which CLI is installed.
- `["auth", "status", "--json"]` — acting account, without contacting the server.
- `["doctor", "--json"]` — configuration, credential, and repository-context checks; add `--live` for read-only server probes.
- Not signed in? Say so and let the human run `ag-cli auth login` in a terminal. This tool cannot sign in.

## Command map

**Repository** — `repo list|view|create|edit|delete|fork|sync|transfer|archive|unarchive|clone`, `repo read-file|read-dir`, `repo content list|view|create|update|delete`, `repo collaborator list|view|add|edit|remove`, `repo webhook list|view|create|edit|delete|test`, `repo push-rule view|edit`, `repo policy view|edit`, `repo settings view|edit`, `repo mirror list|view`, `repo cla list|set|disable`, `repo insights contributors|downloads|events|languages|stargazers|watchers`, `repo permissions|roles`.

**Branch, tag, commit** — `branch list|view|create|delete`, `branch protection list|view|set|delete`, `tag list|create|delete`, `tag protection list|view|set|delete`, `commit list|view|diff|patch|compare`, `commit comment list|view|create|edit|delete`.

**Pull request** — `pr list|view|diff|files|commits|checks|create|edit|close|reopen|ready|review|checkout|merge`, `pr comment list|view|create|edit|delete|reply|resolve|unresolve`, `pr issues`, `pr link-issues|unlink-issues`, `pr activity|history|reactions`.

**Issue** — `issue list|view|create|edit|close|reopen`, `issue comment view|create|edit|delete`, `issue label`, `issue branches`, `issue activity|history|prs|reactions`.

**Planning** — `milestone list|view|create|edit|close|reopen|delete`, `label list|create|edit|delete`.

**Actions** — `run list|view|step-log|cancel|stop|rerun|retry`, `run artifact view|delete`, `workflow list|run|validate`, `runner list|shared`.

**Release** — `release list|view|create|edit|upload|download`, `release delete-asset`.

**Discovery** — `search repositories|issues|prs|users|orgs|by-type`, `user view|followers|following|starred|watching|emails|events|namespaces`, `org list|view|members|member invite|member remove|repos|followers|roles|runner-group`.

**Other** — `discussion` (plus `org discussion`) `list|view|create|edit|delete` and `discussion comment …`, `notification list|mark-read`, `kanban list|view|items`, `license check`, `ssh-key list|add|delete`, `alias list|set|delete`.

**Anything not wrapped** — `["api", "/repos/owner/repo/issues", "--field", "state=open"]` calls a relative v5 endpoint with GET; `-X POST|PATCH|PUT|DELETE`, `--input -` (with `stdin`), `--paginate` for all pages as NDJSON, `--dry-run` for a redacted preview with no network.

## Reading results

- `--json` is available on most list and view commands and is the reliable way to parse fields (`repo list|view`, `issue list|view`, `pr list|view|files|commits`, `run list`, `release list|view`, `search *`, `org list`, `user view`, `discussion list|view`, `auth status`, `doctor`), and `schema` prints JSON without needing `--json`. `pr checks`, `pr issues`, `pr comment view`, and `run view` print text only; `api` returns the raw object.
- `pr diff`, `pr files`, `commit diff`, and `commit patch` are the large outputs. Prefer `pr files` for a file list and `commit diff` on one commit.
- A non-zero exit code comes back with the CLI's stderr. `API request failed.` plus a status is the CLI's diagnostic shape: 401/403 means sign-in or permission, 404 can also mean the resource is invisible to this account, 429 is throttling — report it instead of retrying in a loop.
- Exit code 0 for a write means the CLI received the response, not that the change is visible. Verify with a read (`view`, or `api` on the resource) before reporting success.

## Rules for changes

- Writes need `mutation: true`, and that flag is an authorization claim, not a formality: only set it for the change the user asked for.
- Deleting repositories, closing issues or PRs, force-pushing, or changing collaborators are destructive. Confirm the exact `owner/repo` and number, quote the title back, and prefer close over delete when either satisfies the request.
- A failed or ambiguous write may still have applied. Re-read the resource before retrying; never retry a write blindly.
- Merging has its own gate, below.

### Merge gate

Run a merge only when the current request explicitly authorizes merging that repository and PR. Reviewing, approving, implementing, or "finishing" is not authorization.

1. Read the PR: `pr view`, `pr diff`, `pr files`, `pr comment view`, `pr issues`; confirm state, base/head branch, and that it is still open and mergeable.
2. Require `["pr", "checks", "owner/repo", "42", "--watch"]` to succeed for the current head. Failed, canceled, pending, missing, or unreachable checks block the merge.
3. Confirm the head commit has not changed since review (`pr view --json`, or `api /repos/owner/repo/pulls/42`). If it changed, rerun the checks.
4. Merge once: `["pr", "merge", "owner/repo", "42"]`; add `--squash` or `--rebase` only when the user asked for that method. `--admin` and `--delete-branch` only when explicitly requested, after saying what they bypass or delete.
5. Verify independently with `pr view` or `api`, and report the resulting state, method, and whether the source branch remains.

## Workflows

**Implement an issue.** Read `issue view owner/repo N` and its comments; check `AGENTS.md`; make the change on a branch in the session directory; run the project's tests; push with the `bash` tool; open the PR with `["pr", "create", "owner/repo", "--title", …, "--body-file", "-", "--base", "main", "--head", branch]` and put the body in `stdin`; link the issue with `pr link-issues --issue N`.

**Review a PR.** `pr view`, `pr diff`, `pr files`, `pr checks`, then read the linked issues and thread comments. Report findings in the conversation by default; publish them only when the user asks for review comments, using `pr comment create`, or `pr comment reply` on a specific thread. Approve with `["pr", "review", "owner/repo", "42", "--approve"]` only when the user asked for approval. Request-changes reviews are not supported by the API.

**Plan or dedupe issues.** Search first: `["search", "issues", "keywords"]`, `["issue", "list", "owner/repo", "--state", "all", "--json"]`, and read candidate issues. Draft titles and bodies, list existing coverage for each, keep only genuinely new items, then create with `issue create --title … --body-file -` and `--assignee` when ownership was requested.

**Triage a failing run.** `["run", "list", "owner/repo", "--status", "failed", "-L", "10", "--json"]`, then `run view owner/repo <run-id>`, then `run step-log owner/repo <run-id> <job-id> <step-id>` for the failing step. Cite the run id and job in the answer; do not read an entire log when the step log answers it.

**Local repository work.** `repo clone owner/repo`, `pr checkout owner/repo 42` to review a branch locally, `repo read-file owner/repo path` for a remote file. Git pushes go through the `bash` tool, not this one.

## Playbooks this skill does not carry

Three upstream playbooks are narrow maintenance jobs; read them at
`https://atomgit.com/hust-open-atom-club/atomgit-skills` when the task names them:
`atomgit-cleanup-conflicted-prs` (warn about, then close, stale PRs with unresolved conflicts),
`atomgit-publish-cli-release` (build and publish an `ag-cli` release to AtomGit and npm), and
`atomgit-mirror-to-github` (mirror `main`, tags, LFS objects, and releases to GitHub).

## When something fails

- `command not found` — the plugin reports where it looked. The CLI installs with `brew install atomgit-cli` or `npm install -g @hust-open-atom-club/atomgit-cli`.
- Timeouts kill the process. Raise `timeout_ms` for long commands (`repo clone`, `--watch`) or narrow the command.
- Truncated output means `maxOutputBytes` was hit. Narrow the command instead of raising the limit.
- A password or account prompt cannot be answered here. Report the needed terminal command instead.
- A 401, or `No credentials are configured.`, means the stored token expired or was revoked. Ask the
  human to run `ag-cli auth refresh` (OAuth login) or `ag-cli auth login --force` in a terminal, then
  retry once. Do not loop on retries, and do not pass a token through this tool.
