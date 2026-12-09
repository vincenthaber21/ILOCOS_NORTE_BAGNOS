#!/bin/sh
# Runs on every container start: apply database migrations, then start the web server.
set -e
python manage.py migrate --noinput
exec "$@"
