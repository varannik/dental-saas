#!/usr/bin/env bash
# Dumps the clinic database, checks the dump, copies new X-rays, and sends both off this
# machine if configured.
# Requests from the public website are left out: visitors agreed to a limited number of days, and
# backups last longer. An image is included once it was added to a patient (ADR 0016).
# The evidence databases are not included: make evidence-index rebuilds them from the papers.
# Papers and relations changed in the lab are one small file, which is copied.
set -euo pipefail
cd "$(dirname "$0")/../.."
umask 077
compose=(docker compose --env-file infra/.env -f infra/compose/compose.yml)
keep=14
mkdir -p infra/backups
name=dental-$(date -u +%Y%m%dT%H%M%SZ).dump
partial=infra/backups/$name.partial
trap 'rm -f "$partial"' EXIT

"${compose[@]}" exec -T postgres pg_dump -U postgres -d dental --format=custom \
  --exclude-table-data=clinical.opg_requests > "$partial"
"${compose[@]}" exec -T postgres pg_restore --list < "$partial" > /dev/null
mv "$partial" "infra/backups/$name"
echo "Saved infra/backups/$name"

# The files of patient records only. After the dump, so every image that the dump knows is
# included. They are encrypted by the API and never change, so only new ones are copied.
images=$("${compose[@]}" exec -T postgres psql -U postgres -d dental -At -v ON_ERROR_STOP=1 -c "
  SELECT clinic_id || '/' || id || '/' || sha256 FROM clinical.images
  UNION SELECT clinic_id || '/' || image_id || '/' || copy_sha256 FROM clinical.image_readings" < /dev/null)
"${compose[@]}" run --rm -T --entrypoint sh restic -c '
  set -e
  mkdir -p /backups/images
  cd /images
  while IFS= read -r file; do
    [ -n "$file" ] && [ -e "$file" ] || continue
    [ -e "/backups/images/$file" ] && continue
    mkdir -p "/backups/images/${file%/*}"
    cp "$file" "/backups/images/$file.partial"
    mv "/backups/images/$file.partial" "/backups/images/$file"
  done
' <<< "$images"
echo "Copied new X-rays to infra/backups/images"

changes=infra/backups/evidence-changes.json
if "${compose[@]}" exec -T evidence-editor cat .research/changes.json \
  > "$changes.partial" 2> /dev/null < /dev/null; then
  mv "$changes.partial" "$changes"
  echo "Copied the changes to the paper collection to $changes"
else
  rm -f "$changes.partial"
fi

# The dentists' ratings cannot be made again, so every backup keeps its own copy.
ratings=infra/backups/ratings-${name#dental-}
ratings=${ratings%.dump}.tgz
if "${compose[@]}" exec -T evidence-editor tar -czf - -C /app/ratings . \
  > "$ratings.partial" 2> /dev/null < /dev/null; then
  mv "$ratings.partial" "$ratings"
  echo "Saved the ratings of the dentists to $ratings"
else
  rm -f "$ratings.partial"
  ratings=
  echo "WARNING: the ratings of the dentists were not copied. Is the evidence service running?" >&2
fi

# Only this script's own files. The timestamp in the name sorts them by age.
for pattern in 'dental-*Z.dump' 'ratings-*Z.tgz'; do
  old=$(find infra/backups -maxdepth 1 -name "$pattern" | sort -r | tail -n +$((keep + 1)))
  [[ -z $old ]] || while IFS= read -r file; do rm -f -- "$file"; done <<< "$old"
done

if ! grep -q '^RESTIC_REPOSITORY=.' infra/.env; then
  echo "WARNING: this backup is only on this machine. Set RESTIC_REPOSITORY in infra/.env." >&2
  exit 0
fi
restic() { "${compose[@]}" run --rm -T restic "$@"; }
status=0
restic cat config < /dev/null > /dev/null 2>&1 || status=$?
# 10 means that the repository does not exist yet. Anything else is a real error.
if [[ $status == 10 ]]; then restic init; elif [[ $status != 0 ]]; then restic cat config; fi
# Piped in, because restic cannot read files from a Docker Desktop shared folder.
restic backup --host dental --tag clinic --stdin --stdin-filename dental.dump < "infra/backups/$name"
# The same list of files. Grouped by tag, because the list changes with every new image.
[[ -z $images ]] || "${compose[@]}" run --rm -T --entrypoint sh restic -c '
  set -e
  while IFS= read -r file; do
    [ ! -e "/images/$file" ] || echo "/images/$file"
  done > /tmp/files
  [ ! -s /tmp/files ] || restic backup --host dental --tag images --group-by host,tags \
    --files-from-verbatim /tmp/files
' <<< "$images"
[[ -z $ratings ]] || restic backup --host dental --tag ratings --stdin --stdin-filename ratings.tgz < "$ratings"
restic forget --compact --host dental --group-by host,tags \
  --keep-daily 14 --keep-weekly 8 --keep-monthly 12 --prune
echo "Copied to off-site storage."
