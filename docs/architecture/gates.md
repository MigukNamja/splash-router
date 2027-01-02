# Gates

The local hooks are the enforcement floor. `.githooks/pre-push` reads `.github/scripts/verifylocallib/steps.tsv` and refuses a push when a required step cannot run or a gate rejects the checked-out `HEAD`.

## Push class

The push class is `comments`, `secrets`, `assertions`, `padding`, `twins`, `docscope`, `zanityledger`, `agentsbudget`, `ccn`, `filelength`, `zanity`, `depgraph`, `complexity`, `suite`, and `soft`.

- `comments` and `secrets` judge the pushed range; secrets also use the scoped gitleaks configuration.
- `assertions` and `padding` judge added test and assertion lines.
- `twins` checks shipped copies and rendered artifacts that exist in this repository.
- `docscope` keeps the Markdown inventory closed and the ADR citation ceiling from growing.
- `zanityledger` refuses open human-confirmed findings and unverified removals. With no open entries or removals it performs no model probe; when real removal verification needs an unavailable optional model layer, it reports a policy skip rather than a pass.
- `agentsbudget` measures `AGENTS.md` against its shrink-only cap.
- `ccn` and `filelength` enforce the whole-tree function and file ceilings.
- `zanity` runs the pinned tool's production check with the semantic layer enabled and refuses every error and warning, deterministic or semantic: this repo baselines no finding, so its warning tolerance is zero. With the `zanity.toml` `[semantic]` embeddings server unreachable the step refuses rather than skips, so the layer an operator runs by hand (`zanity check --prod --semantic`) is the layer the gate judges. The new-finding check and the shrink-only ratchet keep `.zanity-baseline.json` empty.
- `depgraph` refuses new import cycles; `complexity` checks the shell module graph and its shrink-only baseline.
- `suite` runs the domain manifest's tests with deadlines, strict log verdicts, and repository-environment scrubbing; any test skip is a refusal.
- `soft` reports advisory shape findings without refusing a push.

`npm run gate` is the hand-run form of the same push class. `npm run verify` is the broader local mirror. The floor itself stays local; the hosted mirror below extends judgment to pushes that never touch a local hook.

## Hosted mirror

`.github/workflows/secrets.yml` mirrors the local `secrets` step on GitHub Actions: it installs the same checksum-pinned gitleaks release and runs `gitleaks git --redact` over the pushed range with this repository's `.gitleaks.toml`. It exists so pushes made without the local hooks are still judged for secrets. The local floor above is unchanged. The `gitleaks` check is required on `main` by a classic branch protection rule (`enforce_admins` enabled, no bypass, no review requirement); required checks gate pull-request merges, so direct pushes remain governed by the local floor.

`.github/workflows/gate.yml` mirrors the rest of the push class on GitHub Actions: it installs the same checksum-pinned zanity release, the same checksum-pinned gitleaks binary the suite's #119 bite test requires (a skip there is a refusal, so the binary is part of the mirror even though the range judgment stays in `secrets.yml`), and the pinned npm development dependencies, runs the deterministic production check, and then runs the push class through `verify-local.sh --strict` with two exclusions. `secrets` is excluded because the dedicated workflow above judges it. `zanity` is excluded because its semantic layer needs the local embeddings model server, which a hosted runner does not have; the deterministic half of the step runs there instead, and a workflow-level guard fails the job if the registry stops classing `secrets` or `zanity` as push steps. The model layers (`--semantic`, `--infer`) stay local-only: the local hooks are the sole judges of semantic zero tolerance, and the hosted mirror judges everything a hosted runner can judge for pushes and merges that never run them.

Git's own `--no-verify` option remains an inherited manual escape; it does not make a gate refusal a pass.
