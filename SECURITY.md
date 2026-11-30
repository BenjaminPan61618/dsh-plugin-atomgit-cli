# Security policy

## Reporting a vulnerability

Report suspected vulnerabilities privately through
[GitHub security advisories](https://github.com/hust-open-atom-club/dsh-plugin-atomgit-cli/security/advisories/new).
Please do not open a public issue for a security problem.

## What is in scope

- The `atomgit` tool runs the installed `ag-cli` on the host, outside the session's file
  sandbox, and reads the token that `ag-cli` stores in `~/.config/ag-cli/token.json`. Anything
  that lets a session run an unintended command, reach that file, or leak the token into a
  session log is in scope.
- The command classifier (`lib/classify.js`) decides which commands run directly and which
  need `mutation: true`. A command that changes AtomGit state while being classified read-only
  is in scope.
- Credentials must never be accepted through `args` or `stdin`; a path that lets a credential
  reach the session log is in scope.

## What is not

- `mutation: true` is an authorization claim recorded in the session, not a sandbox. A report
  that a session can write after a user approved a write is a documentation issue, not a
  vulnerability.
- Vulnerabilities in `ag-cli` itself belong to
  [atomgit-cli](https://atomgit.com/hust-open-atom-club/atomgit-cli/security) — although a
  classifier gap that exposes one is in scope here.
- Vulnerabilities in DeepSeek Harness itself belong to its own repository.

## Supported versions

The latest `0.1.x` release receives fixes. Older versions are not maintained separately.
