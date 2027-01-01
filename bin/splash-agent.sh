#!/bin/bash
set -u

DIR="$(cd "$(dirname "$0")" && pwd)"
ROOT="$(cd "$DIR/.." && pwd)"
cd "$ROOT" || exit 1
export PATH="/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin"

component="${1:-}"
KEY="${SPLASH_API_KEY:-}"

if [ -z "$KEY" ]; then
  kf="$HOME/.config/splash/api-key"
  if [ -r "$kf" ]; then
    KEY="$(cat "$kf")"
  fi
fi
if [ -z "$KEY" ]; then
  echo "splash-agent: SPLASH_API_KEY unavailable (export it or write ~/.config/splash/api-key)" >&2
  exit 1
fi
SPLASH_API_KEY="$KEY"
export SPLASH_API_KEY

case "$component" in
  router)
    exec /opt/homebrew/bin/node "$ROOT/src/router.mjs"
    ;;
  qwen4-35b)
    exec sh "$DIR/35B.sh"
    ;;
  m5-nano-q4)
    exec sh "$DIR/M5n.sh"
    ;;
  *)
    echo "usage: splash-agent.sh <router|qwen4-35b|m5-nano-q4>" >&2
    exit 1
    ;;
esac