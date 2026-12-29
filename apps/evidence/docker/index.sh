#!/bin/sh
# Builds the research collection when it is missing, damaged or out of date.
#   sh index.sh [--force]
set -eu
usable() {
  [ -f .research/runtime.env ] && cmp -s collection.sha256 .research/collection.sha256 || return 1
  EVIDENCE_SNAPSHOT=$(sed -n 's/^EVIDENCE_SNAPSHOT=//p' .research/runtime.env)
  export EVIDENCE_SNAPSHOT
  # Checks the stored passages and the graph against each other.
  python -c 'from evidence.runtime import open_index; open_index().close()' >/dev/null 2>&1
}
if [ "${1:-}" != --force ] && usable; then
  echo "The evidence collection is up to date."
  exit 0
fi
echo "Building the evidence collection. The first run downloads about 800 MB."
dental-evidence index
cp collection.sha256 .research/collection.sha256
