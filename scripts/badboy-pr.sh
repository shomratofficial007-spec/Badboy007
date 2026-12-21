#!/bin/sh
# Badboy007 terminal PR helper.
# Usage:
#   badboy-pr.sh list [all|draft|ready]   List open PRs (default: all)
#   badboy-pr.sh go <PR#>                 Fetch and check out a PR branch
#   badboy-pr.sh view <PR#>               View a PR
#   badboy-pr.sh diff <PR#>               Show a PR diff
#   badboy-pr.sh checks [PR#]             Show PR checks (current branch if omitted)
#   badboy-pr.sh status [PR#]             Show PR status for current branch / given PR
#   badboy-pr.sh main                     Switch to main and fast-forward pull
#   badboy-pr.sh new <branch>             Create a dedicated branch from main
#   badboy-pr.sh commit-push <message>    Stage all, commit, and push current branch
#   badboy-pr.sh push                     Push current branch (never from main)
#   badboy-pr.sh create [title...]        Create a DRAFT PR for current branch
#   badboy-pr.sh toready [PR#]            Mark a PR ready for review
#   badboy-pr.sh todraft [PR#]            Convert a PR back to draft
set -eu

badboy_repo_root() {
  git rev-parse --show-toplevel 2>/dev/null || printf '%s\n' "${BADBOY_REPO:-}"
}

require_repo() {
  cd "$(badboy_repo_root)"
}

require_gh() {
  command -v gh >/dev/null 2>&1 || { echo "gh not found. Run: pkg install gh" >&2; exit 1; }
}

require_not_main() {
  branch=$(git branch --show-current)
  if [ "$branch" = "main" ] || [ -z "$branch" ]; then
    echo "Refusing on main/detached HEAD. First run: badboy-pr.sh new <branch>  (or: ... go <PR#>)" >&2
    exit 1
  fi
}

require_clean_for_checkout() {
  if [ -n "$(git status --porcelain)" ]; then
    echo "Working tree is dirty. Commit/stash first, then retry:" >&2
    git status -sb >&2
    exit 1
  fi
}

cmd=${1:-list}
case "$cmd" in
  list)
    require_repo; require_gh
    filter=${2:-all}
    template='{{range .}}#{{.number}} {{if .isDraft}}[DRAFT]{{else}}[READY]{{end}} {{.mergeable}} {{.headRefName}} — {{.title}}{{"\n"}}{{end}}'
    echo "Open PRs ($filter):"
    case "$filter" in
      draft) timeout 30 gh pr list --state open --draft=true --limit 50 --json number,title,isDraft,headRefName,mergeable --template "$template" ;;
      ready) timeout 30 gh pr list --state open --draft=false --limit 50 --json number,title,isDraft,headRefName,mergeable --template "$template" ;;
      all)   timeout 30 gh pr list --state open --limit 50 --json number,title,isDraft,headRefName,mergeable --template "$template" ;;
      *) echo "Usage: $0 list [all|draft|ready]" >&2; exit 2 ;;
    esac
    ;;
  go)
    require_repo; require_gh
    [ $# -ge 2 ] || { echo "Usage: $0 go <PR#>" >&2; exit 2; }
    require_clean_for_checkout
    git fetch --prune origin
    gh pr checkout "$2"
    git status -sb
    ;;
  view)
    require_repo; require_gh
    if [ $# -ge 2 ]; then gh pr view "$2"; else gh pr view; fi
    ;;
  diff)
    require_repo; require_gh
    if [ $# -ge 2 ]; then gh pr diff "$2"; else gh pr diff; fi
    ;;
  checks)
    require_repo; require_gh
    if [ $# -ge 2 ]; then gh pr checks "$2"; else gh pr checks; fi
    ;;
  status)
    require_repo; require_gh
    if [ $# -ge 2 ]; then gh pr status "$2" 2>/dev/null || gh pr view "$2"; else gh pr status; fi
    ;;
  main)
    require_repo
    require_clean_for_checkout
    git fetch --prune origin
    git checkout main
    git pull --ff-only origin main
    ;;
  new)
    require_repo
    [ $# -ge 2 ] || { echo "Usage: $0 new <branch>" >&2; exit 2; }
    require_clean_for_checkout
    git fetch --prune origin
    git checkout main
    git pull --ff-only origin main
    git checkout -b "$2"
    git status -sb
    ;;
  commit-push)
    require_repo; require_not_main
    [ $# -ge 2 ] || { echo "Usage: $0 commit-push \"<message>\"" >&2; exit 2; }
    shift
    git add -A
    git status -sb
    if git diff --cached --quiet; then echo "Nothing to commit."; exit 0; fi
    git commit -m "$*"
    git push -u origin HEAD
    ;;
  push)
    require_repo; require_not_main
    git push -u origin HEAD
    ;;
  create)
    require_repo; require_not_main; require_gh
    git push -u origin HEAD
    shift || true
    if [ $# -gt 0 ]; then
      gh pr create --draft --title "$*" --body "Created from AntiGem terminal with scripts/badboy-pr.sh."
    else
      gh pr create --draft --fill
    fi
    ;;
  toready)
    require_repo; require_gh
    if [ $# -ge 2 ]; then gh pr ready "$2"; else gh pr ready; fi
    ;;
  todraft)
    require_repo; require_gh
    if [ $# -ge 2 ]; then gh pr ready --undo "$2"; else gh pr ready --undo; fi
    ;;
  help|-h|--help)
    sed -n '2,20p' "$0"
    ;;
  *)
    echo "Unknown command: $cmd" >&2
    sed -n '2,20p' "$0" >&2
    exit 2
    ;;
esac
