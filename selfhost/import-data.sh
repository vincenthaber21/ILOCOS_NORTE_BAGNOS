#!/usr/bin/env bash
# One-time import of your existing data into the server:
#   - selfhost/data.json  (made on your Windows PC by package.ps1, from db.sqlite3)
#   - ../media/           (uploaded ID photos)
# Run AFTER `docker compose up -d --build`, on a fresh database.
set -euo pipefail
cd "$(dirname "$0")"

if [[ -f data.json ]]; then
  echo "==> Loading data.json into PostgreSQL"
  docker compose cp data.json app:/tmp/data.json
  docker compose exec -T app python manage.py loaddata /tmp/data.json
  docker compose exec -T -u root app rm -f /tmp/data.json
else
  echo "No data.json found, skipping database import."
fi

if [[ -d ../media ]]; then
  echo "==> Copying uploaded files (../media) into the media volume"
  docker compose cp ../media/. app:/data/media/
  docker compose exec -T -u root app chown -R app:app /data/media
else
  echo "No ../media folder found, skipping file import."
fi

echo "Done. You can now delete data.json (it contains personal data):  rm data.json"
