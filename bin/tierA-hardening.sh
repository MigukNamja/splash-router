#!/bin/bash
set -u
BASE="${SPLASHD_TIERA_BASE:-http://127.0.0.1:8010}"
KEY="${SPLASH_API_KEY:-}"
HERE=$(cd "$(dirname "$0")" && pwd)
ROOT=$(cd "$HERE/.." && pwd)
log="$ROOT/tmp/splash-tierA-hardening.log"
exec > >(tee "$log") 2>&1

pass=0
fail=0
ok() { echo "  PASS: $1"; pass=$((pass + 1)); }
bad() { echo "  FAIL: $1"; fail=$((fail + 1)); }

[ -n "$KEY" ] || { echo "SPLASH_API_KEY is not set"; exit 1; }
code=$(curl -s -m 5 -o /dev/null -w '%{http_code}' -H "Authorization: Bearer $KEY" "$BASE/admin/state" 2>/dev/null)
[ "$code" = "200" ] || { echo "router not reachable at $BASE (HTTP $code) - is splashd running?"; exit 1; }

echo "tier A hardening vs $BASE"
echo "date: $(date -u +%FT%TZ)"
A=(-sS -m 20 -H "Authorization: Bearer $KEY" -H 'Content-Type: application/json')

c=$(curl -s -m 10 -o /dev/null -w '%{http_code}' "$BASE/v1/models")
[ "$c" = "401" ] && ok "missing auth -> 401" || bad "missing auth -> expected 401, got $c"

c=$(curl -s -m 10 -o /dev/null -w '%{http_code}' -H "Authorization: Bearer wrong-$RANDOM" "$BASE/v1/models")
[ "$c" = "401" ] && ok "bad auth -> 401" || bad "bad auth -> expected 401, got $c"

c=$(curl -s -m 10 -o /tmp/tierA3 -w '%{http_code}' "${A[@]}" -d '{{{not json' "$BASE/v1/chat/completions")
[ "$c" = "400" ] && ok "malformed JSON -> 400" || bad "malformed JSON -> expected 400, got $c: $(head -c 120 /tmp/tierA3)"

c=$(curl -s -m 10 -o /tmp/tierA4 -w '%{http_code}' "${A[@]}" -d '{"model":"definitely-not-a-model","messages":[]}' "$BASE/v1/chat/completions")
[ "$c" = "400" ] && ok "unknown model -> 400" || bad "unknown model -> expected 400, got $c: $(head -c 120 /tmp/tierA4)"

c=$(curl -s -m 10 -o /dev/null -w '%{http_code}' -H "Authorization: Bearer $KEY" "$BASE/v1/chat/completions")
[ "$c" = "405" ] && ok "GET on chat endpoint -> 405" || bad "GET chat -> expected 405, got $c"

c=$(curl -s -m 15 -o /tmp/tierA6 -w '%{http_code}' "${A[@]}" -d '{"model":"qwen4-35b","messages":[{"role":"user","content":"hi"}],"max_tokens":2147483647}' "$BASE/v1/chat/completions")
echo "  INFO: max_tokens=2147483647 -> HTTP $c, body: $(head -c 200 /tmp/tierA6)"
case "$c" in
  2* | 4*) ok "max_tokens overflow handled gracefully (HTTP $c)" ;;
  *) bad "max_tokens overflow -> unexpected HTTP $c" ;;
esac

curl -sN -m 10 "${A[@]}" -d '{"model":"qwen4-35b","messages":[{"role":"user","content":"count slowly to fifty"}],"max_tokens":512,"stream":true}' "$BASE/v1/chat/completions" 2>/dev/null | head -c 64 >/dev/null 2>&1
sleep 1
c=$(curl -s -m 10 -o /dev/null -w '%{http_code}' -H "Authorization: Bearer $KEY" "$BASE/admin/state")
[ "$c" = "200" ] && ok "router healthy after mid-stream disconnect" || bad "router unhealthy after disconnect (HTTP $c)"

c=$(curl -s -m 60 -o /tmp/tierA8 -w '%{http_code}' "${A[@]}" -d '{"model":"qwen4-35b","messages":[{"role":"user","content":"Reply with OK"}],"max_tokens":8}' "$BASE/v1/chat/completions")
if [ "$c" = "200" ] && grep -q '"model":"qwen4-35b"' /tmp/tierA8; then
  ok "post-abuse completion still works"
else
  bad "post-abuse completion failed (HTTP $c): $(head -c 120 /tmp/tierA8)"
fi

echo ""
echo "tier A: pass=$pass fail=$fail"
[ "$fail" -eq 0 ]