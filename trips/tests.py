from datetime import timedelta
from concurrent.futures import ThreadPoolExecutor
from threading import Barrier
from unittest import skipUnless

from django.contrib.auth import get_user_model
from django.contrib.auth.models import Group
from django.db import close_old_connections, connection, connections
from django.test import TestCase, TransactionTestCase, override_settings, Client
from django.urls import reverse
from django.utils import timezone
from rest_framework.test import APIClient
from rest_framework.exceptions import ValidationError, PermissionDenied

from accounts.models import DriverApproval
from core.models import ServiceStatus
from network.models import Node, Edge
from . import services
from .models import (
    Trip,
    CarpoolRequest,
    DriverOffer,
    BookingEvent,
    BookingNotice,
    TripReport,
)


def scenario():
    User = get_user_model()
    driver_group, _ = Group.objects.get_or_create(name="Drivers")
    passenger_group, _ = Group.objects.get_or_create(name="Passengers")
    driver = User.objects.create_user(
        username="driver", password="not-a-real-password-01"
    )
    other_driver = User.objects.create_user(
        username="other-driver", password="not-a-real-password-01"
    )
    p1 = User.objects.create_user(
        username="passenger1", password="not-a-real-password-02"
    )
    p2 = User.objects.create_user(
        username="passenger2", password="not-a-real-password-03"
    )
    driver.groups.add(driver_group)
    other_driver.groups.add(driver_group)
    p1.groups.add(passenger_group)
    p2.groups.add(passenger_group)
    a, b, c, d = [
        Node.objects.create(name=name)
        for name in ["Gate", "Market", "Station", "Library"]
    ]
    for source, destination in [(a, b), (b, c), (b, d), (d, c)]:
        Edge.objects.create(source=source, destination=destination)
    return driver, other_driver, p1, p2, a, b, c, d


class BookingMixin:
    def build(self, seats=2):
        return services.publish_trip(
            self.driver,
            start_node=self.a,
            end_node=self.c,
            departure_time=timezone.now() + timedelta(minutes=10),
            max_passengers=seats,
        )

    def request(self, user, trip, pickup=None, destination=None, when=None):
        return services.submit_request(
            user,
            pickup_node=pickup or self.b,
            destination_node=destination or self.c,
            requested_departure=when or trip.departure_time,
        )

    def offer(self, trip, request):
        return services.make_offer(self.driver, trip.pk, request.pk)


