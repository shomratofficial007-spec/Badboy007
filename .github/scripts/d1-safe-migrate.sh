#!/usr/bin/env bash
# Guarded D1 migration runner shared by auto-migrate-d1-on-main.yml and
# deploy-cloudflare.yml. Never prints secret values.
set -euo pipefail

EVENT_NAME="${GITHUB_EVENT_NAME:-}"
BEFORE_SHA="${BEFORE_SHA:-}"
AFTER_SHA="${AFTER_SHA:-${GITHUB_SHA:-}}"
WORK_DIR="${RUNNER_TEMP:-$PWD}"
CHANGED_FILE="$WORK_DIR/changed-migrations.txt"
PENDING_LOG="$WORK_DIR/pending-migrations.log"
DB_NAME="badboy-agent-db"
CONFIG="wrangler.json"
HAS_CHANGES="false"
APPLIED_THIS_RUN=""
TOTAL_APPLIED=""
LATEST_MIGRATION=""
SUCCESS="false"

wrangler() {
  pnpm dlx wrangler@4.162.0 "$@"
}

list_migration_files() {
  find migrations -maxdepth 1 -type f -name '*.sql' | sort
}

on_exit() {
  local exit_code=$?
  {
    echo "## D1 auto-migration summary"
    echo ""
    if [ "$HAS_CHANGES" != "true" ]; then
      echo "- No migration changes/pending migrations; nothing applied."
    else
      echo "- Migrations applied this run: ${APPLIED_THIS_RUN:-unknown}"
      echo "- Total rows in d1_migrations: ${TOTAL_APPLIED:-unknown}"
      echo "- Latest migration: ${LATEST_MIGRATION:-unknown}"
    fi
    if [ "$exit_code" -ne 0 ]; then
      echo "- Result: FAILED (exit ${exit_code})"
    elif [ "$SUCCESS" = "true" ]; then
      echo "- Result: PASSED"
    fi
  } >> "${GITHUB_STEP_SUMMARY:-/dev/null}"

  if [ "$HAS_CHANGES" != "true" ]; then
    echo "D1 auto-migration: no migration changes/pending migrations; nothing applied."
  else
    echo "D1 auto-migration applied count: ${APPLIED_THIS_RUN:-unknown}"
    echo "D1 auto-migration latest migration: ${LATEST_MIGRATION:-unknown}"
    echo "d1_migrations total count: ${TOTAL_APPLIED:-unknown}"
  fi
  if [ "$exit_code" -ne 0 ]; then
    echo "D1 auto-migration result: FAILED"
  elif [ "$SUCCESS" = "true" ]; then
    echo "D1 auto-migration result: PASSED"
  fi
}
trap on_exit EXIT

verify_credentials() {
  test -n "${CLOUDFLARE_API_TOKEN:-}" || { echo "::error::Missing CLOUDFLARE_API_TOKEN secret"; exit 1; }
  test -n "${CLOUDFLARE_ACCOUNT_ID:-}" || { echo "::error::Missing CLOUDFLARE_ACCOUNT_ID secret"; exit 1; }
}

detect_push_changes() {
  : > "$CHANGED_FILE"
  if [ -z "$BEFORE_SHA" ] || [ "$BEFORE_SHA" = "0000000000000000000000000000000000000000" ]; then
    if git rev-parse --verify HEAD^ >/dev/null 2>&1; then
      BEFORE_SHA=$(git rev-parse HEAD^)
    else
      BEFORE_SHA=""
    fi
  fi
  if [ -n "$BEFORE_SHA" ]; then
    local raw_changed="$WORK_DIR/raw-changed.txt"
    git diff --no-renames --name-only "$BEFORE_SHA" "$AFTER_SHA" -- migrations/ > "$raw_changed"
    grep -E '^migrations/[^/]+\.sql$' "$raw_changed" | sort -u > "$CHANGED_FILE" || true
    rm -f "$raw_changed"
  else
    git ls-files 'migrations/*.sql' | sort -u > "$CHANGED_FILE"
  fi
}

