SPLASHD_VAR="${SPLASHD_VAR:-$SPLASHD_HOME/var}"
LOG_DIR="$SPLASHD_VAR/logs"
ROUTER_SCRIPT="${SPLASHD_ROUTER_SCRIPT:-$SPLASHD_HOME/src/router.mjs}"
ROUTER_PORT="${SPLASHD_ROUTER_PORT:-8010}"
QWEN_PORT="${SPLASHD_QWEN_PORT:-8001}"
M5_PORT="${SPLASHD_M5_PORT:-8005}"
TS_CLI="${SPLASHD_TAILSCALE_CLI:-/Applications/Tailscale.app/Contents/MacOS/Tailscale}"
SERVE_HOST="${SPLASHD_SERVE_HOST:-studio-m5.tailf7f547.ts.net}"
LAUNCHCTL="${SPLASHD_LAUNCHCTL:-launchctl}"
LAUNCHAGENT_DIR="${SPLASHD_LAUNCHAGENT_DIR:-$HOME/Library/LaunchAgents}"
KEY_FILE="$HOME/.config/splash/api-key"
MODELS="qwen4-35b m5-nano-q4"

KEY="${SPLASH_API_KEY:-}"
if [ -z "$KEY" ] && [ -r "$KEY_FILE" ]; then
  KEY="$(cat "$KEY_FILE")"
fi

domain() { echo "gui/$(id -u)"; }
job_label() { echo "com.splash.$1"; }
job_plist() { echo "$LAUNCHAGENT_DIR/com.splash.$1.plist"; }
job_target() { echo "$(domain)/$(job_label "$1")"; }

render_launchd_plists() {
  local c template
  for c in router $MODELS; do
    template="$SPLASHD_HOME/bin/launchd/com.splash.$c.plist"
    [ -f "$template" ] || continue
    mkdir -p "$LAUNCHAGENT_DIR" "$LOG_DIR" || return 1
    sed -e "s|@SPLASHD_HOME@|$SPLASHD_HOME|g" \
      -e "s|@SPLASHD_VAR@|$SPLASHD_VAR|g" \
      "$template" > "$(job_plist "$c")" || return 1
  done
}

job_loaded() {
  "$LAUNCHCTL" print "$(job_target "$1")" 2>&1 | grep -qE 'state =|pid ='
}

job_pid() {
  "$LAUNCHCTL" print "$(job_target "$1")" 2>/dev/null |
    sed -n 's/^[[:space:]]*pid = \([0-9]*\).*/\1/p' | head -1
}

job_is_running() {
  "$LAUNCHCTL" print "$(job_target "$1")" 2>/dev/null |
    grep -qE '^[[:space:]]*state = running'
}

model_port() {
  case "$1" in
    qwen4-35b) echo "$QWEN_PORT" ;;
    m5-nano-q4) echo "$M5_PORT" ;;
    *) return 1 ;;
  esac
}

component_port() {
  case "$1" in
    router) echo "$ROUTER_PORT" ;;
    *) model_port "$1" ;;
  esac
}

model_script() {
  case "$1" in
    qwen4-35b) echo "$SPLASHD_HOME/bin/35B.sh" ;;
    m5-nano-q4) echo "$SPLASHD_HOME/bin/M5n.sh" ;;
    *) return 1 ;;
  esac
}

logfile() { echo "$LOG_DIR/$1.log"; }
port_owner() { lsof -nP -t -iTCP:"$1" -sTCP:LISTEN 2>/dev/null | head -1; }

is_descendant_of() {
  local pid="$1" anc="$2" hops=0 ppid
  [ -n "$pid" ] && [ -n "$anc" ] || return 1
  while [ "$hops" -lt 12 ]; do
    [ "$pid" = "$anc" ] && return 0
    ppid="$(ps -o ppid= -p "$pid" 2>/dev/null | tr -d ' ')"
    case "$ppid" in "" | 0 | 1) return 1 ;; esac
    pid="$ppid"
    hops=$((hops + 1))
  done
  return 1
}

router_ready() {
  [ -n "$KEY" ] || return 1
  local code
  code=$(curl -s -m 3 -o /dev/null -w '%{http_code}' -H "Authorization: Bearer $KEY" \
    "http://127.0.0.1:$ROUTER_PORT/admin/state")
  [ "$code" = "200" ]
}

engine_ready() {
  [ -n "$KEY" ] || return 1
  local p resp
  p="$(component_port "$1")" || return 1
  resp=$(curl -s -m 3 -H "Authorization: Bearer $KEY" "http://127.0.0.1:$p/v1/models" 2>/dev/null)
  echo "$resp" | grep -qE "\"id\":[[:space:]]*\"$1\""
}
