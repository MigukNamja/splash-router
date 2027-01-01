#!/bin/bash
set -u
HERE=$(cd "$(dirname "$0")" && pwd)
SPLASHD="$HERE/splashd.sh"
ROUTER_SRC="$HERE/../src/router.mjs"
LOOP_SRC="$HERE/../src/loopdetect.mjs"
STUB="$HERE/../test/stub-engine.mjs"

fail() { echo "FAIL: $*" >&2; exit 1; }

freeport() {
  node -e 'const s=require("net").createServer();s.listen(0,"127.0.0.1",()=>{console.log(s.address().port);s.close();});'
}

tmp=$(mktemp -d /tmp/splashd-integration.XXXXXX)
RP=$(freeport); QP=$(freeport); MP=$(freeport)
TESTHOST="test-host.tailf7f547.ts.net"
STATE="$tmp/launchctl-state"
LA="$tmp/launchagents"
foreign_pid=""
STUB_KEY="integration-$(node -e 'process.stdout.write(require("crypto").randomBytes(16).toString("hex"))')"

cleanup() {
  [ -n "$foreign_pid" ] && kill "$foreign_pid" 2>/dev/null
  for f in "$STATE"/com.splash.*.pid; do
    [ -f "$f" ] || continue
    p=$(cat "$f" 2>/dev/null)
    [ -n "$p" ] && kill -s KILL -- "-$p" 2>/dev/null
  done
  rm -rf "$tmp"
}
trap cleanup EXIT

mkdir -p "$tmp/home/src" "$tmp/home/bin" "$tmp/var" "$tmp/bin" "$tmp/m5dir" "$STATE" "$LA"
cp -R "$HERE/../src/." "$tmp/home/src/"
mkdir -p "$tmp/home/bin/launchd"
cp "$HERE/launchd/"*.plist "$tmp/home/bin/launchd/"

cat > "$tmp/home/bin/35B.sh" <<EOF
node $STUB \\
    --port $QP \\
    --model unsloth/Qwen4-35B-A3B-GGUF:UD-Q4_K_M \\
    --served-name qwen4-35b \\
    --ready-delay 2 \\
    --marker qwen-stub
EOF

cat > "$tmp/home/bin/M5n.sh" <<EOF
node $STUB \\
    --port $MP \\
    --model mlx-community/NemoChonk-Nano-95B-A7B-Preview-oQ4e-mtp \\
    --served-name m5-nano-q4 \\
    --model-dir "$tmp/m5dir" \\
    --ready-delay 2 \\
    --marker m5-stub
EOF

cat > "$tmp/bin/splash" <<'EOF'
#!/bin/bash
if [ "$1" = "list" ]; then
  echo "unsloth/Qwen4-35B-A3B-GGUF:UD-Q4_K_M   36.90 GB  abc123"
  echo "mlx-community/NemoChonk-Nano-95B-A7B-Preview-oQ4e-mtp   20.11 GB  def456"
  exit 0
fi
exit 1
EOF
chmod +x "$tmp/bin/splash"

cat > "$tmp/bin/tailscale" <<EOF
#!/bin/bash
if [ "\$1" = "status" ]; then exit 0; fi
if [ "\$1" = "serve" ] && [ "\$2" = "status" ] && [ "\$3" = "--json" ]; then
  echo '{"TCP":{"443":{"HTTPS":true}},"Web":{"'"$TESTHOST"':443":{"Handlers":{"/":{"Proxy":"http://127.0.0.1:'"$RP"'"}}}}}'
  exit 0
fi
exit 1
EOF
chmod +x "$tmp/bin/tailscale"

cat > "$tmp/stub.conf" <<EOF
RP="$RP"
QP="$QP"
MP="$MP"
ROUTER_SRC="$ROUTER_SRC"
STUB_HOME="$tmp/home"
STUB_STATE="$STATE"
STUB_KEY="$STUB_KEY"
EOF

cat > "$tmp/bin/launchctl" <<EOF
#!/bin/bash
# Test-only stub: emulates launchctl bootstrap/bootout/kickstart/print/enable/
# disable for com.splash.* jobs, spawning real stub processes in their own
# process groups so group-kills on bootout/kickstart are faithful.
set -m
. "$tmp/stub.conf"
mkdir -p "\$STUB_STATE"

