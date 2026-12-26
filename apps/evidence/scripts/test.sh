#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
if [[ ! -x .venv/bin/python ]]; then
  python3.12 -m venv .venv
fi
if [[ ! -x .venv/bin/dental-evidence || pyproject.toml -nt .venv/bin/dental-evidence ||
      requirements-dev.txt -nt .venv/bin/dental-evidence ]]; then
  .venv/bin/python -m pip install -q -r requirements-dev.txt -e ".[dev]"
fi
.venv/bin/python -m pip check
.venv/bin/python scripts/check_dependencies.py
.venv/bin/python -m pytest "$@"
