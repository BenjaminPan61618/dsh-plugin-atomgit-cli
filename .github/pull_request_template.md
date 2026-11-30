## What and why

<!-- The problem, the change, and who it helps. One paragraph is enough. -->

## Checklist

- [ ] `node --test test/` passes
- [ ] `node scripts/check-bundle.mjs` passes
- [ ] `node scripts/audit-commands.mjs` reports no command-path gaps
- [ ] README and `locale/*.json` describe any new user-visible behavior
- [ ] No token, credential, or private URL is added
- [ ] New `ag-cli` commands are classified read-only or gated in `lib/classify.js`
- [ ] The safety model still holds: no remote mutation without `mutation: true`

## Verification

<!-- Commands run, AtomGit calls made, and anything left unverified (for example the
     rendered Plugins page without browser control). -->