run_guard() {
  local migration_files=()
  mapfile -t migration_files < "$1"
  node .github/scripts/d1-migration-guard.mjs "${migration_files[@]}"
}

local_dry_run() {
  echo "Running local D1 dry-run on a fresh database..."
  rm -rf .wrangler/state
  wrangler d1 migrations apply "$DB_NAME" --local --config "$CONFIG"
}

list_pending() {
  local attempt status output delay
  for attempt in 1 2 3 4 5; do
    if output=$(wrangler d1 migrations list "$DB_NAME" --remote --config "$CONFIG" 2>&1); then
      printf '%s\n' "$output" | tee "$PENDING_LOG"
      return 0
    else
      status=$?
    fi
    printf '%s\n' "$output"
    if grep -qi 'do not have permission' <<<"$output"; then
      echo "::error::D1 migration list failed: permission denied. Check CLOUDFLARE_API_TOKEN (D1 Edit) and CLOUDFLARE_ACCOUNT_ID. Not retrying."
      return "$status"
    fi
    if ! grep -q '\[code: 7500\]' <<<"$output"; then
      echo "::error::D1 migration list failed with a non-retryable error."
      return "$status"
    fi
    if [ "$attempt" -eq 5 ]; then
      echo "::error::D1 returned transient internal error 7500 after 5 list attempts."
      return 1
    fi
    delay=$((5 * (2 ** (attempt - 1))))
    echo "D1 internal error 7500; retrying in ${delay}s (attempt $((attempt + 1))/5)."
    sleep "$delay"
  done
}

count_pending_from_log() {
  local count=0 file base
  while IFS= read -r file; do
    base=$(basename "$file")
    if grep -Fq "$base" "$PENDING_LOG"; then
      count=$((count + 1))
    fi
  done < <(list_migration_files)
  echo "$count"
}

build_pending_file_list() {
  local file base
  : > "$CHANGED_FILE"
  while IFS= read -r file; do
    base=$(basename "$file")
    if grep -Fq "$base" "$PENDING_LOG"; then
      echo "$file" >> "$CHANGED_FILE"
    fi
  done < <(list_migration_files)
}

apply_remote() {
  local attempt status output delay
  for attempt in 1 2 3 4 5; do
    if output=$(wrangler d1 migrations apply "$DB_NAME" --remote --config "$CONFIG" 2>&1); then
      printf '%s\n' "$output" | tee "$WORK_DIR/apply-migrations.log"
      return 0
    else
      status=$?
    fi
    printf '%s\n' "$output"
    if grep -qi 'do not have permission' <<<"$output"; then
      echo "::error::D1 migration apply failed: permission denied. Check CLOUDFLARE_API_TOKEN (D1 Edit) and CLOUDFLARE_ACCOUNT_ID. Not retrying."
      return "$status"
    fi
    if ! grep -q '\[code: 7500\]' <<<"$output"; then
      echo "::error::D1 migration apply failed with a non-retryable error."
      return "$status"
    fi
    if [ "$attempt" -eq 5 ]; then
      echo "::error::D1 returned transient internal error 7500 after 5 apply attempts."
      return 1
    fi
    delay=$((5 * (2 ** (attempt - 1))))
    echo "D1 internal error 7500; retrying in ${delay}s (attempt $((attempt + 1))/5)."
    sleep "$delay"
  done
}

query_remote() {
  local sql="$1" outfile="$2" attempt delay status
  for attempt in 1 2 3 4 5; do
    set +e
    wrangler d1 execute "$DB_NAME" --remote --config "$CONFIG" --command "$sql" --json >"$outfile" 2>"$outfile.err"
    status=$?
    set -e
    if [ "$status" -eq 0 ]; then
      return 0
    fi
    cat "$outfile.err" >&2 || true
    cat "$outfile" >&2 || true
    if grep -qi 'do not have permission' "$outfile.err" "$outfile"; then
      echo "::error::D1 verification query failed: permission denied. Check CLOUDFLARE_API_TOKEN (D1 Edit) and CLOUDFLARE_ACCOUNT_ID."
      return 1
    fi
    if ! grep -q '\[code: 7500\]' "$outfile.err" "$outfile"; then
      echo "::error::D1 verification query failed with a non-retryable error."
      return 1
    fi
    if [ "$attempt" -eq 5 ]; then
      echo "::error::D1 returned transient internal error 7500 after 5 verification attempts."
      return 1
    fi
    delay=$((5 * (2 ** (attempt - 1))))
    echo "D1 internal error 7500; retrying in ${delay}s (attempt $((attempt + 1))/5)."
    sleep "$delay"
  done
}

