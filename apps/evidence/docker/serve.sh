#!/bin/sh
# Serves the indexed collection. Refuses to fall back to the small built-in examples.
set -eu
EVIDENCE_SNAPSHOT=$(sed -n 's/^EVIDENCE_SNAPSHOT=//p' .research/runtime.env)
export EVIDENCE_SNAPSHOT
[ -n "$EVIDENCE_SNAPSHOT" ] || { echo "No evidence collection. Run: make evidence-index" >&2; exit 1; }
exec python -m uvicorn evidence.api:app --host 0.0.0.0 --port 8000 --no-access-log
