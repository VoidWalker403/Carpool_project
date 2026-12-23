"""Bounded periodic processing. Run every minute from one scheduler."""

from datetime import timedelta

from allauth.account.models import EmailAddress
from django.conf import settings
from django.core.mail import send_mail
from django.core.cache import cache
from django.core.management.base import BaseCommand
from django.db import connection, transaction
from django.db.models import Q
from django.utils import timezone

from trips.models import (
    BookingEvent,
    BookingNotice,
    CarpoolRequest,
    Conversation,
    DriverOffer,
    Trip,
    TripShare,
    TripReport,
)
from trips.services import WINDOW, cancel_trip


@transaction.atomic
def deliver(pk):
    # Lock only a notice. Other workers skip a row while it is in delivery.
    now = timezone.now()
    n = (
        BookingNotice.objects.select_for_update(
            skip_locked=connection.features.has_select_for_update_skip_locked
        )
        .filter(pk=pk, email_sent=None, email_attempts__lt=5)
        .first()
    )
    if not n or (n.retry_at and n.retry_at > now):
        return False
    member = n.recipient
    if not member.is_active or not getattr(
        getattr(member, "preferences", None), "email_updates", False
    ):
        return False
    if not EmailAddress.objects.filter(
        user=member, verified=True, email__iexact=member.email
    ).exists():
        return False
    n.email_attempts += 1
    try:
        sent = send_mail(
            "Carpool booking update",
            n.message + "\n\n" + settings.PUBLIC_ORIGIN + "/updates/",
            settings.DEFAULT_FROM_EMAIL,
            [member.email],
        )
    except OSError:
        sent = 0
    if sent:
        n.email_sent = now
    else:
        n.retry_at = now + timedelta(minutes=2**n.email_attempts)
    n.save()
    return bool(sent)


def safety_queue(now):
    return TripReport.objects.filter(
        category="safety", status="open", alert_sent=None, alert_attempts__lt=5
    ).filter(Q(alert_retry_at=None) | Q(alert_retry_at__lte=now))


@transaction.atomic
def alert_support(pk):
    now = timezone.now()
    report = (
        safety_queue(now)
        .select_for_update(
            skip_locked=connection.features.has_select_for_update_skip_locked
        )
        .filter(pk=pk)
        .first()
    )
    if not report:
        return False
    report.alert_attempts += 1
    try:
        sent = send_mail(
            "Carpool safety report awaiting review",
            f"Review case #{report.pk} in the restricted operator queue.\n"
            + settings.PUBLIC_ORIGIN
            + "/operations/",
            settings.DEFAULT_FROM_EMAIL,
            [settings.SUPPORT_EMAIL],
        )
    except OSError:
        sent = 0
    if sent:
        report.alert_sent = now
        report.alert_retry_at = None
    else:
        report.alert_retry_at = now + timedelta(
            minutes=2 ** (report.alert_attempts - 1)
        )
    report.save(update_fields=["alert_attempts", "alert_sent", "alert_retry_at"])
    return bool(sent)


class Command(BaseCommand):
    help = "Expire missed departures and stale requests, send reminders and opted-in mail, and prune old chats."

    def handle(self, **options):
        now = timezone.now()
        expired = reminders = sent = 0
        if settings.EMAIL_HOST and settings.SUPPORT_EMAIL:
            for pk in list(
                safety_queue(now)
                .order_by("created_at", "pk")
                .values_list("pk", flat=True)[:30]
            ):
                sent += alert_support(pk)
        old = Trip.objects.filter(
            status="active", departure_time__lt=now - timedelta(hours=1)
        )
        for pk in list(old.values_list("pk", flat=True)[:200]):
            with transaction.atomic():
                trip = old.select_for_update().filter(pk=pk).first()
                if trip:
                    cancel_trip(trip.driver, trip.pk, system=True)
                    expired += 1
        with transaction.atomic():
            pending = CarpoolRequest.objects.filter(
                status="pending", requested_departure__lt=now - WINDOW
            )
            for req in pending.select_for_update().order_by("pk")[:200]:
                req.status = "cancelled"
                req.save(update_fields=["status"])
                req.offers.filter(status="pending").update(status="rejected")
                BookingEvent.objects.create(kind="request_expired", ride_request=req)
                BookingNotice.objects.create(
                    recipient_id=req.passenger_id,
                    kind="request_expired",
                    message=f"Request #{req.pk} expired without a booking.",
                )
                expired += 1
        due = DriverOffer.objects.filter(
            status="confirmed",
            reminder_sent=False,
            trip__status__in=["active", "in_progress"],
        ).filter(
            Q(pickup_eta__range=(now, now + timedelta(minutes=30)))
            | Q(
                pickup_eta=None,
                trip__departure_time__range=(now, now + timedelta(minutes=30)),
            )
        )
        for pk in list(due.values_list("pk", flat=True)[:200]):
            with transaction.atomic():
                offer = due.select_for_update(of=("self",)).filter(pk=pk).first()
                if not offer:
                    continue
                offer.reminder_sent = True
                offer.save(update_fields=["reminder_sent"])
                BookingNotice.objects.create(
                    recipient_id=offer.carpool_request.passenger_id,
                    kind="reminder",
                    message=f"Your pickup for trip #{offer.trip_id} is scheduled within 30 minutes. Check trip details.",
                )
                reminders += 1
        fresh = (
            BookingNotice.objects.filter(
                recipient__preferences__email_updates=True,
                recipient__is_active=True,
                email_sent=None,
                email_attempts__lt=5,
                created_at__gte=now - timedelta(hours=12),
            )
            .filter(Q(retry_at=None) | Q(retry_at__lte=now))
            .order_by("pk")
        )
        if settings.EMAIL_HOST:
            for pk in list(fresh.values_list("pk", flat=True)[:100]):
                sent += deliver(pk)
        TripShare.objects.filter(expires__lt=now).delete()
        Conversation.objects.filter(created_at__lt=now - timedelta(days=30)).exclude(
            offer__trip__reports__status__in=["open", "reviewing"]
        ).delete()
        cache.set("carpool:last-processing", timezone.now(), 300)
        self.stdout.write(f"Expired {expired}, reminders {reminders}, emails {sent}")
