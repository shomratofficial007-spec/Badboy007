#!/usr/bin/env python3
"""One-shot: assemble Phase 2 files from artifacts/phase2 chunks."""
from __future__ import annotations
import base64, sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
PHASE = ROOT / "artifacts" / "phase2"
manifest = (PHASE / "MANIFEST.txt").read_text().strip().splitlines()
written = []
for line in manifest:
    if not line.strip() or "=" not in line:
        continue
    rel, n_s = line.split("=", 1)
    n = int(n_s)
    safe = rel.replace("/", "__")
    data = b""
    for i in range(n):
        p = PHASE / f"{safe}.{i:03d}.b64"
        if not p.exists():
            sys.exit(f"missing chunk {p}")
        data += base64.b64decode(p.read_text())
    dest = ROOT / rel
    dest.parent.mkdir(parents=True, exist_ok=True)
    dest.write_bytes(data)
    written.append(f"{rel} ({len(data)} bytes)")
    print("wrote", rel, len(data))

for noise in ["docs/_probe37k.txt", "docs/_size_probe_30k.ts"]:
    p = ROOT / noise
    if p.exists():
        p.unlink()
        print("removed", noise)

print("OK files:", len(written))
