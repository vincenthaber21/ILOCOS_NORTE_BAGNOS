"""Daily backup of MySQL (or SQLite) + media into selfhost/backups. Keeps 14 days.

Safe to run while the server is running.
Run manually:  python selfhost\\windows\\backup.py
"""
from __future__ import annotations

import os
import shutil
import sqlite3
import subprocess
import time
from datetime import datetime
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
BACKUPS = ROOT / 'selfhost' / 'backups'
KEEP_DAYS = 14
ENV_FILE = ROOT / 'selfhost' / '.env'


def load_env() -> dict[str, str]:
    cfg: dict[str, str] = {}
    if not ENV_FILE.is_file():
        return cfg
    for line in ENV_FILE.read_text(encoding='utf-8').splitlines():
        line = line.strip()
        if not line or line.startswith('#') or '=' not in line:
            continue
        key, _, value = line.partition('=')
        cfg[key.strip()] = value.strip().strip('"').strip("'")
    return cfg


def find_mysqldump(cfg: dict[str, str]) -> str | None:
    candidates = [
        cfg.get('MYSQLDUMP_PATH', ''),
        os.environ.get('MYSQLDUMP_PATH', ''),
        r'C:\Program Files\MariaDB 12.2\bin\mysqldump.exe',
        r'C:\Program Files\MariaDB 11.4\bin\mysqldump.exe',
        r'C:\xampp\mysql\bin\mysqldump.exe',
        shutil.which('mysqldump') or '',
    ]
    for path in candidates:
        if path and Path(path).is_file():
            return path
    return None


def backup_mysql(cfg: dict[str, str], stamp: str) -> Path:
    dump = find_mysqldump(cfg)
    if not dump:
        raise SystemExit('mysqldump.exe not found. Set MYSQLDUMP_PATH in selfhost/.env')

    # Match coop_kiosk.settings defaults unless DATABASE_URL / overrides are set.
    host = cfg.get('MYSQL_HOST', os.environ.get('MYSQL_HOST', '127.0.0.1'))
    port = cfg.get('MYSQL_PORT', os.environ.get('MYSQL_PORT', '3307'))
    user = cfg.get('MYSQL_USER', os.environ.get('MYSQL_USER', 'root'))
    password = cfg.get('MYSQL_PASSWORD', os.environ.get('MYSQL_PASSWORD', 'root'))
    database = cfg.get('MYSQL_DATABASE', os.environ.get('MYSQL_DATABASE', 'backup_data_1'))

    out = BACKUPS / f'db_{stamp}.sql'
    env = os.environ.copy()
    # Avoid putting the password on the command line when possible
    env['MYSQL_PWD'] = password
    cmd = [
        dump,
        f'--host={host}',
        f'--port={port}',
        f'--user={user}',
        '--single-transaction',
        '--routines',
        '--triggers',
        '--databases',
        database,
    ]
    with out.open('wb') as fh:
        proc = subprocess.run(cmd, stdout=fh, stderr=subprocess.PIPE, env=env)
    if proc.returncode != 0:
        err = proc.stderr.decode('utf-8', errors='replace')
        out.unlink(missing_ok=True)
        raise SystemExit(f'mysqldump failed: {err}')
    return out


def backup_sqlite(stamp: str) -> Path:
    src_path = ROOT / 'db.sqlite3'
    if not src_path.is_file():
        raise SystemExit(f'SQLite database not found: {src_path}')
    out = BACKUPS / f'db_{stamp}.sqlite3'
    src = sqlite3.connect(str(src_path))
    dst = sqlite3.connect(str(out))
    with dst:
        src.backup(dst)
    src.close()
    dst.close()
    return out


def main() -> None:
    BACKUPS.mkdir(parents=True, exist_ok=True)
    stamp = datetime.now().strftime('%Y-%m-%d_%H%M')
    cfg = load_env()

    use_sqlite = (
        cfg.get('USE_SQLITE', '').lower() == 'true'
        or os.environ.get('USE_SQLITE', '').lower() == 'true'
    )
    if use_sqlite:
        db_out = backup_sqlite(stamp)
    else:
        db_out = backup_mysql(cfg, stamp)

    media = ROOT / 'media'
    media_out = None
    if media.is_dir() and any(media.iterdir()):
        media_out = shutil.make_archive(
            str(BACKUPS / f'media_{stamp}'), 'zip', root_dir=ROOT, base_dir='media'
        )

    cutoff = time.time() - KEEP_DAYS * 86400
    patterns = ('db_*.sql', 'db_*.sqlite3', 'media_*.zip')
    for pattern in patterns:
        for f in BACKUPS.glob(pattern):
            if f.stat().st_mtime < cutoff:
                f.unlink()

    extra = f' + {Path(media_out).name}' if media_out else ''
    print(f'{datetime.now():%Y-%m-%d %H:%M} Backup saved: {db_out.name}{extra}')


if __name__ == '__main__':
    main()
