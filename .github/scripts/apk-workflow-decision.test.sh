#!/usr/bin/env bash
set -euo pipefail
source "$(dirname "$0")/apk-workflow-decision.sh"

assert_decision() {
  local expected="$1"
  shift
  local actual
  actual="$(apk_workflow_decision "$@")"
  if [[ "$actual" != "$expected" ]]; then
    echo "Expected $expected for counts ($*), got $actual" >&2
    exit 1
  fi
}

assert_decision success 2 2 0 0
assert_decision failure 2 1 0 1
assert_decision success 1 1 0 0
assert_decision pending 2 0 1 1
assert_decision failure 2 0 0 2
assert_decision pending 0 0 0 0
assert_decision pending 2 1 1 0
assert_decision pending 1 0 1 0

echo "APK decision tests passed (8 cases)."
