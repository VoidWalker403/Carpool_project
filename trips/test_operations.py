from datetime import timedelta
from decimal import Decimal
from io import StringIO
from urllib.parse import urlsplit

from allauth.account.models import EmailAddress
from django.core import mail
from django.core.management import call_command
from django.test import TestCase, override_settings
from django.urls import reverse
from django.utils import timezone
from rest_framework.exceptions import PermissionDenied, ValidationError

from accounts.models import MemberPreferences
from network.models import Edge

from . import services
from .journey import share_url
from .models import BookingNotice, Trip, TripShare
from .tests import BookingMixin, scenario


@override_settings(
    CARPOOL_REQUIRE_DRIVER_APPROVAL=False,
    CARPOOL_REVIEWED_ROADS=True,
    CARPOOL_INR_PER_KM=Decimal("3.00"),
)
class OperationsTests(BookingMixin, TestCase):
    @classmethod
    def setUpTestData(cls):
        cls.driver, cls.other_driver, cls.p1, cls.p2, cls.a, cls.b, cls.c, cls.d = (
            scenario()
        )
        Edge.objects.update(distance_m=1200, travel_seconds=300, reviewed=True)

    def test_weighted_route_and_pricing(self):
        Edge.objects.create(
            source=self.a,
            destination=self.c,
            reviewed=True,
            travel_seconds=1000,
            distance_m=5100,
        )
        trip = self.build()
        self.assertEqual(services.route_ids(trip), [self.a.pk, self.b.pk, self.c.pk])
        self.assertEqual(trip.duration_seconds, 600)
        req = self.request(self.p1, trip)
        offer = self.offer(trip, req)
        self.assertEqual(offer.fare, Decimal("3.60"))
        self.assertEqual(offer.pickup_eta, trip.departure_time + timedelta(seconds=300))
        Edge.objects.filter(source=self.b, destination=self.c).update(distance_m=2600)
        with self.assertRaises(ValidationError):
            services.confirm_offer(self.p1, req.pk, offer.pk)

    def test_only_reviewed_edges(self):
        Edge.objects.update(reviewed=False)
        with self.assertRaises(ValidationError):
            self.build()

    def test_adjacent_segments_reuse_a_seat(self):
        trip = self.build(seats=1)
        r1 = self.request(self.p1, trip, self.a, self.b)
        r2 = self.request(self.p2, trip, self.b, self.c)
        o1 = self.offer(trip, r1)
        o2 = self.offer(trip, r2)
        services.confirm_offer(self.p1, r1.pk, o1.pk)
        self.client.force_login(self.p2)
        self.assertContains(
            self.client.get(
                reverse("passenger_dashboard"),
                {"origin": self.b.pk, "destination": self.c.pk},
            ),
            "1 seat left",
        )
        services.confirm_offer(self.p2, r2.pk, o2.pk)
        self.assertEqual(trip.driver_offers.filter(status="confirmed").count(), 2)
        self.assertEqual(trip.seats_remaining, 0)

    def test_weekly_batch_rolls_back(self):
        data = dict(
            start_node=self.a,
            end_node=self.c,
            max_passengers=2,
            departure_time=timezone.now() + timedelta(days=26),
            additional_weeks=1,
        )
        with self.assertRaises(ValidationError):
            services.schedule(self.driver, services.publish_trip, data)
        self.assertFalse(Trip.objects.exists())
        data.update(
            departure_time=timezone.now() + timedelta(days=1), additional_weeks=3
        )
        self.assertEqual(
            len(services.schedule(self.driver, services.publish_trip, data)), 4
        )

    def test_revoked_driver_cannot_start(self):
        trip = self.build()
        with override_settings(CARPOOL_REQUIRE_DRIVER_APPROVAL=True):
            with self.assertRaises(PermissionDenied):
                services.start_trip(self.driver, trip.pk)

    def confirmed(self):
        trip = self.build()
        req = self.request(self.p1, trip)
        offer = self.offer(trip, req)
        services.confirm_offer(self.p1, req.pk, offer.pk)
        return offer

    def test_chat_and_link_scope(self):
        offer = self.confirmed()
        chat = reverse("journey", args=[offer.pk])
        link = reverse("sharing", args=[offer.pk])
        self.client.force_login(self.p2)
        self.assertEqual(self.client.get(chat).status_code, 404)
        self.assertEqual(self.client.post(link, {"action": "share"}).status_code, 404)
        self.client.force_login(self.p1)
        self.client.post(chat, {"body": "Private pickup note."})
        self.client.force_login(self.driver)
        self.assertContains(self.client.get(chat), "Private pickup note.")
        self.client.post(link, {"action": "share"})
        public = urlsplit(share_url(TripShare.objects.get())).path
        self.client.logout()
        page = self.client.get(public)
        self.assertContains(page, "Market")
        self.assertNotContains(page, "passenger1")
        self.assertNotContains(page, "Private pickup note.")
        self.assertIn("no-store", page["Cache-Control"])
        self.client.force_login(self.driver)
        self.client.post(link, {"action": "revoke"})
        self.assertEqual(self.client.get(public).status_code, 404)
        self.client.post(link, {"action": "share"})
        new = urlsplit(share_url(TripShare.objects.get())).path
        services.cancel_trip(self.driver, offer.trip_id)
        self.assertEqual(self.client.get(new).status_code, 404)
        self.assertEqual(self.client.get(chat).status_code, 404)

    @override_settings(EMAIL_HOST="smtp.example.invalid")
    def test_notice_delivery_opt_in_and_expiry(self):
        offer = self.confirmed()
        self.p1.email = "verified@example.org"
        self.p1.save()
        EmailAddress.objects.create(user=self.p1, email=self.p1.email, verified=True)
        MemberPreferences.objects.create(user=self.p1, email_updates=True)
        for _ in range(2):
            call_command("process_trips", stdout=StringIO())
        self.assertEqual(BookingNotice.objects.filter(kind="reminder").count(), 1)
        self.assertEqual(len(mail.outbox), 2)
        self.assertEqual(mail.outbox[0].to, [self.p1.email])
        Trip.objects.update(departure_time=timezone.now() - timedelta(hours=2))
        call_command("process_trips", stdout=StringIO())
        offer.trip.refresh_from_db()
        self.assertEqual(offer.trip.status, "cancelled")

    def test_arrival_notice(self):
        offer = self.confirmed()
        services.advance_trip(self.driver, offer.trip_id, self.b.pk)
        self.assertTrue(
            BookingNotice.objects.filter(recipient=self.p1, kind="arrival").exists()
        )

    def test_report_review_notifies_only_the_reporter_once(self):
        from django.contrib import admin
        from .models import TripReport

        offer = self.confirmed()
        report = TripReport.objects.create(
            trip=offer.trip,
            reporter=self.p1,
            category="no_show",
            description="No vehicle at pickup.",
        )
        handler = admin.site._registry[TripReport]
        report.status = "reviewing"
        for _ in range(2):
            handler.save_model(None, report, None, True)
        update = BookingNotice.objects.get(kind="report_status")
        self.assertEqual(update.recipient_id, self.p1.pk)
        self.assertNotIn(report.description, update.message)

    def test_worker_heartbeat(self):
        from django.core.cache import cache

        cache.delete("carpool:last-processing")
        before = timezone.now()
        call_command("run_worker", once=True, stdout=StringIO())
        self.assertGreaterEqual(cache.get("carpool:last-processing"), before)

    def test_detour_cannot_overlap_drivers_next_departure(self):
        trip = self.build()
        req = self.request(self.p1, trip, self.b, self.d)
        offer = self.offer(trip, req)
        services.publish_trip(
            self.driver,
            start_node=self.a,
            end_node=self.c,
            departure_time=trip.departure_time + timedelta(minutes=11),
            max_passengers=1,
        )
        with self.assertRaisesRegex(ValidationError, "overlaps"):
            services.confirm_offer(self.p1, req.pk, offer.pk)
        self.assertEqual(services.route_ids(trip), [self.a.pk, self.b.pk, self.c.pk])
        req.refresh_from_db()
        self.assertEqual(req.status, "pending")

    def test_road_remeasurement_requires_review_before_start(self):
        trip = self.build()
        Edge.objects.filter(source=self.a, destination=self.b).update(
            travel_seconds=120
        )
        with self.assertRaisesRegex(ValidationError, "measurements"):
            services.start_trip(self.driver, trip.pk)

    @override_settings(
        EMAIL_HOST="smtp.example.invalid", SUPPORT_EMAIL="support@example.org"
    )
    def test_safety_case_takes_priority_and_alert_retries_privately(self):
        from unittest.mock import patch
        from .models import TripReport

        offer = self.confirmed()
        self.client.force_login(self.p1)
        url = reverse("report_trip", args=[offer.trip_id])
        for category in ("route", "safety"):
            self.assertEqual(
                self.client.post(
                    url,
                    {"category": category, "description": "Sensitive pickup concern."},
                ).status_code,
                302,
            )
        self.assertContains(
            self.client.post(url, {"category": "safety", "description": "Duplicate"}),
            "already open",
        )
        case = TripReport.objects.get(category="safety")
        self.assertContains(
            self.client.get(reverse("support")), "mailto:support@example.org"
        )
        with patch(
            "trips.management.commands.process_trips.send_mail",
            side_effect=OSError("offline"),
        ):
            call_command("process_trips", stdout=StringIO())
        case.refresh_from_db()
        self.assertEqual(case.alert_attempts, 1)
        self.assertIsNone(case.alert_sent)
        call_command("process_trips", stdout=StringIO())
        self.assertFalse(mail.outbox)
        case.alert_retry_at = timezone.now() - timedelta(minutes=1)
        case.save()
        for _ in range(2):
            call_command("process_trips", stdout=StringIO())
        self.assertEqual(len(mail.outbox), 1)
        alert = mail.outbox[0]
        self.assertEqual(alert.to, ["support@example.org"])
        self.assertIn(f"#{case.pk}", alert.body)
        for value in (case.description, self.p1.username, self.b.name):
            self.assertNotIn(value, alert.body)

    @override_settings(
        EMAIL_HOST="smtp.example.invalid", SUPPORT_EMAIL="support@example.org"
    )
    def test_resolved_safety_report_never_sends_late_alert(self):
        from .models import TripReport

        offer = self.confirmed()
        TripReport.objects.create(
            trip=offer.trip,
            reporter=self.p1,
            category="safety",
            description="Handled.",
            status="resolved",
        )
        call_command("process_trips", stdout=StringIO())
        self.assertFalse(mail.outbox)