verify_remote() {
  local count_json="$WORK_DIR/count.json"
  local latest_json="$WORK_DIR/latest.json"
  query_remote "SELECT COUNT(*) AS c FROM d1_migrations;" "$count_json"
  query_remote "SELECT name FROM d1_migrations ORDER BY id DESC LIMIT 1;" "$latest_json"
  local applied_count latest_applied file_count latest_file
  applied_count=$(jq -er 'def rows: if type == "array" then (.[0].results // []) else (.results // []) end; rows[0].c' "$count_json")
  latest_applied=$(jq -er 'def rows: if type == "array" then (.[0].results // []) else (.results // []) end; rows[0].name // ""' "$latest_json")
  file_count=$(list_migration_files | wc -l | tr -d ' ')
  latest_file=""
  if [ "$file_count" -gt 0 ]; then
    latest_file=$(basename "$(list_migration_files | tail -n 1)")
  fi
  echo "d1_migrations count: ${applied_count}"
  echo "migrations/*.sql count: ${file_count}"
  echo "latest applied migration: ${latest_applied}"
  echo "latest migration file: ${latest_file}"
  if [ "$applied_count" -ne "$file_count" ]; then
    echo "::error::D1 migration verification FAILED: d1_migrations has ${applied_count} row(s) but migrations/ has ${file_count} .sql file(s)."
    return 1
  fi
  if [ "$latest_applied" != "$latest_file" ]; then
    echo "::error::D1 migration verification FAILED: latest applied migration '${latest_applied}' != latest migration file '${latest_file}'."
    return 1
  fi
  echo "D1 migration verification PASSED: ${applied_count}/${file_count} migrations applied; latest=${latest_file}"
  TOTAL_APPLIED="$applied_count"
  LATEST_MIGRATION="$latest_file"
}

case "$EVENT_NAME" in
  push)
    detect_push_changes
    if [ ! -s "$CHANGED_FILE" ]; then
      echo "No changed migration files in this push; skipping automatic D1 migration."
      SUCCESS="true"
      exit 0
    fi
    HAS_CHANGES="true"
    echo "Changed migration files:"
    cat "$CHANGED_FILE"
    verify_credentials
    run_guard "$CHANGED_FILE"
    local_dry_run
    list_pending
    APPLIED_THIS_RUN=$(count_pending_from_log)
    echo "Pending migrations to apply: ${APPLIED_THIS_RUN}"
    if [ "$APPLIED_THIS_RUN" -gt 0 ]; then
      apply_remote
    else
      echo "No pending remote migrations; skipping apply."
    fi
    verify_remote
    SUCCESS="true"
    ;;
  workflow_dispatch)
    verify_credentials
    list_pending
    build_pending_file_list
    if [ ! -s "$CHANGED_FILE" ]; then
      echo "No pending remote migrations; nothing to apply before deploy."
      SUCCESS="true"
      exit 0
    fi
    HAS_CHANGES="true"
    echo "Pending migration files:"
    cat "$CHANGED_FILE"
    run_guard "$CHANGED_FILE"
    local_dry_run
    APPLIED_THIS_RUN=$(wc -l < "$CHANGED_FILE" | tr -d ' ')
    echo "Pending migrations to apply: ${APPLIED_THIS_RUN}"
    apply_remote
    verify_remote
    SUCCESS="true"
    ;;
  *)
    echo "Event ${EVENT_NAME:-unknown} is not supported for automatic D1 migration; skipping."
    SUCCESS="true"
    exit 0
    ;;
esac
