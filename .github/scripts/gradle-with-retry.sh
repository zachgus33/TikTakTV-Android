#!/usr/bin/env bash
# Retry only repository transport failures; compilation and test failures stop immediately.
set -uo pipefail
for tiktaktv_attempt in 1 2 3; do
  tiktaktv_log=$(mktemp)
  ./gradlew "$@" 2>&1 | tee "$tiktaktv_log"
  tiktaktv_result=${PIPESTATUS[0]}
  if (( tiktaktv_result == 0 )); then rm -f "$tiktaktv_log"; exit 0; fi
  if (( tiktaktv_attempt == 3 )) || ! grep -Eq 'Received status code (429|502|503|504)|Remote host terminated the handshake|Could not GET.*timed out' "$tiktaktv_log"; then
    rm -f "$tiktaktv_log"
    exit "$tiktaktv_result"
  fi
  rm -f "$tiktaktv_log"
  echo "Dependency repository unavailable; retrying Gradle in 20 seconds."
  sleep 20
done
