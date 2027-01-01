#!/usr/bin/env bash
# Creates infra/.env with new random secrets. Never changes an existing file: losing the
# encryption keys in it makes patient identifiers and authenticator secrets unreadable.
#   infra/scripts/setup.sh [clinic.example.com]
set -euo pipefail
cd "$(dirname "$0")/../.."
domain="${1:-localhost}"
env=infra/.env

if [[ -e $env ]]; then
  echo "$env already exists, so nothing was changed. Edit it directly, then run: make up"
  exit 0
fi
if [[ $domain == localhost ]]; then
  site=:80 url=http://localhost:8080 bind=127.0.0.1 http=8080 https=8443
elif [[ $domain =~ ^([a-z0-9]([a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}$ ]]; then
  site=$domain url=https://$domain bind=0.0.0.0 http=80 https=443
else
  echo "DOMAIN must be a plain name such as clinic.example.com, without https:// or a port." >&2
  exit 2
fi

secret() { od -An -N24 -tx1 /dev/urandom | tr -d ' \n'; }
# The project's own key generator, run in a container so the machine needs no Node.js.
keys=$(docker run --rm --network none \
  -v "$PWD/apps/api/src/scripts/keygen.ts:/keygen.mts:ro" node:22-bookworm-slim node /keygen.mts)
[[ $keys == *AUTH_PRIVATE_KEY=* && $keys == *DATA_ENCRYPTION_KEY=* ]]

umask 077
temporary=$(mktemp infra/.env.XXXXXX)
trap 'rm -f "$temporary"' EXIT
cat > "$temporary" <<EOF
# Settings and secrets of this machine. Not in git. Keep a copy in a password manager:
# a backup's X-rays and patient identifiers are not readable without DATA_ENCRYPTION_KEY and MFA_ENCRYPTION_KEY.

# Address. After changing it, run make up; the web app is rebuilt for the new address.
SITE_ADDRESS=$site
PUBLIC_URL=$url
BIND_ADDRESS=$bind
HTTP_PORT=$http
HTTPS_PORT=$https
# The evidence lab, reachable from this machine only.
EVIDENCE_PORT=18548

# Voice. Without these keys the app works, but voice commands are off.
DEEPGRAM_API_KEY=
# anthropic, openai or runbios; the chosen one needs its key.
VOICE_INTERPRETER=anthropic
ANTHROPIC_API_KEY=
OPENAI_API_KEY=
RUNBIOS_API_KEY=

# X-ray suggestions: claude (uses ANTHROPIC_API_KEY above), or manual for no AI.
XRAY_READER=claude
XRAY_MODEL=claude-opus-5-5

# The OPG form of the public website. Closed until both are set: the clinic id that make onboard
# printed, and the number of days that requests are kept, which visitors agree to.
SITE_CLINIC_ID=
SITE_RETENTION_DAYS=

# Evidence answers. Search works without a key.
EVIDENCE_TEXT_BASE_URL=https://api.runbios.ai/v1
EVIDENCE_TEXT_MODEL=openai/gpt-4.1-mini
EVIDENCE_TEXT_API_KEY=

# Off-site backups, encrypted before they leave. Any S3-compatible storage, for example
# s3:https://s3.eu-central-003.backblazeb2.com/my-bucket
RESTIC_REPOSITORY=
RESTIC_ACCESS_KEY_ID=
RESTIC_SECRET_ACCESS_KEY=
RESTIC_PASSWORD=$(secret)

# Generated. The databases store their passwords at first start; changing one here is not enough.
POSTGRES_PASSWORD=$(secret)
APP_DB_PASSWORD=$(secret)
EVIDENCE_OWNER_PASSWORD=$(secret)
EVIDENCE_READER_PASSWORD=$(secret)
EVIDENCE_GRAPH_PASSWORD=$(secret)
EVIDENCE_TOKEN=$(secret)
$keys
EOF
mv "$temporary" "$env"
echo "Created $env for $url"
echo "Next: add your provider keys to it if you want voice, then run: make up"
