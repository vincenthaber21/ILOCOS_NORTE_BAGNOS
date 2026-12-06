"""
Default runserver to 0.0.0.0 so phones on the LAN can reach the API.

Plain `python manage.py runserver` previously bound to 127.0.0.1 only.
Override the bind address with an explicit host if needed, e.g.:
  python manage.py runserver 127.0.0.1:8000
"""
from django.core.management.commands.runserver import Command as BaseRunserverCommand


class Command(BaseRunserverCommand):
    default_addr = '0.0.0.0'
