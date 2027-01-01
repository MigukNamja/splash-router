step_comments() {
  node comment-gate/src/nocomments.mjs check --base "$BASE"
}

step_secrets() {
  local g
  g="$(find_gitleaks)" || return 3
  "$g" git --redact --log-opts "$BASE..$HEAD_REF" .
}

step_assertions() {
  command -v node >/dev/null 2>&1 || return 3
  node .github/scripts/assertions-gate.mjs --base "$BASE"
}

step_padding() {
  command -v node >/dev/null 2>&1 || return 3
  node .github/scripts/paddinggate.mjs --base "$BASE" --head "$HEAD_REF"
}

step_twins() {
  command -v node >/dev/null 2>&1 || return 3
  local out="$LOG.twins" rc
  local suites="test/gates/twins.test.mjs"
  node_test_without_repo node --test $suites > "$out" 2>&1
  rc=$?
  grep -aE '^(not ok|# (tests|pass|fail)) ' "$out" | sed 's/^/   /'
  if [ "$rc" -ne 0 ]; then
    sed -n '/^not ok/,$p' "$out" | tail -n 40 | sed 's/^/   /'
  fi
  return "$rc"
}

step_docscope() {
  command -v node >/dev/null 2>&1 || return 3
  node .github/scripts/docscopegate.mjs 2>&1 | sed 's/^/   /'
  return "${PIPESTATUS[0]}"
}

step_zanityledger() {
  command -v node >/dev/null 2>&1 || return 3
  local out="$LOG.zanityledger" rc
  node .github/scripts/zanityledger.mjs > "$out" 2>&1
  rc=$?
  sed 's/^/   /' "$out"
  [ "$rc" -eq 0 ] || return "$rc"
  node .github/scripts/gateverdict.mjs --is-skip "$out"
  case $? in
    0) return 4 ;;
    1) return 0 ;;
    *) return 1 ;;
  esac
}

step_agentsbudget() {
  command -v node >/dev/null 2>&1 || return 3
  node .github/scripts/agentsbudgetgate.mjs 2>&1 | sed 's/^/   /'
  return "${PIPESTATUS[0]}"
}

step_ccn() {
  command -v python3 >/dev/null 2>&1 || return 3
  local out="$LOG.ccn" rc
  python3 scanners/src/ccnscan.py . --fail > "$out" 2>&1
  rc=$?
  if [ "$rc" -eq 0 ]; then
    tail -n 1 "$out" | sed 's/^/   /'
  else
    sed 's/^/   /' "$out"
  fi
  return "$rc"
}

step_filelength() {
  command -v python3 >/dev/null 2>&1 || return 3
  local out="$LOG.filelength" rc
  python3 scanners/src/ccnscan.py . --files --fail > "$out" 2>&1
  rc=$?
  if [ "$rc" -eq 0 ]; then
    tail -n 1 "$out" | sed 's/^/   /'
  else
    sed 's/^/   /' "$out"
  fi
  return "$rc"
}

step_soft() {
  command -v python3 >/dev/null 2>&1 || return 0
  python3 scanners/src/ccnscan.py . --soft > "$SOFT_OUT" 2>&1
  return 0
}

step_depgraph() {
  command -v node >/dev/null 2>&1 || return 3
  [ -x node_modules/.bin/depcruise ] || return 3
  node .github/scripts/depgraph/depgraph.mjs
}

step_complexity() {
  local out="$LOG.complexity" rc
  npm run --silent complexity > "$out" 2>&1
  rc=$?
  grep -E '^(not ok|# (pass|fail))' "$out" | sed 's/^/   /'
  if [ "$rc" -ne 0 ] && grep -q 'INFRA ERROR (not an iteration)' "$out"; then
    grep -m1 'INFRA ERROR' "$out" | sed 's/^/   /'
    return 3
  fi
  return "$rc"
}

step_suite() {
  command -v node >/dev/null 2>&1 || return 3
  if ! find_suite_bash >/dev/null; then
    printf '   install bash 4.2+: brew install bash (macOS ships 3.2 at /bin/bash; the tracer needs BASH_XTRACEFD)\n'
    return 3
  fi
  local rc
  local args=(run --base "$BASE" --log "$LOG")
  [ "$ALL" -eq 1 ] && args+=(--all)
  [ "$STRICT" -eq 1 ] && args+=(--strict)
  node .github/scripts/domains.mjs "${args[@]}"
  rc=$?
  printf '   suite log: %s\n' "$LOG"
  return "$rc"
}
