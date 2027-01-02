#!/bin/bash
set -u

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SCRIPT_PATH="$SCRIPT_DIR/$(basename "${BASH_SOURCE[0]}")"
if [ "${1:-}" = "run" ]; then
  TARGET_REPO="${ZANITYD_REPO:-$PWD}"
else
  TARGET_REPO="$PWD"
fi
if ! ZANITYD_REPO="$(cd "$TARGET_REPO" 2>/dev/null && pwd -P)"; then
  echo "zanityd: repository directory is unavailable: $TARGET_REPO" >&2
  exit 1
fi
export ZANITYD_REPO
repo_sum="$(printf '%s' "$ZANITYD_REPO" | cksum)"
repo_key="${repo_sum%% *}"
ZANITYD_STATE_DIR="${ZANITYD_STATE_DIR:-$HOME/.local/share/zanityd/$repo_key}"
ZANITYD_STORE="${ZANITYD_STORE:-${ZANITY_STORE:-$HOME/.cache/zanity/zanity.db}}"
case "$ZANITYD_STORE" in
  /*) ;;
  *) ZANITYD_STORE="$ZANITYD_STATE_DIR/$ZANITYD_STORE" ;;
esac
ZANITYD_LAUNCHAGENT_DIR="${ZANITYD_LAUNCHAGENT_DIR:-$HOME/Library/LaunchAgents}"
ZANITYD_LAUNCHCTL="${ZANITYD_LAUNCHCTL:-launchctl}"
ZANITYD_ZANITY="${ZANITYD_ZANITY:-zanity}"
export ZANITYD_STATE_DIR ZANITYD_STORE ZANITYD_LAUNCHAGENT_DIR ZANITYD_LAUNCHCTL ZANITYD_ZANITY
JOB_LABEL="com.zanity.infer.$repo_key"
JOB_PLIST="$ZANITYD_LAUNCHAGENT_DIR/$JOB_LABEL.plist"
DOMAIN="gui/$(id -u)"
JOB_TARGET="$DOMAIN/$JOB_LABEL"
LOG_FILE="$ZANITYD_STATE_DIR/infer.log"

zanityd_job_info() {
  "$ZANITYD_LAUNCHCTL" print "$JOB_TARGET" 2>/dev/null
}

zanityd_job_pid() {
  zanityd_job_info | sed -n 's/^[[:space:]]*pid = \([0-9][0-9]*\).*/\1/p' | head -1
}

zanityd_process_state() {
  [ -n "${1:-}" ] || return 1
  ps -o stat= -p "$1" 2>/dev/null | tr -d ' '
}

zanityd_job_active() {
  local pid state
  pid="$(zanityd_job_pid)"
  [ -n "$pid" ] || return 1
  kill -0 "$pid" 2>/dev/null || return 1
  state="$(zanityd_process_state "$pid")"
  case "$state" in
    "" | Z*) return 1 ;;
  esac
  return 0
}

zanityd_xml_escape() {
  local value="$1"
  value="${value//&/\&amp;}"
  value="${value//</\&lt;}"
  value="${value//>/\&gt;}"
  printf '%s' "$value"
}

zanityd_write_plist() {
  local label script repo store zanity log
  label="$(zanityd_xml_escape "$JOB_LABEL")"
  script="$(zanityd_xml_escape "$SCRIPT_PATH")"
  repo="$(zanityd_xml_escape "$ZANITYD_REPO")"
  store="$(zanityd_xml_escape "$ZANITYD_STORE")"
  zanity="$(zanityd_xml_escape "$ZANITYD_ZANITY")"
  log="$(zanityd_xml_escape "$LOG_FILE")"
  mkdir -p "$ZANITYD_LAUNCHAGENT_DIR" "$ZANITYD_STATE_DIR" || return 1
  cat >"$JOB_PLIST" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
	<key>Label</key>
	<string>$label</string>
	<key>ProgramArguments</key>
	<array>
		<string>/bin/bash</string>
		<string>$script</string>
		<string>run</string>
	</array>
	<key>EnvironmentVariables</key>
	<dict>
		<key>ZANITYD_REPO</key>
		<string>$repo</string>
		<key>ZANITYD_STORE</key>
		<string>$store</string>
		<key>ZANITYD_ZANITY</key>
		<string>$zanity</string>
		<key>ZANITY_STORE</key>
		<string>$store</string>
		<key>ZANITY_NO_UPDATE_NOTIFIER</key>
		<string>1</string>
	</dict>
	<key>WorkingDirectory</key>
	<string>$repo</string>
	<key>RunAtLoad</key>
	<false/>
	<key>KeepAlive</key>
	<false/>
	<key>StandardOutPath</key>
	<string>$log</string>
	<key>StandardErrorPath</key>
	<string>$log</string>
</dict>
</plist>
EOF
}

zanityd_resolve_zanity() {
  local resolved
  resolved="$(command -v "$ZANITYD_ZANITY" 2>/dev/null)" || {
    echo "zanityd: zanity executable not found: $ZANITYD_ZANITY" >&2
    return 1
  }
  ZANITYD_ZANITY="$resolved"
  export ZANITYD_ZANITY
}

