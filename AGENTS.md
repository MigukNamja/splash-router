# Splash router agent instructions

## Repository layout

Keep router code in `src/`, launch and control scripts in `bin/`, regression tests in `test/`, and operator or enforcement documentation in `docs/`. Shell scripts belong in `bin/`. Keep credentials, logs, model state, runtime files, and local backups out of the repository.

## Verification

Run `npm test` for the router regression suite. Run `npm run gate` before a push; it executes the same push-class steps as `.githooks/pre-push`. Run `bash .github/scripts/verify-local.sh --list --class push` to inspect that class. A missing required tool is a failure under strict verification, not a skip.

The pre-push hook judges the checked-out `HEAD` against `origin/main` or `origin/master`. Push only the branch being verified, and do not use `--no-verify` to bypass a refusal. Test disruptive recovery with stubs; do not induce a production restart loop.

## Documentation

`docs/architecture/gates.md` is the enforcement inventory. Keep `.github/scripts/doc-scope.json` synchronized with every tracked Markdown file. Put vocabulary in `GLOSSARY.md`; keep behavior in code and tests.
