#!/usr/bin/env bash
set -u

bite=1
reason=0
log=""
for arg in "$@"; do
  case "$arg" in
    --no-bite) bite=0 ;;
    --reason) reason=1 ;;
    *)
      if [ -z "$log" ]; then
        log="$arg"
      else
        printf 'suite-log-verdict: %s is not a flag this script reads — it takes [--no-bite] [--reason] <log>\n' "$arg" >&2
        exit 1
      fi
      ;;
  esac
done

tokens=()
note() {
  [ "$reason" = 1 ] && return 0
  printf '%s\n' "$1"
}
refuse() {
  local token="$1"
  shift
  printf '%s\n' "$*" >&2
  tokens+=("$token")
  [ "$reason" = 0 ] && exit 1
  return 0
}

if [ -z "$log" ] || [ ! -s "$log" ]; then
  refuse no-log "suite-log-verdict: nothing to read at ${log:-<no path given>} — the suite did not run?"
fi
if ! grep -qE '^# tests [0-9]+$' "$log"; then
  refuse no-tap "suite-log-verdict: $log has no TAP summary — the suite did not run, or its reporter is no longer TAP"
fi

tests_count="$(grep -oE '^# tests [0-9]+' "$log" | grep -oE '[0-9]+$' | tail -n 1)"
if [ "$tests_count" = "0" ]; then
  refuse no-tests "suite-log-verdict: the suite ran no tests — the TAP summary in $log counts 0"
fi

fail_report="$(grep -E '^not ok( |$)' "$log")"
fail_count="$(grep -oE '^# fail [0-9]+' "$log" | grep -oE '[0-9]+$' | tail -n 1)"
if [ -n "$fail_report" ] || { [ -n "$fail_count" ] && [ "$fail_count" -gt 0 ]; }; then
  printf 'suite-log-verdict: a test failed — the suite log says:\n' >&2
  if [ -n "$fail_report" ]; then printf '%s\n' "$fail_report" | sed 's/^/  /' >&2; fi
  if [ -n "$fail_count" ]; then printf '  # fail %s\n' "$fail_count" >&2; fi
  refuse failed-tests "suite-log-verdict: a test failed"
fi

skip_report="$(grep -E '# SKIP' "$log")"
if grep -qE '^# skipped [1-9]' "$log" && [ -z "$skip_report" ]; then
  refuse skip-unexplained "suite-log-verdict: the summary counts skips but no skip line was found in $log"
fi
if [ -n "$skip_report" ]; then
  printf 'suite-log-verdict: a test skipped — every skip is a refusal in this repository:\n' >&2
  printf '%s\n' "$skip_report" | sed 's/^/  /' >&2
  refuse skip-foreign "suite-log-verdict: a test skipped"
fi

if [ "$bite" = 1 ]; then
  if ! grep -qE '^ok [0-9]+ - \\?#119:' "$log"; then
    refuse bite-missing "suite-log-verdict: the #119 gitleaks bite test neither passed nor skipped — it did not run at all"
  fi
  note "suite-log-verdict: the #119 gitleaks bite test ran and nothing skipped ($(grep -oE '^# pass [0-9]+' "$log" | grep -oE '[0-9]+$') passing)"
else
  passed="$(grep -oE '^# pass [0-9]+' "$log" | grep -oE '[0-9]+$')"
  note "suite-log-verdict: nothing skipped and the TAP summary is present (${passed} passing); the #119 bite test is not part of this suite"
fi

if [ "$reason" = 1 ]; then
  if [ "${#tokens[@]}" -gt 0 ]; then
    printf '%s\n' "${tokens[*]}"
    exit 1
  fi
  exit 0
fi