label_of() { basename "\$1" .plist; }
comp_of() { echo "\${1#com.splash.}"; }
target_label() { echo "\${1##*/}"; }

spawn() {
  local comp="\$1" pid
  case "\$comp" in
    router) nohup env PORT=\$RP QWEN_PORT=\$QP M5_PORT=\$MP SPLASH_API_KEY=\$STUB_KEY HEARTBEAT=0 node "\$ROUTER_SRC" >"\$STUB_STATE/router.out" 2>&1 & ;;
    qwen4-35b) nohup sh "\$STUB_HOME/bin/35B.sh" >"\$STUB_STATE/qwen.out" 2>&1 & ;;
    m5-nano-q4) nohup sh "\$STUB_HOME/bin/M5n.sh" >"\$STUB_STATE/m5.out" 2>&1 & ;;
    *) return 1 ;;
  esac
  pid=\$!
  disown 2>/dev/null
  echo "\$pid" > "\$STUB_STATE/com.splash.\$comp.pid"
}

kill_group() {
  local comp="\$1" f="\$STUB_STATE/com.splash.\$1.pid" pid i=0
  [ -f "\$f" ] || return 0
  pid="\$(cat "\$f")"
  rm -f "\$f"
  [ -n "\$pid" ] || return 0
  kill -s TERM -- "-\$pid" 2>/dev/null
  while [ \$i -lt 6 ] && kill -s 0 -- "-\$pid" 2>/dev/null; do sleep 0.5; i=\$((i + 1)); done
  kill -s KILL -- "-\$pid" 2>/dev/null
}

cmd="\${1:-}"
case "\$cmd" in
  enable | disable)
    exit 0
    ;;
  bootstrap)
    plist="\$3"
    [ -f "\$plist" ] || { echo "bootstrap: no such plist: \$plist" >&2; exit 1; }
    label="\$(label_of "\$plist")"
    comp="\$(comp_of "\$label")"
    f="\$STUB_STATE/com.splash.\$comp.pid"
    if [ -f "\$f" ] && kill -s 0 "\$(cat "\$f")" 2>/dev/null; then
      echo "Bootstrap failed: 5: input output error" >&2
      exit 1
    fi
    spawn "\$comp"
    ;;
  bootout)
    comp="\$(comp_of "\$(target_label "\$2")")"
    kill_group "\$comp"
    ;;
  kickstart)
    [ "\${2:-}" = "-k" ] && shift
    comp="\$(comp_of "\$(target_label "\$2")")"
    kill_group "\$comp"
    sleep 0.3
    spawn "\$comp"
    ;;
  print)
    target="\$2"
    label="\$(target_label "\$target")"
    comp="\$(comp_of "\$label")"
    f="\$STUB_STATE/com.splash.\$comp.pid"
    if [ -f "\$f" ] && kill -s 0 "\$(cat "\$f")" 2>/dev/null; then
      pid="\$(cat "\$f")"
      echo "\$target = {"
      echo "	state = running"
      echo "	pid = \$pid"
      echo "}"
    elif [ -f "\$f" ]; then
      echo "\$target = {"
      echo "	state = not running"
      echo "}"
    else
      echo "Could not find service \"\$label\" in domain for user gui: \$(id -u)"
    fi
    ;;
  *)
    exit 0
    ;;
esac
EOF
chmod +x "$tmp/bin/launchctl"

for c in router qwen4-35b m5-nano-q4; do
  cat > "$LA/com.splash.$c.plist" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
	<key>Label</key>
	<string>com.splash.$c</string>
</dict>
</plist>
EOF
done

export SPLASHD_HOME="$tmp/home"
export SPLASHD_VAR="$tmp/var"
export SPLASHD_ROUTER_PORT="$RP"
export SPLASHD_QWEN_PORT="$QP"
export SPLASHD_M5_PORT="$MP"
export SPLASHD_TAILSCALE_CLI="$tmp/bin/tailscale"
export SPLASHD_SERVE_HOST="$TESTHOST"
export SPLASHD_LAUNCHCTL="$tmp/bin/launchctl"
export SPLASHD_LAUNCHAGENT_DIR="$LA"
export SPLASH_API_KEY="$STUB_KEY"
export PATH="$tmp/bin:$PATH"

echo "integration tmp: $tmp (router=$RP qwen=$QP m5=$MP)"