@override_settings(CARPOOL_REQUIRE_DRIVER_APPROVAL=False)
class BookingTests(BookingMixin, TestCase):
    @classmethod
    def setUpTestData(cls):
        cls.driver, cls.other_driver, cls.p1, cls.p2, cls.a, cls.b, cls.c, cls.d = (
            scenario()
        )

    def test_end_to_end_detour_and_completion(self):
        trip = self.build()
        ride = self.request(self.p1, trip, destination=self.d)
        offer = self.offer(trip, ride)
        self.assertEqual(offer.detour_distance, 1)
        self.assertEqual(
            offer.proposed_route, [self.a.pk, self.b.pk, self.d.pk, self.c.pk]
        )
        services.confirm_offer(self.p1, ride.pk, offer.pk)
        self.assertEqual(services.route_ids(trip), offer.proposed_route)
        self.assertEqual(trip.seats_remaining, 1)
        services.start_trip(self.driver, trip.pk)
        with self.assertRaises(ValidationError):
            services.advance_trip(self.driver, trip.pk, self.c.pk)
        for stop in (self.b, self.d, self.c):
            services.advance_trip(self.driver, trip.pk, stop.pk)
        ride.refresh_from_db()
        trip.refresh_from_db()
        self.assertEqual(trip.status, "completed")
        self.assertEqual(ride.status, "completed")
        self.assertEqual(trip.route_nodes.filter(visited=False).count(), 0)

    def test_last_seat_cannot_be_overbooked(self):
        trip = self.build(seats=1)
        first, second = self.request(self.p1, trip), self.request(self.p2, trip)
        first_offer, second_offer = self.offer(trip, first), self.offer(trip, second)
        services.confirm_offer(self.p1, first.pk, first_offer.pk)
        with self.assertRaises(ValidationError):
            services.confirm_offer(self.p2, second.pk, second_offer.pk)
        self.assertEqual(trip.seats_remaining, 0)
        second_offer.refresh_from_db()
        self.assertEqual(second_offer.status, "rejected")

    def test_confirmation_and_offer_retries_idempotent(self):
        trip = self.build()
        request = self.request(self.p1, trip)
        offer = self.offer(trip, request)
        self.assertEqual(self.offer(trip, request).pk, offer.pk)
        services.confirm_offer(self.p1, request.pk, offer.pk)
        services.confirm_offer(self.p1, request.pk, offer.pk)
        self.assertEqual(trip.driver_offers.filter(status="confirmed").count(), 1)

    def test_route_change_rejects_other_pending_quotes(self):
        trip = self.build()
        first = self.request(self.p1, trip, destination=self.d)
        second = self.request(self.p2, trip)
        first_offer, second_offer = self.offer(trip, first), self.offer(trip, second)
        services.confirm_offer(self.p1, first.pk, first_offer.pk)
        second_offer.refresh_from_db()
        self.assertEqual(second_offer.status, "rejected")
        replacement = self.offer(trip, second)
        self.assertNotEqual(replacement.pk, second_offer.pk)
        with self.assertRaises(ValidationError):
            services.confirm_offer(self.p2, second.pk, second_offer.pk)
        services.confirm_offer(self.p2, second.pk, replacement.pk)
        self.assertEqual(trip.seats_remaining, 0)

    def test_cancellation_releases_reserved_seat(self):
        trip = self.build(seats=1)
        ride = self.request(self.p1, trip)
        offer = self.offer(trip, ride)
        services.confirm_offer(self.p1, ride.pk, offer.pk)
        services.cancel_request(self.p1, ride.pk)
        self.assertEqual(trip.seats_remaining, 1)
        ride.refresh_from_db()
        self.assertEqual(ride.status, "cancelled")

    def test_driver_cancellation_notifies_booking_state(self):
        trip = self.build()
        ride = self.request(self.p1, trip)
        offer = self.offer(trip, ride)
        services.confirm_offer(self.p1, ride.pk, offer.pk)
        services.cancel_trip(self.driver, trip.pk)
        trip.refresh_from_db()
        ride.refresh_from_db()
        self.assertEqual((trip.status, ride.status), ("cancelled", "cancelled"))

    def test_service_suspension_blocks_new_bookings_but_allows_cancel(self):
        trip = self.build()
        ride = self.request(self.p1, trip)
        service = ServiceStatus.get_status()
        service.is_active = False
        service.save()
        with self.assertRaises(ValidationError):
            self.offer(trip, ride)
        services.cancel_trip(self.driver, trip.pk)

    def test_matching_rejects_departure_outside_time_window(self):
        trip = self.build()
        ride = self.request(
            self.p1, trip, when=trip.departure_time + timedelta(hours=2)
        )
        self.assertEqual(services.incoming_requests(trip), [])
        with self.assertRaises(ValidationError):
            self.offer(trip, ride)

    def test_duplicate_request_rejected(self):
        trip = self.build()
        self.request(self.p1, trip)
        with self.assertRaises(ValidationError):
            self.request(self.p1, trip)

    def test_bad_publish_and_role_validation(self):
        future = timezone.now() + timedelta(hours=1)
        for start, end, seats in [
            (self.a, self.a, 2),
            (self.c, self.a, 2),
            (self.a, self.c, 0),
        ]:
            with self.assertRaises(ValidationError):
                services.publish_trip(
                    self.driver,
                    start_node=start,
                    end_node=end,
                    departure_time=future,
                    max_passengers=seats,
                )
        with self.assertRaises(PermissionDenied):
            services.publish_trip(
                self.p1,
                start_node=self.a,
                end_node=self.c,
                departure_time=future,
                max_passengers=2,
            )
        with self.assertRaises(ValidationError):
            services.publish_trip(
                self.driver,
                start_node=self.a,
                end_node=self.c,
                departure_time=timezone.now() - timedelta(minutes=2),
                max_passengers=2,
            )

    @override_settings(CARPOOL_REQUIRE_DRIVER_APPROVAL=True)
    def test_production_driver_approval(self):
        with self.assertRaises(PermissionDenied):
            self.build()
        DriverApproval.objects.create(
            driver=self.driver,
            approved=True,
            vehicle_description="Test car",
            registration_mark="TEST-01",
        )
        self.build()

    def test_api_role_and_owner_permissions(self):
        trip = self.build()
        ride = self.request(self.p1, trip)
        offer = self.offer(trip, ride)
        client = APIClient()
        client.force_authenticate(self.p2)
        self.assertEqual(
            client.post(
                reverse("confirm_offer", args=[ride.pk, offer.pk]), {}
            ).status_code,
            404,
        )
        self.assertEqual(client.post(reverse("publish_trip"), {}).status_code, 403)
        client.force_authenticate(self.other_driver)
        self.assertEqual(
            client.post(reverse("cancel_trip", args=[trip.pk]), {}).status_code, 404
        )
        self.assertEqual(client.post(reverse("submit_request"), {}).status_code, 403)

    def test_api_progress_uses_validated_node(self):
        trip = self.build()
        client = APIClient()
        client.force_authenticate(self.driver)
        response = client.post(
            reverse("update_current_node", args=[trip.pk]),
            {"node_id": self.b.pk},
            format="json",
        )
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.data["current_node"], self.b.pk)

    def test_browser_dashboard_and_full_post_workflow(self):
        trip = self.build()
        client = Client()
        client.force_login(self.p1)
        self.assertContains(client.get(reverse("passenger_dashboard")), "Gate")
        self.assertContains(client.get(reverse("request_ride")), "Request a ride")
        response = client.post(
            reverse("request_ride"),
            {
                "pickup_node": self.b.pk,
                "destination_node": self.c.pk,
                "requested_departure": timezone.localtime(trip.departure_time).strftime(
                    "%Y-%m-%dT%H:%M"
                ),
            },
            follow=True,
        )
        self.assertContains(response, "Request published")
        ride = CarpoolRequest.objects.get(passenger=self.p1)
        client.force_login(self.driver)
        self.assertContains(
            client.get(reverse("web_trip_detail", args=[trip.pk])), "Matching requests"
        )
        response = client.post(
            reverse("web_offer", args=[trip.pk, ride.pk]), follow=True
        )
        self.assertContains(response, "Offer sent")
        offer = ride.offers.get()
        client.force_login(self.p1)
        response = client.post(
            reverse("web_confirm", args=[ride.pk, offer.pk]), follow=True
        )
        self.assertContains(response, "Booking confirmed")
        self.assertContains(response, "Confirmed")

    def test_notices_and_audit_events_are_transactional_and_private(self):
        trip = self.build()
        ride = self.request(self.p1, trip)
        offer = self.offer(trip, ride)
        self.assertEqual(
            BookingNotice.objects.filter(recipient=self.p1, kind="offer_sent").count(),
            1,
        )
        self.offer(trip, ride)
        self.assertEqual(
            BookingNotice.objects.filter(recipient=self.p1, kind="offer_sent").count(),
            1,
        )
        services.confirm_offer(self.p1, ride.pk, offer.pk)
        services.confirm_offer(self.p1, ride.pk, offer.pk)
        self.assertEqual(
            BookingEvent.objects.filter(trip=trip, kind="offer_confirmed").count(), 1
        )
        self.assertEqual(
            BookingNotice.objects.filter(
                recipient=self.driver, kind="offer_confirmed"
            ).count(),
            1,
        )
        self.client.force_login(self.p2)
        self.assertNotContains(
            self.client.get(reverse("notices")), "You received an offer"
        )
        self.client.force_login(self.p1)
        self.assertContains(
            self.client.get(reverse("notices")), "You received an offer"
        )
        self.assertEqual(self.client.get(reverse("mark_notices_read")).status_code, 405)
        self.client.post(reverse("mark_notices_read"))
        self.assertFalse(
            BookingNotice.objects.filter(
                recipient=self.p1, read_at__isnull=True
            ).exists()
        )
        self.assertTrue(
            BookingNotice.objects.filter(
                recipient=self.driver, read_at__isnull=True
            ).exists()
        )

    def test_support_reports_only_available_to_trip_participants(self):
        trip = self.build()
        ride = self.request(self.p1, trip)
        offer = self.offer(trip, ride)
        self.client.force_login(self.p1)
        url = reverse("report_trip", args=[trip.pk])
        self.assertEqual(self.client.get(url).status_code, 404)
        services.confirm_offer(self.p1, ride.pk, offer.pk)
        self.assertContains(self.client.get(reverse("support")), "Report issue")
        self.assertContains(
            self.client.post(
                url,
                {"category": "route", "description": "Pickup location was unclear."},
                follow=True,
            ),
            "Report submitted",
        )
        self.assertEqual(
            TripReport.objects.filter(reporter=self.p1, trip=trip).count(), 1
        )
        self.assertContains(
            self.client.post(
                url, {"category": "route", "description": "Duplicate report"}
            ),
            "already open",
        )
        self.client.force_login(self.p2)
        self.assertEqual(self.client.get(url).status_code, 404)
        self.assertNotContains(
            self.client.get(reverse("support")), "Trip #" + str(trip.pk)
        )

    def test_web_mutations_require_post_and_csrf(self):
        trip = self.build()
        client = Client(enforce_csrf_checks=True)
        client.force_login(self.driver)
        url = reverse("web_cancel_trip", args=[trip.pk])
        self.assertEqual(client.get(url).status_code, 405)
        self.assertEqual(client.post(url).status_code, 403)


