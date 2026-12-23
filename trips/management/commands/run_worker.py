"""Run one managed replica or use an external one-minute scheduler instead."""

from time import monotonic, sleep

from django.conf import settings
from django.core.management import call_command
from django.core.management.base import BaseCommand, CommandError
from django.db import close_old_connections


class Command(BaseCommand):
    help = "Process trips once a minute and reconcile optional test payments every five minutes."

    def add_arguments(self, parser):
        parser.add_argument(
            "--once", action="store_true", help="Process one cycle, then exit."
        )

    def handle(self, once, **options):
        reconcile_at = 0
        while True:
            start = monotonic()
            call_command("process_trips", stdout=self.stdout, stderr=self.stderr)
            if settings.PAYMENT_TEST and start >= reconcile_at:
                reconcile_at = start + 300
                try:
                    call_command(
                        "reconcile_payments", stdout=self.stdout, stderr=self.stderr
                    )
                except CommandError as exc:
                    if once:
                        raise
                    self.stderr.write(str(exc))
            if once:
                return
            sleep(max(1, start + 60 - monotonic()))
            close_old_connections()
