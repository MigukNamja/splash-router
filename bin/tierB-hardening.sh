#!/bin/bash
set -u

BASE="${SPLASHD_TIERA_BASE:-http://127.0.0.1:8010}"
QWEN_PORT="${SPLASHD_QWEN_PORT:-8001}"
M5_PORT="${SPLASHD_M5_PORT:-8005}"
KEY="${SPLASH_API_KEY:-}"
if [ -z "$KEY" ] && [ -r "$HOME/.config/splash/api-key" ]; then
  KEY="$(cat "$HOME/.config/splash/api-key")"
fi
HERE=$(cd "$(dirname "$0")" && pwd)
ROOT=$(cd "$HERE/.." && pwd)
LOG="$ROOT/tmp/splash-tierB-hardening.log"

yes_mode=0
[ "${1:-}" = "--yes" ] && yes_mode=1

mkdir -p "$(dirname "$LOG")"
exec > >(tee "$LOG") 2>&1
echo "=== Tier B hardening $(date -u +%FT%TZ) ==="

if [ -z "$KEY" ]; then
  echo "ABORT: no API key (set SPLASH_API_KEY or write ~/.config/splash/api-key)"
  exit 1
fi

pre=$(curl -s -m 5 -o /dev/null -w '%{http_code}' -H "Authorization: Bearer $KEY" "$BASE/admin/state")
if [ "$pre" != "200" ]; then
  echo "ABORT: router not healthy (HTTP $pre); start the stack first"
  exit 1
fi
echo "router healthy (HTTP $pre)"

if [ "$yes_mode" -eq 0 ]; then
  echo ""
  echo "This puts real load on the stack:"
  echo "  1. concurrency storm: 24 parallel small completions at qwen4-35b"
  echo "  2. context fill A: ~620K chars (~140K tokens) at qwen4-35b (192K limit, expect fit)"
  echo "  3. context fill B: ~1.0M chars (~225K tokens) at qwen4-35b (over limit, maps ceiling)"
  echo "Fill A can take several minutes and may stress engine memory."
  echo "Re-run with --yes to skip this prompt."
  printf "Proceed? [y/N] "
  read -r ans
  case "$ans" in y | Y | yes) ;; *) echo "aborted"; exit 0 ;; esac
fi

A=(-sS -H "Authorization: Bearer $KEY" -H 'Content-Type: application/json')

echo ""
echo "=== 1. concurrency storm: 24 parallel small completions (qwen4-35b) ==="
storm=$(mktemp -d)
for i in $(seq 1 24); do
  (
    res=$(curl -s -m 120 -o "$storm/body-$i" -w '%{http_code} %{time_total}' "${A[@]}" \
      -d '{"model":"qwen4-35b","messages":[{"role":"user","content":"Reply with OK"}],"max_tokens":8}' \
      "$BASE/v1/chat/completions")
    echo "$i $res" > "$storm/res-$i"
  ) &
done
wait
echo "per-request (idx http seconds):"
for i in $(seq 1 24); do echo "  $(cat "$storm/res-$i" 2>/dev/null)"; done
echo "status code summary:"
cat "$storm"/res-* | awk '{print $2}' | sort | uniq -c | awk '{print "  HTTP "$2": "$1" request(s)"}'
non200=$(cat "$storm"/res-* | awk '$2!="200"{c++}END{print c+0}')
maxlat=$(cat "$storm"/res-* | awk '{if($3+0>m)m=$3+0}END{printf "%.2f", m}')
echo "non-200: $non200 / 24, max latency: ${maxlat}s"
post=$(curl -s -m 5 -o /dev/null -w '%{http_code}' -H "Authorization: Bearer $KEY" "$BASE/admin/state")
echo "router health after storm: HTTP $post"
rm -rf "$storm"

fill() {
  local label="$1" target="$2" expect="$3"
  echo ""
  echo "=== 2$label. context fill: ~$target chars (~$((target / 4400))K tokens est.) at qwen4-35b ==="
  echo "    expectation: $expect"
  local pf bf iters actual res
  pf=$(mktemp); bf=$(mktemp)
  iters=$((target / 88))
  awk -v n="$iters" 'BEGIN{for(i=0;i<n;i++) printf "The quick brown fox jumps over the lazy dog. Pack my box with five dozen liquor jugs. ";}' > "$pf"
  { printf '{"model":"qwen4-35b","messages":[{"role":"user","content":"'; cat "$pf"; printf ' Reply with OK."}],"max_tokens":16}'; } > "$bf"
  actual=$(wc -c < "$pf" | tr -d ' ')
  echo "    actual prompt text: ~$actual chars"
  res=$(curl -s -m 600 -o /tmp/tierB-fill-body -w '%{http_code} %{time_total}' "${A[@]}" --data-binary @"$bf" "$BASE/v1/chat/completions")
  echo "    result: HTTP $(echo "$res" | awk '{print $1}') in $(echo "$res" | awk '{print $2}')s"
  echo "    response head: $(head -c 240 /tmp/tierB-fill-body | tr '\n' ' ')"
  rm -f "$pf" "$bf" /tmp/tierB-fill-body
}

fill A 620000 "fits under the 192K limit; expect HTTP 200 after a long prefill"
fill B 1000000 "exceeds the 192K limit; expect HTTP 400 (or a crash+restart) - maps the ceiling"

echo ""
echo "=== 3. post-test engine health ==="
for ep in "$QWEN_PORT:qwen4-35b" "$M5_PORT:m5-nano-q4"; do
  p="${ep%%:*}"; m="${ep##*:}"
  ec=$(curl -s -m 5 -o /dev/null -w '%{http_code}' -H "Authorization: Bearer $KEY" "http://127.0.0.1:$p/v1/models")
  echo "  engine $m (port $p): HTTP $ec"
done
rc=$(curl -s -m 5 -o /dev/null -w '%{http_code}' -H "Authorization: Bearer $KEY" "$BASE/admin/state")
echo "  router: HTTP $rc"
echo ""
echo "=== Tier B complete - behavior logged (not asserted) ==="
echo "Log: $LOG"