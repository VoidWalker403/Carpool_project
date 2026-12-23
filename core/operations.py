"""Restricted operational summary. Only counts and links to authorized admin forms."""

from datetime import timedelta

from django.conf import settings
from django.contrib import admin
from django.core.cache import cache
from django.core.exceptions import PermissionDenied
from django.db import DatabaseError, connection
from django.db.models import F, Sum
from django.http import JsonResponse
from django.shortcuts import render
from django.utils import timezone
from django.views.decorators.cache import never_cache
from redis.exceptions import RedisError

from accounts.models import DriverApproval, MemberPreferences
from network.models import Edge
from trips.models import BookingNotice, CarpoolRequest, Contribution, Trip, TripReport


@never_cache
def ready(request):
    try:
        with connection.cursor() as c:
            c.execute("SELECT 1")
            c.fetchone()
        cache.set("carpool:probe", "ok", 15)
        if cache.get("carpool:probe") != "ok":
            raise RuntimeError()
        Trip.objects.values_list("duration_seconds", flat=True).first()
        Contribution.objects.exists()
    except (DatabaseError, RedisError, RuntimeError, OSError):
        return JsonResponse({"ready": False}, status=503)
    return JsonResponse({"ready": True})


@admin.site.admin_view
def overview(request):
    if not request.user.has_perms(
        ("trips.view_trip", "trips.view_tripreport", "trips.view_contribution")
    ):
        raise PermissionDenied
    now = timezone.now()
    since = now - timedelta(days=30)
    trips = Trip.objects.filter(departure_time__range=(since, now))
    requests = CarpoolRequest.objects.filter(created_at__gte=since)
    with_offer = requests.filter(offers__isnull=False).distinct().count()
    accepted = requests.filter(confirmed_offer__isnull=False).count()
    finished = trips.filter(status="completed")
    distance = finished.aggregate(metres=Sum(F("distance_m") * F("max_passengers")))[
        "metres"
    ]
    travelled = CarpoolRequest.objects.filter(
        status="completed",
        confirmed_offer__trip__in=finished,
        confirmed_offer__trip__distance_m__isnull=False,
    ).aggregate(metres=Sum("confirmed_offer__leg_m"))["metres"]
    occupancy = (
        f"{100 * travelled / distance:.1f}%"
        if distance and travelled is not None
        else "–"
    )
    metrics = [
        ("Requests", requests.count()),
        ("Received offers", with_offer),
        ("Accepted a quote", accepted),
        ("Trips completed", finished.count()),
        ("Trips cancelled", trips.filter(status="cancelled").count()),
        ("Seat-distance used", occupancy),
    ]
    queue = [
        (
            "Open safety reports awaiting email delivery",
            TripReport.objects.filter(
                category="safety", status="open", alert_sent=None
            ).count(),
            "admin:trips_tripreport_changelist",
        ),
        (
            "Unresolved trip reports",
            TripReport.objects.exclude(status="resolved").count(),
            "admin:trips_tripreport_changelist",
        ),
        (
            "Vehicles awaiting review or suspended",
            DriverApproval.objects.filter(approved=False).count(),
            "admin:accounts_driverapproval_changelist",
        ),
        (
            "Closure requests",
            MemberPreferences.objects.filter(closure_requested__isnull=False).count(),
            "admin:accounts_memberpreferences_changelist",
        ),
        (
            "Test contributions needing review",
            Contribution.objects.filter(
                state__in=["new", "review", "refund_due", "refunding"]
            ).count(),
            "admin:trips_contribution_changelist",
        ),
        (
            "Unreviewed road links",
            Edge.objects.filter(reviewed=False).count(),
            "admin:network_edge_changelist",
        ),
    ]
    return render(
        request,
        "operations.html",
        {
            "metrics": metrics,
            "queue": queue,
            "failed": BookingNotice.objects.filter(
                email_attempts__gte=5, email_sent=None
            ).count(),
            "last_run": cache.get("carpool:last-processing"),
            "enabled": settings.PAYMENT_TEST,
        },
    )
