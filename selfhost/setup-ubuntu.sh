#!/usr/bin/env bash
# One-time setup for turning an Ubuntu laptop into a 24/7 server for the Alumni Work Tracker.
# Run from inside the selfhost folder:   bash setup-ubuntu.sh
set -euo pipefail

if [[ $EUID -eq 0 ]]; then
  echo "Run this as your normal user (not root). It will ask for sudo when needed."
  exit 1
fi

KIT_DIR="$(cd "$(dirname "$0")" && pwd)"

echo "==> [1/7] Updating the system"
sudo apt-get update
sudo DEBIAN_FRONTEND=noninteractive apt-get -y upgrade
sudo apt-get install -y curl ufw unattended-upgrades openssl

echo "==> [2/7] Installing Docker"
if ! command -v docker >/dev/null 2>&1; then
  curl -fsSL https://get.docker.com | sudo sh
fi
sudo usermod -aG docker "$USER"
sudo systemctl enable --now docker

echo "==> [3/7] Firewall: block all incoming except SSH"
# The Cloudflare tunnel connects OUTWARD, so no web ports need to be opened.
sudo ufw default deny incoming
sudo ufw default allow outgoing
sudo ufw allow 22/tcp
sudo ufw --force enable

echo "==> [4/7] Automatic security updates"
echo 'unattended-upgrades unattended-upgrades/enable_auto_updates boolean true' | sudo debconf-set-selections
sudo dpkg-reconfigure -f noninteractive unattended-upgrades

echo "==> [5/7] Keep running with the lid closed, never sleep"
sudo mkdir -p /etc/systemd/logind.conf.d
sudo tee /etc/systemd/logind.conf.d/selfhost.conf >/dev/null <<'EOF'
[Login]
HandleLidSwitch=ignore
HandleLidSwitchExternalPower=ignore
HandleLidSwitchDocked=ignore
EOF
sudo systemctl mask sleep.target suspend.target hibernate.target hybrid-sleep.target

echo "==> [6/7] Creating .env with a strong random DB password and Django SECRET_KEY"
if [[ ! -f "$KIT_DIR/.env" ]]; then
  cp "$KIT_DIR/.env.example" "$KIT_DIR/.env"
  PW="$(openssl rand -hex 24)"
  SK="$(openssl rand -hex 32)"
  sed -i "s/^POSTGRES_PASSWORD=.*/POSTGRES_PASSWORD=$PW/" "$KIT_DIR/.env"
  sed -i "s/^SECRET_KEY=.*/SECRET_KEY=$SK/" "$KIT_DIR/.env"
  chmod 600 "$KIT_DIR/.env"
  echo "    Created .env  (you still need to set DOMAIN and TUNNEL_TOKEN in it)"
else
  echo "    .env already exists, leaving it alone"
fi

echo "==> [7/7] Daily backup (database + uploaded photos) at 2:00 AM"
chmod +x "$KIT_DIR/backup.sh" "$KIT_DIR/import-data.sh" "$KIT_DIR/docker-entrypoint.sh"
mkdir -p "$KIT_DIR/backups"
CRON_LINE="0 2 * * * $KIT_DIR/backup.sh >> $KIT_DIR/backups/backup.log 2>&1"
( crontab -l 2>/dev/null | grep -vF "$KIT_DIR/backup.sh" || true; echo "$CRON_LINE" ) | crontab -

echo
echo "Setup complete."
echo "Next:"
echo "  1. Edit $KIT_DIR/.env  -> set DOMAIN and TUNNEL_TOKEN"
echo "  2. Reboot:            sudo reboot"
echo "  3. After reboot:      cd $KIT_DIR && docker compose up -d --build"
echo "  4. Bring your data:   ./import-data.sh   (or create an admin: docker compose exec app python manage.py createsuperuser)"
