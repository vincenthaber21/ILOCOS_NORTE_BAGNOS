# Alumni Work Tracker (Django) production image.
# Built from the project root: docker-compose.yml sets context: .. and dockerfile: selfhost/Dockerfile
FROM python:3.12-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1 \
    PIP_DISABLE_PIP_VERSION_CHECK=1

WORKDIR /app

COPY requirements.txt .
RUN pip install -r requirements.txt

COPY . .

# Collect static files at build time (served by WhiteNoise)
RUN DJANGO_DEBUG=0 python manage.py collectstatic --noinput

# Non-root user; /data/media holds uploads (mounted as a Docker volume)
RUN useradd --create-home --uid 1000 app \
 && mkdir -p /data/media \
 && chown -R app:app /data /app \
 && chmod +x selfhost/docker-entrypoint.sh
USER app

EXPOSE 8000
ENTRYPOINT ["selfhost/docker-entrypoint.sh"]
CMD ["gunicorn", "alumni_tracker.wsgi:application", \
     "--bind", "0.0.0.0:8000", "--workers", "3", "--timeout", "60", \
     "--access-logfile", "-", "--error-logfile", "-"]
