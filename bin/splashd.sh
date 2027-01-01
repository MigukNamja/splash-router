#!/bin/bash
set -u

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SPLASHD_HOME="${SPLASHD_HOME:-$(cd "$SCRIPT_DIR/.." && pwd)}"
. "$SCRIPT_DIR/lib/splashd-common.sh"
. "$SCRIPT_DIR/lib/splashd-smoke.sh"
. "$SCRIPT_DIR/lib/splashd-commands.sh"
. "$SCRIPT_DIR/lib/splashd-restart.sh"

case "${1:-}" in
  start) cmd_start ;;
  stop) cmd_stop ;;
  restart) shift; cmd_restart "${1:-}" ;;
  status) cmd_status ;;
  smoke) smoke ;;
  -h | --h | help | "") usage ;;
  *) echo "unknown command: $1" >&2; usage >&2; exit 1 ;;
esac
