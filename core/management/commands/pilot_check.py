"""Read-only preflight. Passing does not authorize opening a service."""

from datetime import timedelta

from allauth.account.models import EmailAddress
from django.conf import settings
from django.contrib.auth.models import User
from django.core.cache import cache
from django.core.management.base import BaseCommand, CommandError
from django.db import connection
from django.db.models import Exists, OuterRef, Q
from django.utils import timezone
from django_otp.plugins.otp_totp.models import TOTPDevice

from network.models import Edge
from trips.models import Trip, TripReport


def blockers():
    if (
        settings.DEBUG
        or settings.CARPOOL_OPEN_REGISTRATION
        or not settings.CARPOOL_REQUIRE_DRIVER_APPROVAL
        or not settings.CARPOOL_REQUIRE_VERIFIED_MEMBER
        or not settings.CARPOOL_REVIEWED_ROADS
    ):
        yield "Use closed-registration production settings with driver and road reviews."
    if connection.vendor != "postgresql" or connection.settings_dict["OPTIONS"].get(
        "sslmode"
    ) not in ("verify-full",):
        yield "Configure PostgreSQL with server identity verification (verify-full)."
    if not settings.CACHES["default"]["BACKEND"].endswith(".RedisCache"):
        yield "Configure the shared Redis cache."
    if (
        not settings.EMAIL_HOST
        or settings.EMAIL_HOST.endswith(".invalid")
        or settings.DEFAULT_FROM_EMAIL.endswith(("@localhost", ".invalid"))
    ):
        yield "Set real SMTP and sender settings and test delivery separately."
    if not settings.SUPPORT_EMAIL or settings.SUPPORT_EMAIL.endswith(
        (".invalid", "@localhost")
    ):
        yield "Supply a monitored CARPOOL_SUPPORT_EMAIL."
    if settings.PAYMENT_TEST:
        yield "Remove sandbox checkout credentials before carrying passengers."
    last = cache.get("carpool:last-processing")
    if not last or last < timezone.now() - timedelta(minutes=3):
        yield "No process_trips heartbeat within three minutes."
    staff = User.objects.filter(is_active=True, is_staff=True)
    if (
        not staff.exists()
        or staff.exclude(
            pk__in=TOTPDevice.objects.filter(confirmed=True).values("user_id")
        ).exists()
    ):
        yield "Enroll an authenticator for every active staff member."
    members = User.objects.filter(is_active=True, is_staff=False)
    verified = EmailAddress.objects.filter(
        user_id=OuterRef("pk"), verified=True, email__iexact=OuterRef("email")
    )
    if members.exclude(Exists(verified)).exists():
        yield "Review or deactivate active members without a matching verified email."
    if members.filter(username__in=["demo-driver", "demo-passenger"]).exists():
        yield "Remove demo data from the release database."
    if not members.filter(Exists(verified), groups__name="Passengers").exists():
        yield "Onboard a verified passenger."
    if (
        not members.filter(
            Exists(verified),
            groups__name="Drivers",
            driver_approval__approved=True,
            driver_approval__reviewed_by__isnull=False,
        )
        .exclude(driver_approval__vehicle_description="")
        .exclude(driver_approval__registration_mark="")
        .exists()
    ):
        yield "Onboard a verified driver with a reviewed vehicle and reviewer."
    roads = Edge.objects.filter(reviewed=True)
    if (
        not roads.exists()
        or roads.filter(
            Q(travel_seconds__isnull=True)
            | Q(distance_m__isnull=True)
            | Q(travel_seconds=0)
            | Q(distance_m=0)
            | Q(source__latitude=None)
            | Q(source__longitude=None)
            | Q(destination__latitude=None)
            | Q(destination__longitude=None)
        ).exists()
    ):
        yield "Supply reviewed roads with metres, seconds and both stop coordinates."
    if (
        Trip.objects.filter(status__in=["active", "in_progress"])
        .filter(Q(departure_time=None) | Q(duration_seconds=None) | Q(distance_m=None))
        .exists()
    ):
        yield "Resolve legacy or unmeasured open trips."
    if TripReport.objects.filter(category="safety").exclude(status="resolved").exists():
        yield "Review outstanding safety reports before opening."


class Command(BaseCommand):
    help = "Check configuration, onboarding, reviewed roads and scheduler readiness without opening bookings."

    def handle(self, **options):
        failures = list(blockers())
        if failures:
            raise CommandError("Pilot checks failed:\n- " + "\n- ".join(failures))
        self.stdout.write(
            "Automated checks passed. Operator review and field testing are still required."
        )
