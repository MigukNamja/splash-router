# Comment gate

`comment-gate/src/nocomments.mjs` is the repository's no-comments policy gate.
The pre-commit hook checks staged additions; the push gate checks the committed
range through `.github/scripts/verify-local.sh`.

## Interface

- `check --staged` reads added lines from the index.
- `check --base REF` reads added lines from the committed range.
- `check --all` checks tracked in-scope files.
- `fix --dry-run` previews a reviewed rewrite; `fix` strips banned comments while preserving shebangs and parser directives.
- `scope` lists the files and languages in scope.

JavaScript, shell, Python, awk, YAML, and Dockerfile inputs are supported. A
missing input, lexer failure, or unreadable file is an error, never a clean
result. The allowlist is empty in this standalone repository; any future
exception must be content-pinned and narrowly scoped.

The enforcement inventory is `docs/architecture/gates.md`. The gate has no
runtime dependencies beyond Node.js and the system tools used by its lexers.
