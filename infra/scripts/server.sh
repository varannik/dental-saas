#!/usr/bin/env bash
# Prepares a new Ubuntu server: Docker, firewall, automatic security updates, daily backup.
# Safe to run again. Run it as your normal user; it asks for sudo.
set -euo pipefail
cd "$(dirname "$0")/../.."
# shellcheck source=/dev/null
. /etc/os-release 2>/dev/null || true
if [[ ${ID:-} != ubuntu ]]; then
  echo "This is for an Ubuntu server. On a laptop, install Docker Desktop and run: make setup" >&2
  exit 2
fi
user=$(id -un)
export DEBIAN_FRONTEND=noninteractive
sudo apt-get update -q
sudo apt-get install -y -q ca-certificates curl cron ufw unattended-upgrades

if ! command -v docker > /dev/null; then
  sudo install -m 0755 -d /etc/apt/keyrings
  sudo curl -fsSL https://download.docker.com/linux/ubuntu/gpg -o /etc/apt/keyrings/docker.asc
  sudo chmod a+r /etc/apt/keyrings/docker.asc
  echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/ubuntu $VERSION_CODENAME stable" |
    sudo tee /etc/apt/sources.list.d/docker.list > /dev/null
  sudo apt-get update -q
  sudo apt-get install -y -q docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
fi
sudo usermod -aG docker "$user"

printf 'APT::Periodic::Update-Package-Lists "1";\nAPT::Periodic::Unattended-Upgrade "1";\n' |
  sudo tee /etc/apt/apt.conf.d/20auto-upgrades > /dev/null

# Allow the SSH ports in use before turning the firewall on, or this connection would be lost.
ports=$( (sudo sshd -T 2>/dev/null || true) | awk '$1 == "port" { print $2 }')
for port in ${ports:-22}; do sudo ufw allow "$port/tcp"; done
sudo ufw allow 80/tcp
sudo ufw allow 443
sudo ufw --force enable

printf 'PATH=/usr/local/bin:/usr/bin:/bin\n30 2 * * * %s cd "%s" && ./infra/scripts/backup.sh 2>&1 | logger -t dental-backup\n' \
  "$user" "$PWD" | sudo tee /etc/cron.d/dental-backup > /dev/null
sudo chmod 0644 /etc/cron.d/dental-backup

echo
echo "Ready. Log out and in again so that $user can use Docker, then run:"
echo "  make setup DOMAIN=clinic.example.com"
echo "  make up"
