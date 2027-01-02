#!/bin/bash
set -u
HERE=$(cd "$(dirname "$0")" && pwd)
rc=0
echo "=== router unit tests (node --test) ==="
node --test "$HERE/../test/loopdetect.test.mjs" "$HERE/../test/integration/router.test.mjs" "$HERE/../test/integration/loop-router.test.mjs" "$HERE/../test/integration/restart-recovery.test.mjs" "$HERE/../test/integration/zanityd.test.mjs" || rc=1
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