#!/bin/bash
set -u
HERE=$(cd "$(dirname "$0")" && pwd)
rc=0
echo "=== router unit tests (node --test) ==="
node --test "$HERE/../test/loopdetect.test.mjs" "$HERE/../test/router.test.mjs" "$HERE/../test/loop-router.test.mjs" "$HERE/../test/restart-recovery.test.mjs" || rc=1
echo ""
echo "=== daemon integration test ==="
bash "$HERE/daemon-integration.sh" || rc=1
echo ""
if [ "$rc" -eq 0 ]; then
  echo "dev tests: PASS"
else
  echo "dev tests: FAIL"
fi
exit "$rc"