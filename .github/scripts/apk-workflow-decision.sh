#!/usr/bin/env bash
set -euo pipefail

# Ready-for-review PRs may trigger both APK pipelines (debug + release). Every
# triggered pipeline must succeed: a release (R8/ProGuard) failure must block the
# PR even when the debug build passes.
apk_workflow_decision() {
  local found="${1:-0}"
  local succeeded="${2:-0}"
  local pending="${3:-0}"
  local failed="${4:-0}"

  if (( pending > 0 || found == 0 )); then
    printf 'pending'
  elif (( failed > 0 )); then
    printf 'failure'
  elif (( succeeded == found )); then
    printf 'success'
  else
    printf 'failure'
  fi
}
