smoke_required_files() {
  local fail=0
  command -v node >/dev/null 2>&1 || { echo "FAIL: node not found"; fail=1; }
  command -v splash >/dev/null 2>&1 || { echo "FAIL: splash not found"; fail=1; }
  [ -n "$KEY" ] || { echo "FAIL: SPLASH_API_KEY not set and $KEY_FILE unreadable"; fail=1; }
  [ -f "$ROUTER_SCRIPT" ] || { echo "FAIL: router script missing: $ROUTER_SCRIPT"; fail=1; }
  return "$fail"
}

smoke_engine_scripts() {
  local fail=0 m s mdir
  for m in $MODELS; do
    s="$(model_script "$m")"
    [ -f "$s" ] || { echo "FAIL: engine script missing: $s"; fail=1; }
  done
  mdir=$(grep -E '^[[:space:]]*--model-dir ' "$SPLASHD_HOME/bin/M5n.sh" 2>/dev/null | head -1 | awk '{print $2}' | tr -d '"')
  if [ -z "$mdir" ]; then
    echo "FAIL: could not parse --model-dir from M5n.sh"; fail=1
  elif [ ! -d "$mdir" ]; then
    echo "FAIL: M5n model dir missing: $mdir"; fail=1
  fi
  return "$fail"
}

smoke_qwen_model() {
  local qm line
  qm=$(grep -E '^[[:space:]]*--model ' "$SPLASHD_HOME/bin/35B.sh" 2>/dev/null | head -1 | awk '{print $2}' | tr -d '"')
  if [ -z "$qm" ]; then
    echo "FAIL: could not parse --model from 35B.sh"
    return 1
  fi
  command -v splash >/dev/null 2>&1 || return 0
  line=$(splash list 2>/dev/null | grep -F "$qm" | head -1)
  if [ -z "$line" ]; then
    echo "FAIL: 35B model not installed: $qm"
    return 1
  elif echo "$line" | grep -q "files missing"; then
    echo "FAIL: 35B model files missing: $qm"
    return 1
  fi
  return 0
}

proxy_handler() {
  "$TS_CLI" serve status --json 2>/dev/null | node -e '
    let d = "";
    process.stdin.on("data", c => d += c).on("end", () => {
      try {
        const j = JSON.parse(d);
        const h = j.Web && j.Web[process.argv[1]];
        console.log(h && h.Handlers && h.Handlers["/"] ? h.Handlers["/"].Proxy : "");
      } catch (e) { console.log(""); }
    });' "$SERVE_HOST:443" 2>/dev/null
}

smoke_proxy() {
  if [ ! -x "$TS_CLI" ]; then
    echo "FAIL: Tailscale CLI not found: $TS_CLI"
    return 1
  fi
  "$TS_CLI" status >/dev/null 2>&1 || { echo "FAIL: Tailscale daemon not reachable"; return 1; }
  local proxy
  proxy="$(proxy_handler)"
  if [ "$proxy" != "http://127.0.0.1:$ROUTER_PORT" ]; then
    echo "FAIL: $SERVE_HOST:443 handler is '${proxy:-<unset>}', expected http://127.0.0.1:$ROUTER_PORT"
    return 1
  fi
  return 0
}

check_port_owner() {
  local c="$1" p="$2" owner jpid
  owner=$(port_owner "$p")
  [ -z "$owner" ] && return 0
  if job_loaded "$c"; then
    jpid="$(job_pid "$c")"
    if ! is_descendant_of "$owner" "$jpid"; then
      echo "FAIL: port $p held by pid $owner, unrelated to loaded job $c (pid ${jpid:-?})"
      return 1
    fi
  else
    echo "FAIL: port $p held by foreign process (pid $owner); job $c is not loaded"
    return 1
  fi
  return 0
}

smoke_port_owners() {
  local fail=0 c p
  for c in router $MODELS; do
    p="$(component_port "$c")"
    check_port_owner "$c" "$p" || fail=1
  done
  return "$fail"
}

smoke() {
  local fail=0
  smoke_required_files || fail=1
  smoke_engine_scripts || fail=1
  smoke_qwen_model || fail=1
  smoke_proxy || fail=1
  smoke_port_owners || fail=1
  if [ "$fail" -eq 0 ]; then
    echo "smoke: all checks passed"
    return 0
  fi
  return 1
}