zanityd_run() {
  zanityd_resolve_zanity || return 1
  mkdir -p "$(dirname "$ZANITYD_STORE")" || return 1
  cd "$ZANITYD_REPO" || return 1
  export ZANITY_STORE="$ZANITYD_STORE"
  export ZANITY_NO_UPDATE_NOTIFIER=1
  exec "$ZANITYD_ZANITY" check . --infer --plain
}

zanityd_start_loaded() {
  if zanityd_job_active; then
    echo "zanityd: already running; use restart" >&2
    return 1
  fi
  "$ZANITYD_LAUNCHCTL" kickstart "$JOB_TARGET" || return 1
  echo "resumed $JOB_LABEL (store: $ZANITYD_STORE)"
}

zanityd_start() {
  [ -f "$ZANITYD_REPO/zanity.toml" ] || {
    echo "zanityd: missing $ZANITYD_REPO/zanity.toml" >&2
    return 1
  }
  zanityd_resolve_zanity || return 1
  mkdir -p "$ZANITYD_LAUNCHAGENT_DIR" "$ZANITYD_STATE_DIR" "$(dirname "$ZANITYD_STORE")" || return 1
  if zanityd_job_info >/dev/null 2>&1; then
    zanityd_start_loaded
    return
  fi
  zanityd_write_plist || return 1
  "$ZANITYD_LAUNCHCTL" bootstrap "$DOMAIN" "$JOB_PLIST" || {
    echo "zanityd: launchd bootstrap failed" >&2
    return 1
  }
  "$ZANITYD_LAUNCHCTL" kickstart "$JOB_TARGET" || {
    echo "zanityd: launchd kickstart failed" >&2
    return 1
  }
  echo "started $JOB_LABEL (store: $ZANITYD_STORE)"
}

zanityd_pause() {
  local pid state
  if ! zanityd_job_info >/dev/null 2>&1; then
    echo "zanityd: not loaded; use start" >&2
    return 1
  fi
  pid="$(zanityd_job_pid)"
  if [ -z "$pid" ] || ! kill -0 "$pid" 2>/dev/null; then
    echo "zanityd: not running; use start" >&2
    return 1
  fi
  state="$(zanityd_process_state "$pid")"
  case "$state" in
    T*) echo "already paused $JOB_LABEL"; return 0 ;;
  esac
  kill -STOP "$pid" || return 1
  echo "paused $JOB_LABEL (pid $pid)"
}

zanityd_resume() {
  local pid state
  if ! zanityd_job_info >/dev/null 2>&1; then
    echo "zanityd: not loaded; use start" >&2
    return 1
  fi
  pid="$(zanityd_job_pid)"
  if [ -z "$pid" ] || ! kill -0 "$pid" 2>/dev/null; then
    echo "zanityd: not running; use start" >&2
    return 1
  fi
  state="$(zanityd_process_state "$pid")"
  case "$state" in
    T*) kill -CONT "$pid" || return 1; echo "resumed $JOB_LABEL (pid $pid)" ;;
    *) echo "already running $JOB_LABEL" ;;
  esac
}

zanityd_stop() {
  if ! zanityd_job_info >/dev/null 2>&1; then
    echo "not running $JOB_LABEL"
    return 0
  fi
  "$ZANITYD_LAUNCHCTL" bootout "$JOB_TARGET" || {
    echo "zanityd: launchd bootout failed" >&2
    return 1
  }
  echo "stopped $JOB_LABEL (store preserved: $ZANITYD_STORE)"
}

zanityd_restart() {
  echo "restarting $JOB_LABEL; in-flight inference will be interrupted"
  zanityd_stop || return 1
  zanityd_start
}

zanityd_status() {
  local info pid="" state rc=0
  info="$(zanityd_job_info)" || info=""
  if [ -z "$info" ]; then
    state="down"
    rc=1
  else
    pid="$(zanityd_job_pid)"
    if [ -n "$pid" ] && zanityd_process_state "$pid" | grep -q '^T'; then
      state="paused"
    elif zanityd_job_active && printf '%s\n' "$info" | grep -q 'state = running'; then
      state="running"
    else
      state="loaded-stopped"
      rc=1
    fi
  fi
  pid="${pid:--}"
  printf 'repo: %s\nlabel: %s\nstate: %s\npid: %s\nstore: %s\nlog: %s\n' \
    "$ZANITYD_REPO" "$JOB_LABEL" "$state" "$pid" "$ZANITYD_STORE" "$LOG_FILE"
  return "$rc"
}

zanityd_usage() {
  printf '%s\n' \
    'Usage: zanityd.sh start|stop|restart|status|pause|resume|help' \
    'Run from the repository to check; runtime state and the SQLite store stay outside it.'
}

case "${1:-}" in
  start) zanityd_start ;;
  stop) zanityd_stop ;;
  restart) zanityd_restart ;;
  run) zanityd_run ;;
  pause) zanityd_pause ;;
  resume) zanityd_resume ;;
  status) zanityd_status ;;
  -h | --help | help | "") zanityd_usage ;;
  *) echo "unknown command: $1" >&2; zanityd_usage >&2; exit 1 ;;
esac
