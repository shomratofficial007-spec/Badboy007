#!/usr/bin/env python3
"""Assemble Phase 2 target files from artifacts/phase2 chunks or packs."""
from __future__ import annotations
import base64, sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
PHASE = ROOT / "artifacts" / "phase2"

for pack in sorted(PHASE.glob("batch_*.pack")):
    text = pack.read_text()
    current_path = None
    buf = []
    for line in text.splitlines():
        if line.startswith("FILE "):
            current_path = line[5:].strip()
            buf = []
        elif line == "ENDFILE":
            if current_path is None:
                continue
            dest = ROOT / current_path
            dest.parent.mkdir(parents=True, exist_ok=True)
            dest.write_text("".join(buf))
            print("unpacked", current_path)
            current_path = None
            buf = []
        else:
            buf.append(line)

manifest_path = PHASE / "MANIFEST.txt"
if not manifest_path.exists():
    sys.exit("missing MANIFEST.txt")
manifest = manifest_path.read_text().strip().splitlines()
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
    written.append(rel)
    print("wrote", rel, len(data))

print("OK files:", len(written))