@override_settings(CARPOOL_REQUIRE_DRIVER_APPROVAL=False)
@skipUnless(
    connection.vendor == "postgresql", "Concurrency requires PostgreSQL row locking"
)
class ConcurrentBookingTests(BookingMixin, TransactionTestCase):
    def setUp(self):
        (
            self.driver,
            self.other_driver,
            self.p1,
            self.p2,
            self.a,
            self.b,
            self.c,
            self.d,
        ) = scenario()

    def test_two_concurrent_confirmations_last_seat(self):
        trip = self.build(seats=1)
        first, second = self.request(self.p1, trip), self.request(self.p2, trip)
        o1, o2 = self.offer(trip, first), self.offer(trip, second)
        barrier = Barrier(2)

        def confirm(user, req, offer):
            close_old_connections()
            try:
                barrier.wait(timeout=10)
                services.confirm_offer(user, req.pk, offer.pk)
                return "confirmed"
            except ValidationError:
                return "rejected"
            finally:
                connections.close_all()

        with ThreadPoolExecutor(max_workers=2) as pool:
            f1 = pool.submit(confirm, self.p1, first, o1)
            f2 = pool.submit(confirm, self.p2, second, o2)
            self.assertCountEqual(
                [f1.result(timeout=20), f2.result(timeout=20)],
                ["confirmed", "rejected"],
            )
        self.assertEqual(
            DriverOffer.objects.filter(trip=trip, status="confirmed").count(), 1
        )

    def race(self, *actions):
        barrier = Barrier(len(actions))

        def invoke(fn):
            close_old_connections()
            try:
                barrier.wait(timeout=10)
                fn()
                return True
            except ValidationError:
                return False
            finally:
                connections.close_all()

        with ThreadPoolExecutor(max_workers=len(actions)) as pool:
            jobs = [pool.submit(invoke, fn) for fn in actions]
            return [job.result(timeout=20) for job in jobs]

    def test_two_drivers_one_request(self):
        trip = self.build()
        second = services.publish_trip(
            self.other_driver,
            start_node=self.a,
            end_node=self.c,
            departure_time=trip.departure_time,
            max_passengers=2,
        )
        req = self.request(self.p1, trip)
        first_offer = self.offer(trip, req)
        second_offer = services.make_offer(self.other_driver, second.pk, req.pk)
        results = self.race(
            lambda: services.confirm_offer(self.p1, req.pk, first_offer.pk),
            lambda: services.confirm_offer(self.p1, req.pk, second_offer.pk),
        )
        self.assertCountEqual(results, [True, False])
        self.assertEqual(req.offers.filter(status="confirmed").count(), 1)

    def test_trip_cancellation_races_confirmation(self):
        trip = self.build()
        ride = self.request(self.p1, trip)
        offer = self.offer(trip, ride)
        self.race(
            lambda: services.confirm_offer(self.p1, ride.pk, offer.pk),
            lambda: services.cancel_trip(self.driver, trip.pk),
        )
        ride.refresh_from_db()
        trip.refresh_from_db()
        self.assertEqual(trip.status, "cancelled")
        self.assertNotEqual(ride.status, "confirmed")
        self.assertFalse(trip.driver_offers.filter(status="confirmed").exists())

    def test_single_driver_cannot_start_two_trips_simultaneously(self):
        Edge.objects.update(travel_seconds=60, distance_m=100)
        trip = self.build()
        second = services.publish_trip(
            self.driver,
            start_node=self.a,
            end_node=self.c,
            departure_time=trip.departure_time + timedelta(minutes=3),
            max_passengers=1,
        )
        results = self.race(
            lambda: services.start_trip(self.driver, trip.pk),
            lambda: services.start_trip(self.driver, second.pk),
        )
        self.assertCountEqual(results, [True, False])
        self.assertEqual(
            Trip.objects.filter(driver=self.driver, status="in_progress").count(), 1
        )
