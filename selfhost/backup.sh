#!/usr/bin/env bash
# Backs up the PostgreSQL database and uploaded files (ID photos) to backups/.
# Keeps the last 14 days.
set -euo pipefail
cd "$(dirname "$0")"
set -a; source .env; set +a
mkdir -p backups
STAMP="$(date +%F_%H%M)"
docker compose exec -T db pg_dump -U "$POSTGRES_USER" "$POSTGRES_DB" | gzip > "backups/db_$STAMP.sql.gz"
docker compose exec -T app tar -czf - -C /data media > "backups/media_$STAMP.tar.gz"
find backups -name 'db_*.sql.gz' -mtime +14 -delete
find backups -name 'media_*.tar.gz' -mtime +14 -delete
echo "$(date) Backup saved: backups/db_$STAMP.sql.gz + backups/media_$STAMP.tar.gz"
