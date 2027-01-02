#!/usr/bin/env bash
set -euo pipefail
# Phase 2 one-command apply + push
# Paste & Enter from Badboy007 repo root (with git push access):
#   bash scripts/phase2-one-command.sh

ROOT="$(git rev-parse --show-toplevel 2>/dev/null || true)"
if [[ -z "${ROOT}" ]]; then
  echo "Run inside Badboy007 clone, or:"
  echo "  git clone https://github.com/shomratofficial007-spec/Badboy007.git && cd Badboy007"
  exit 1
fi
cd "$ROOT"
git fetch origin
git checkout feat/jarvis-phase2-proactive-push
git pull --ff-only origin feat/jarvis-phase2-proactive-push
python3 artifacts/phase2/assemble.py
git add functions/api/jarvisState.ts functions/api/agenticAssistant.ts artifacts/mobile/lib/assistant/jarvisMode.ts
git status --short
git commit -m "feat(jarvis): phase2 complete — scheduled, dedupe, push-token, chat context, mobile" || echo "(nothing to commit)"
git push origin feat/jarvis-phase2-proactive-push
echo "DONE — Phase 2 files on origin/feat/jarvis-phase2-proactive-push"
