restart_full() {
  cmd_stop
  local p i
  for p in "$ROUTER_PORT" "$QWEN_PORT" "$M5_PORT"; do
    i=0
    while [ "$i" -lt 20 ] && [ -n "$(port_owner "$p")" ]; do sleep 0.5; i=$((i + 1)); done
    if [ -n "$(port_owner "$p")" ]; then
      echo "ERROR: port $p still held after stop; aborting restart" >&2
      return 1
    fi
  done
  cmd_start
}

valid_restart_component() {
  case "$1" in
    router | qwen4-35b | m5-nano-q4) return 0 ;;
    *) return 1 ;;
  esac
}

wait_for_new_pid() {
  local m="$1" old_pid="$2" new_pid i=0
  while [ "$i" -lt 20 ]; do
    new_pid="$(job_pid "$m")"
    if [ -n "$new_pid" ] && [ "$new_pid" != "$old_pid" ]; then return 0; fi
    sleep 0.5
    i=$((i + 1))
  done
  return 0
}

wait_for_component_ready() {
  local m="$1" i=0
  if [ "$m" = "router" ]; then
    echo "waiting for the router to answer again..."
  else
    echo "waiting for $m to become ready (the model reloads from scratch)..."
  fi
  i=0
  while [ "$i" -lt 600 ]; do
    if [ "$m" = "router" ]; then
      router_ready && { echo "router is ready"; return 0; }
    elif engine_ready "$m"; then
      echo "$m is ready"
      return 0
    fi
    sleep 0.5
    i=$((i + 1))
  done
  echo "ERROR: $m not ready after 300s; see $(logfile "$m")" >&2
  return 1
}

cmd_restart() {
  local m="${1:-}"
  if [ -z "$m" ]; then
    restart_full
    return
  fi
  if ! valid_restart_component "$m"; then
    echo "usage: splashd.sh restart [router|qwen4-35b|m5-nano-q4]" >&2
    return 1
  fi
  if ! job_loaded "$m"; then
    echo "ERROR: $m is not loaded. Start it first: $0 start" >&2
    return 1
  fi
  echo "force-restarting $m (launchd kickstart -k; in-flight requests to it will fail)"
  local old_pid
  old_pid="$(job_pid "$m")"
  "$LAUNCHCTL" kickstart -k "$(job_target "$m")" || { echo "ERROR: kickstart failed for $m" >&2; return 1; }
  wait_for_new_pid "$m" "$old_pid"
  wait_for_component_ready "$m"
}
