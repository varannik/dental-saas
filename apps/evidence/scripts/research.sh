#!/usr/bin/env bash
# Local research setup. All data and credentials are independent of the clinic.
set -euo pipefail
cd "$(dirname "$0")/.."
umask 077
mkdir -p .research
if [[ ! -f .research/admin.env && "${1:-}" == setup ]]; then
  python3.12 - <<'PY'
from pathlib import Path
from secrets import token_hex
with Path(".research/admin.env").open("x") as f:
    for name in ("OWNER", "READER", "GRAPH"):
        print(f"EVIDENCE_{name}_PASSWORD={token_hex(24)}", file=f)
PY
fi
compose=(docker compose --env-file .research/admin.env -f research/compose.yml)
case "${1:-}" in
  stop) "${compose[@]}" stop ;;
  setup)
    "${compose[@]}" up -d --wait
    if [[ ! -x .venv-research/bin/python ]]; then python3.12 -m venv .venv-research; fi
    .venv-research/bin/python -m pip install -q -r requirements-research.txt -e '.[dev,research]'
    .venv-research/bin/python -m pip check
    .venv-research/bin/python scripts/check_dependencies.py --research
    set -a
    source .research/admin.env
    set +a
    .venv-research/bin/dental-evidence index
    ;;
  start|test|probe)
    "${compose[@]}" up -d --wait
    set -a
    source .research/runtime.env
    set +a
    case "$1" in
      start) exec .venv-research/bin/python -m uvicorn evidence.api:app --host 127.0.0.1 --port 18547 --no-access-log ;;
      test) EVIDENCE_INTEGRATION=1 .venv-research/bin/python -m pytest -q ;;
      probe) .venv-research/bin/dental-evidence probe ;;
    esac
    ;;
  *) echo "Usage: bash scripts/research.sh setup|start|test|probe|stop" >&2; exit 2 ;;
esac
