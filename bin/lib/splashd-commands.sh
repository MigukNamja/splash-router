start_preflight() {
  smoke || { echo "start aborted: smoke checks failed" >&2; return 1; }
  render_launchd_plists || { echo "ERROR: could not render launchd plists" >&2; return 1; }
  local c plist
  for c in router $MODELS; do
    if job_loaded "$c"; then
      echo "ERROR: $(job_label "$c") is already loaded. Use 'restart', or 'stop' first." >&2
      return 1
    fi
  done
  plist="$(job_plist router)"
  [ -f "$plist" ] || { echo "ERROR: missing plist $plist (run the launchd migration first)" >&2; return 1; }
  return 0
}

start_router() {
  "$LAUNCHCTL" enable "$(job_target router)" 2>/dev/null
  "$LAUNCHCTL" bootstrap "$(domain)" "$(job_plist router)" || { echo "ERROR: bootstrap failed for router" >&2; return 1; }
  local i=0
  while [ "$i" -lt 20 ]; do
    router_ready && break
    sleep 0.5
    i=$((i + 1))
  done
  if ! router_ready; then
    echo "ERROR: router did not become ready; see $(logfile router)" >&2
    return 1
  fi
  echo "router ready on 127.0.0.1:$ROUTER_PORT"
  return 0
}

start_engines() {
  local c plist
  for c in $MODELS; do
    plist="$(job_plist "$c")"
    "$LAUNCHCTL" enable "$(job_target "$c")" 2>/dev/null
    "$LAUNCHCTL" bootstrap "$(domain)" "$plist" || echo "WARN: bootstrap failed for $c" >&2
  done
}

cmd_start() {
  start_preflight || return 1
  start_router || return 1
  start_engines
  echo "engines launching (models load in the background; this takes a minute or two)"
  echo "check progress: $0 status"
}

cmd_stop() {
  local c
  for c in router $MODELS; do
    if job_loaded "$c"; then
      "$LAUNCHCTL" bootout "$(job_target "$c")" 2>/dev/null
      echo "$c: stopped"
    else
      echo "$c: not running"
    fi
    "$LAUNCHCTL" disable "$(job_target "$c")" 2>/dev/null
  done
}

cmd_status() {
  printf '%-11s %-7s %-6s %-16s %s\n' component pid port state info
  local rc=0
  local c pid port state info

  port="$ROUTER_PORT"
  if job_loaded router; then
    pid="$(job_pid router)"; pid="${pid:--}"
    if job_is_running router; then
      state="running"
      info=$(curl -s -m 3 -H "Authorization: Bearer $KEY" "http://127.0.0.1:$port/admin/state" 2>/dev/null)
      if [ -z "$info" ]; then info="(no response)"; rc=1; fi
    else
      state="loaded-stopped"; info="launchd job loaded but not running"; rc=1
    fi
  else
    pid="-"; state="down"; info="launchd job not loaded"; rc=1
  fi
  printf '%-11s %-7s %-6s %-16s %s\n' router "$pid" "$port" "$state" "$info"

  for c in $MODELS; do
    port="$(component_port "$c")"
    if job_loaded "$c"; then
      pid="$(job_pid "$c")"; pid="${pid:--}"
      if job_is_running "$c"; then
        if engine_ready "$c"; then
          state="ready"; info=""
        else
          state="loading"; info="process up, model not serving yet"; rc=1
        fi
      else
        state="loaded-stopped"; info="launchd job loaded but not running"; rc=1
      fi
    else
      pid="-"; state="down"; info="launchd job not loaded"; rc=1
    fi
    printf '%-11s %-7s %-6s %-16s %s\n' "$c" "$pid" "$port" "$state" "$info"
  done
  return $rc
}

usage() {
  printf '%s\n' "Usage: splashd.sh start|stop|restart [router|qwen4-35b|m5-nano-q4]|status|smoke|help"
}
