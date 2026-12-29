#!/usr/bin/env bash
# Replaces the clinic database with a backup.
#   infra/scripts/restore.sh infra/backups/dental-....dump yes
set -euo pipefail
cd "$(dirname "$0")/../.."
file="${1:-}" confirm="${2:-}"
compose=(docker compose --env-file infra/.env -f infra/compose/compose.yml)
if [[ ! -s $file ]]; then
  echo "Choose a backup: make restore FILE=infra/backups/<name>.dump CONFIRM=yes" >&2
  ls -1 infra/backups/*.dump 2>/dev/null >&2 || echo "There are none in infra/backups." >&2
  exit 2
fi
if [[ $confirm != yes ]]; then
  echo "This replaces ALL current clinic data with $file. To go ahead, add CONFIRM=yes" >&2
  exit 2
fi
db() { "${compose[@]}" exec -T postgres "$@"; }

# Also creates the database roles on a new machine.
"${compose[@]}" up -d --wait postgres
"${compose[@]}" run --rm migrate
db pg_restore --list < "$file" > /dev/null
echo "Saving the current data first."
infra/scripts/backup.sh
# If anything below fails, the API comes back with the data it had.
finished=no
recover() {
  [[ $finished == yes ]] && return
  echo "The restore failed. Starting the API with the data it had." >&2
  "${compose[@]}" up -d --wait caddy
}
trap recover EXIT
"${compose[@]}" stop api

# Restore beside the current database and swap only when it is complete.
db dropdb -U postgres --if-exists dental_restore
db createdb -U postgres dental_restore
db pg_restore -U postgres -d dental_restore --exit-on-error < "$file"
db psql -U postgres -d postgres -v ON_ERROR_STOP=1 -q <<'SQL'
DROP DATABASE dental WITH (FORCE);
ALTER DATABASE dental_restore RENAME TO dental;
SQL
"${compose[@]}" up -d --wait caddy
finished=yes
echo "Restored $file. The previous data is in the newest file in infra/backups."
