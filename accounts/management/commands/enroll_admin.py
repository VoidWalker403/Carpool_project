from base64 import b32encode
from getpass import getpass
import sys
from django.contrib.auth.models import User
from django.core.management.base import BaseCommand, CommandError
from django_otp.plugins.otp_totp.models import TOTPDevice


class Command(BaseCommand):
    help = "Enroll a staff authenticator from a private interactive console."

    def add_arguments(self, parser):
        parser.add_argument("username")

    def handle(self, username, **options):
        if not sys.stdin.isatty() or not sys.stdout.isatty():
            raise CommandError(
                "Use an interactive private terminal with logging disabled."
            )
        user = User.objects.filter(
            username=username, is_staff=True, is_active=True
        ).first()
        if not user or TOTPDevice.objects.filter(user=user, confirmed=True).exists():
            raise CommandError(
                "An active staff account without an enrolled device is required."
            )
        device = TOTPDevice(user=user, name="Operator", confirmed=False)
        self.stdout.write(
            "Enter this setup key in your authenticator (time based, 6 digits)."
        )
        self.stdout.write(b32encode(device.bin_key).decode("ascii"))
        if not device.verify_token(getpass("Current code: ")):
            if device.pk:
                device.delete()
            raise CommandError("Enrollment cancelled. Code did not match.")
        device.confirmed = True
        device.save()
        self.stdout.write("Device enrolled. Use the next code to sign in.")