bash "$SPLASHD" smoke || fail "smoke failed on clean slate"

bash "$SPLASHD" start || fail "start failed"
[ -f "$STATE/com.splash.router.pid" ] || fail "router job not spawned"
[ -f "$STATE/com.splash.qwen4-35b.pid" ] || fail "qwen job not spawned"
[ -f "$STATE/com.splash.m5-nano-q4.pid" ] || fail "m5 job not spawned"
grep -q "$tmp/home/bin/splash-agent.sh" "$LA/com.splash.router.plist" || fail "router plist was not rendered"
if grep -q '@SPLASHD_HOME@\|@SPLASHD_VAR@' "$LA/com.splash.router.plist"; then fail "unrendered plist token"; fi

i=0
while [ "$i" -lt 60 ]; do
  bash "$SPLASHD" status >/dev/null 2>&1 && break
  sleep 0.5
  i=$((i + 1))
done
bash "$SPLASHD" status || fail "stack did not reach ready state"

models=$(curl -s -m 5 -H "Authorization: Bearer $SPLASH_API_KEY" "http://127.0.0.1:$RP/v1/models")
echo "  /v1/models response: $models"
echo "$models" | grep -q "qwen4-35b" || fail "qwen4-35b missing from /v1/models"
echo "$models" | grep -q "m5-nano-q4" || fail "m5-nano-q4 missing from /v1/models"
body=$(curl -s -m 10 -H "Authorization: Bearer $SPLASH_API_KEY" -H 'Content-Type: application/json' \
  -d '{"model":"qwen4-35b","messages":[{"role":"user","content":"hi"}]}' \
  "http://127.0.0.1:$RP/v1/chat/completions")
echo "$body" | grep -q "OK from qwen-stub" || fail "qwen routing wrong: $body"

if bash "$SPLASHD" start >/dev/null 2>&1; then fail "double start succeeded"; fi

old_m5=$(cat "$STATE/com.splash.m5-nano-q4.pid")
old_qwen=$(cat "$STATE/com.splash.qwen4-35b.pid")
bash "$SPLASHD" restart m5-nano-q4 || fail "restart m5-nano-q4 failed"
new_m5=$(cat "$STATE/com.splash.m5-nano-q4.pid")
[ "$old_m5" != "$new_m5" ] || fail "m5 pid unchanged after restart"
kill -0 "$old_m5" 2>/dev/null && fail "old m5 engine still alive"
kill -0 "$old_qwen" 2>/dev/null || fail "qwen engine died during m5 restart"
bash "$SPLASHD" status || fail "stack not ready after selective restart"

old_router=$(cat "$STATE/com.splash.router.pid")
bash "$SPLASHD" restart router || fail "restart router failed"
new_router=$(cat "$STATE/com.splash.router.pid")
[ "$old_router" != "$new_router" ] || fail "router pid unchanged after restart"
kill -0 "$old_router" 2>/dev/null && fail "old router still alive"
kill -0 "$old_qwen" 2>/dev/null || fail "qwen engine died during router restart"
bash "$SPLASHD" status || fail "stack not ready after router restart"

bash "$SPLASHD" restart || fail "full restart failed"
i=0
while [ "$i" -lt 60 ]; do
  bash "$SPLASHD" status >/dev/null 2>&1 && break
  sleep 0.5
  i=$((i + 1))
done
bash "$SPLASHD" status || fail "stack not ready after full restart"

bash "$SPLASHD" stop || fail "stop failed"

if bash "$SPLASHD" restart qwen4-35b >/dev/null 2>&1; then fail "restart of stopped model succeeded"; fi

if bash "$SPLASHD" status >/dev/null 2>&1; then fail "status reports healthy after stop"; fi
for p in "$RP" "$QP" "$MP"; do
  [ -z "$(lsof -nP -t -iTCP:$p -sTCP:LISTEN 2>/dev/null)" ] || fail "port $p still held after stop"
done

node -e "require('http').createServer((q,s)=>s.end('x')).listen($QP,'127.0.0.1');setInterval(()=>{},1000)" &
foreign_pid=$!
sleep 0.5
if bash "$SPLASHD" smoke >/dev/null 2>&1; then fail "smoke passed with a foreign port holder"; fi

echo "daemon integration: PASS"