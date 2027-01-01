#!/usr/bin/env bash
# Replaces the clinic database with a backup, and puts back X-rays that are missing.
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

# Website requests are not in backups, so the ones waiting now end with this restore. Nothing
# would delete their images later, so they are deleted below.
waiting=$(db psql -U postgres -d dental -At -v ON_ERROR_STOP=1 -c "
  SELECT clinic_id || '/' || id || '/' || sha256 FROM clinical.opg_requests AS r
  WHERE sha256 IS NOT NULL
    AND NOT EXISTS (SELECT 1 FROM clinical.images AS i WHERE i.id = r.id)" < /dev/null)

# Restore beside the current database and swap only when it is complete.
db dropdb -U postgres --if-exists dental_restore
db createdb -U postgres dental_restore
db pg_restore -U postgres -d dental_restore --exit-on-error < "$file"
db psql -U postgres -d postgres -v ON_ERROR_STOP=1 -q <<'SQL'
DROP DATABASE dental WITH (FORCE);
ALTER DATABASE dental_restore RENAME TO dental;
SQL

# Adds files only: images uploaded after the backup stay, and nothing refers to them.
missing=$(
  {
    "${compose[@]}" exec -T postgres psql -U postgres -d dental -At -c "
      SELECT clinic_id || '/' || id || '/' || sha256 FROM clinical.images
      UNION SELECT clinic_id || '/' || image_id || '/' || copy_sha256 FROM clinical.image_readings"
  } | "${compose[@]}" run --rm -T --entrypoint sh restic -c '
    set -e
    while IFS= read -r file; do
      [ -n "$file" ] || continue
      if [ ! -e "/images/$file" ] && [ -e "/backups/images/$file" ]; then
        mkdir -p "/images/${file%/*}"
        cp "/backups/images/$file" "/images/$file.partial"
        mv "/images/$file.partial" "/images/$file"
      fi
      [ -e "/images/$file" ] || echo "$file"
    done
    chown -R 1000:1000 /images'
)
[[ -z $waiting ]] || "${compose[@]}" run --rm -T --entrypoint sh restic -c '
  while IFS= read -r file; do rm -f "/images/$file"; done' <<< "$waiting"
"${compose[@]}" up -d --wait caddy
finished=yes
if [[ -n $missing ]]; then
  echo "WARNING: these X-ray files are in neither place:" >&2
  echo "$missing" >&2
fi
echo "Restored $file. The previous data is in the newest file in infra/backups."
