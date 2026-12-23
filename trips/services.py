"""Booking commands shared by HTML pages and JSON APIs.

Lock order: trip first, then request. All seat-changing operations are atomic.
PostgreSQL is required outside development because SQLite lacks row-level locks.
"""
from datetime import timedelta

from django.db import transaction
from django.contrib.auth import get_user_model
from django.conf import settings
from accounts.models import DriverApproval
from django.shortcuts import get_object_or_404
from django.utils import timezone
from rest_framework.exceptions import ValidationError, PermissionDenied

from core.models import ServiceStatus
from network.graph_utils import bfs, calculate_fare, get_adjacency_list, plan_passenger_route
from .models import Trip, TripRoute, CarpoolRequest, DriverOffer, BookingEvent, BookingNotice

WINDOW = timedelta(hours=1)
MAX_STOPS = 100
MAX_SEATS = 8


def record_event(user, kind, trip=None, ride_request=None, offer=None, notices=()):
    BookingEvent.objects.create(actor=user, kind=kind, trip=trip, ride_request=ride_request, offer=offer)
    BookingNotice.objects.bulk_create([BookingNotice(recipient_id=recipient, kind=kind, message=message) for recipient, message in notices])


def require_role(user, group):
    if not user.is_authenticated or not user.groups.filter(name=group).exists():
        raise PermissionDenied("This action requires the appropriate carpool role.")


def driver_approved(user):
    return not settings.CARPOOL_REQUIRE_DRIVER_APPROVAL or DriverApproval.objects.filter(driver=user, approved=True).exists()


def require_approved_driver(user):
    if not driver_approved(user):
        raise PermissionDenied("An operator must approve your driver account before you can offer rides.")


def check_service_active():
    if not ServiceStatus.get_status().is_active:
        raise ValidationError("New bookings are temporarily suspended. Existing trips can still be managed.")


def validate_future(value):
    if not value or value <= timezone.now():
        raise ValidationError("Select a future departure time.")
    if value > timezone.now() + timedelta(days=30):
        raise ValidationError("Departure must be within the next 30 days.")
    return value


def replace_route(trip, route):
    trip.route_nodes.all().delete()
    TripRoute.objects.bulk_create([
        TripRoute(trip=trip, node_id=node_id, order=i, visited=i == 0)
        for i, node_id in enumerate(route)
    ])


@transaction.atomic
def publish_trip(user, *, start_node, end_node, departure_time, max_passengers):
    require_role(user, "Drivers")
    require_approved_driver(user)
    check_service_active()
    validate_future(departure_time)
    if start_node == end_node:
        raise ValidationError("Origin and destination must differ.")
    if not 1 <= max_passengers <= MAX_SEATS:
        raise ValidationError("Choose 1–8 available passenger seats.")
    route = bfs(start_node.pk, end_node.pk)
    if not route or len(route) > MAX_STOPS:
        raise ValidationError("No supported directed route between those stops.")
    trip = Trip.objects.create(
        driver=user, start_node=start_node, end_node=end_node, current_node=start_node,
        departure_time=departure_time, max_passengers=max_passengers,
    )
    replace_route(trip, route)
    record_event(user, "trip_published", trip=trip)
    return trip


@transaction.atomic
def submit_request(user, *, pickup_node, destination_node, requested_departure):
    require_role(user, "Passengers")
    check_service_active()
    validate_future(requested_departure)
    if pickup_node == destination_node:
        raise ValidationError("Pickup and destination must differ.")
    if not bfs(pickup_node.pk, destination_node.pk):
        raise ValidationError("No directed route between those stops.")
    # Serialize duplicate requests from this account (including concurrent form submits).
    get_user_model().objects.select_for_update().get(pk=user.pk)
    if CarpoolRequest.objects.filter(
        passenger=user, pickup_node=pickup_node, destination_node=destination_node,
        requested_departure=requested_departure, status__in=["pending", "confirmed"],
    ).exists():
        raise ValidationError("You already have an open request for this journey.")
    ride_request = CarpoolRequest.objects.create(
        passenger=user, pickup_node=pickup_node, destination_node=destination_node,
        requested_departure=requested_departure,
    )
    record_event(user, "request_submitted", ride_request=ride_request)
    return ride_request


def route_ids(trip):
    return list(trip.route_nodes.order_by("order").values_list("node_id", flat=True))


def bookable(trip):
    return trip.status == "active" and trip.departure_time is not None and trip.departure_time > timezone.now()


def quote_plan(trip, ride_request, graph=None, route=None):
    if not bookable(trip) or ride_request.status != "pending" or ride_request.passenger_id == trip.driver_id:
        return None
    if not ride_request.requested_departure or abs(trip.departure_time - ride_request.requested_departure) > WINDOW:
        return None
    plan = plan_passenger_route(
        route if route is not None else route_ids(trip), ride_request.pickup_node_id,
        ride_request.destination_node_id, graph=graph,
    )
    if plan and len(plan[0]) <= MAX_STOPS:
        return plan
    return None


def incoming_requests(trip):
    if not bookable(trip) or trip.seats_remaining == 0:
        return []
    graph, route = get_adjacency_list(), route_ids(trip)
    candidates = CarpoolRequest.objects.filter(
        status="pending", requested_departure__range=(
            trip.departure_time-WINDOW, trip.departure_time+WINDOW),
    ).exclude(passenger_id=trip.driver_id).exclude(
        pk__in=DriverOffer.objects.filter(trip=trip, status="pending").values("carpool_request_id"),
    ).select_related("passenger", "pickup_node", "destination_node").order_by("requested_departure", "pk")[:200]
    results = []
    for candidate in candidates:
        plan = quote_plan(trip, candidate, graph, route)
        if plan:
            candidate.extra_hops = plan[2]
            candidate.quote = calculate_fare(plan[1])
            results.append(candidate)
        if len(results) >= 50:
            break
    return results


@transaction.atomic
def make_offer(user, trip_id, request_id):
    require_role(user, "Drivers")
    require_approved_driver(user)
    check_service_active()
    trip = get_object_or_404(Trip.objects.select_for_update(), pk=trip_id, driver=user)
    ride_request = get_object_or_404(CarpoolRequest.objects.select_for_update(), pk=request_id)
    if trip.seats_remaining == 0:
        raise ValidationError("This trip is full.")
    plan = quote_plan(trip, ride_request)
    if plan is None:
        raise ValidationError("This request is no longer eligible for the trip.")
    existing = DriverOffer.objects.filter(trip=trip, carpool_request=ride_request, status="pending").first()
    fare = calculate_fare(plan[1])
    if existing:
        if (existing.proposed_route, existing.detour_nodes, existing.detour_distance, existing.fare) == (*plan, fare):
            return existing
        existing.status = "rejected"
        existing.save(update_fields=["status"])
    # Quotes are immutable. Never reuse a rejected quote ID.
    offer = DriverOffer.objects.create(
        trip=trip, carpool_request=ride_request, proposed_route=plan[0], detour_nodes=plan[1],
        detour_distance=plan[2], fare=fare,
    )
    record_event(user, "offer_sent", trip, ride_request, offer, [(ride_request.passenger_id, f"You received an offer for request #{ride_request.pk}. Review your journey before confirming.")])
    return offer


@transaction.atomic
def confirm_offer(user, request_id, offer_id):
    require_role(user, "Passengers")
    offer_ref = get_object_or_404(DriverOffer, pk=offer_id, carpool_request_id=request_id, carpool_request__passenger=user)
    trip = get_object_or_404(Trip.objects.select_for_update(), pk=offer_ref.trip_id)
    ride_request = get_object_or_404(CarpoolRequest.objects.select_for_update(), pk=request_id, passenger=user)
    offer = get_object_or_404(DriverOffer, pk=offer_id, carpool_request=ride_request, trip=trip)
    if ride_request.status == "confirmed" and ride_request.confirmed_offer_id == offer.pk and offer.status == "confirmed":
        return offer  # safe retry
    check_service_active()
    require_approved_driver(trip.driver)
    if ride_request.status != "pending" or offer.status != "pending":
        raise ValidationError("This offer is no longer available.")
    if trip.seats_remaining == 0:
        raise ValidationError("This trip is full.")
    original = route_ids(trip)
    plan = quote_plan(trip, ride_request, route=original)
    if plan is None or (plan[0], plan[1], plan[2], calculate_fare(plan[1])) != (
        offer.proposed_route, offer.detour_nodes, offer.detour_distance, offer.fare
    ):
        raise ValidationError("The route or quote has changed. Ask the driver for a new offer.")
    if original != plan[0]:
        replace_route(trip, plan[0])
    offer.status = "confirmed"
    offer.save(update_fields=["status"])
    ride_request.status, ride_request.confirmed_offer = "confirmed", offer
    ride_request.save(update_fields=["status", "confirmed_offer"])
    DriverOffer.objects.filter(carpool_request=ride_request, status="pending").exclude(pk=offer.pk).update(status="rejected")
    if original != plan[0] or trip.seats_remaining == 0:
        # Quotes were calculated against an earlier route or unavailable capacity.
        DriverOffer.objects.filter(trip=trip, status="pending").update(status="rejected")
    record_event(user, "offer_confirmed", trip, ride_request, offer, [(trip.driver_id, f"A passenger confirmed a seat on trip #{trip.pk}.")])
    return offer


@transaction.atomic
def cancel_request(user, request_id):
    require_role(user, "Passengers")
    snapshot = get_object_or_404(CarpoolRequest.objects.select_related("confirmed_offer"), pk=request_id, passenger=user)
    locked_trip = None
    if snapshot.confirmed_offer_id:
        locked_trip = get_object_or_404(Trip.objects.select_for_update(), pk=snapshot.confirmed_offer.trip_id)
    ride_request = get_object_or_404(CarpoolRequest.objects.select_for_update(), pk=request_id, passenger=user)
    if ride_request.status == "cancelled":
        return
    if ride_request.status == "completed":
        raise ValidationError("A completed request cannot be cancelled.")
    if ride_request.status == "confirmed":
        if not locked_trip:
            raise ValidationError("The booking was just confirmed; refresh and try cancelling again.")
        if locked_trip.status != "active":
            raise ValidationError("Contact the operator if you need help with a trip already underway.")
        DriverOffer.objects.filter(pk=ride_request.confirmed_offer_id).update(status="rejected")
    ride_request.status = "cancelled"
    ride_request.save(update_fields=["status"])
    ride_request.offers.filter(status="pending").update(status="rejected")
    record_event(user, "request_cancelled", locked_trip, ride_request, notices=[(locked_trip.driver_id, f"A passenger cancelled their seat on trip #{locked_trip.pk}.")] if locked_trip else [])


@transaction.atomic
def cancel_trip(user, trip_id):
    require_role(user, "Drivers")
    trip = get_object_or_404(Trip.objects.select_for_update(), pk=trip_id, driver=user)
    if trip.status == "cancelled":
        return
    if trip.status != "active":
        raise ValidationError("Only a trip that has not started can be cancelled.")
    # Confirmed requests and their offers retain historical links for review.
    affected = CarpoolRequest.objects.filter(confirmed_offer__trip=trip, status="confirmed")
    passenger_ids = list(affected.values_list("passenger_id", flat=True))
    affected.update(status="cancelled")
    trip.driver_offers.filter(status__in=["pending", "confirmed"]).update(status="rejected")
    trip.status = "cancelled"
    trip.save(update_fields=["status", "updated_at"])
    record_event(user, "trip_cancelled", trip, notices=[(pid, f"Trip #{trip.pk} was cancelled by its driver.") for pid in passenger_ids])


def begin_trip(trip):
    if trip.status != "active":
        raise ValidationError("Only an active trip can start.")
    route = route_ids(trip)
    if len(route) < 2 or route[0] != trip.start_node_id or route[-1] != trip.end_node_id:
        raise ValidationError("Trip has an invalid route. Cancel it and publish a new one.")
    if trip.departure_time and timezone.now() < trip.departure_time - timedelta(minutes=15):
        raise ValidationError("A trip can start at most 15 minutes before departure.")
    trip.status = "in_progress"
    trip.save(update_fields=["status", "updated_at"])
    trip.driver_offers.filter(status="pending").update(status="rejected")
    passenger_ids = CarpoolRequest.objects.filter(confirmed_offer__trip=trip, status="confirmed").values_list("passenger_id", flat=True)
    record_event(trip.driver, "trip_started", trip, notices=[(pid, f"Trip #{trip.pk} has started.") for pid in passenger_ids])


@transaction.atomic
def start_trip(user, trip_id):
    require_role(user, "Drivers")
    trip = get_object_or_404(Trip.objects.select_for_update(), pk=trip_id, driver=user)
    if trip.status == "in_progress":
        return trip
    begin_trip(trip)
    return trip


@transaction.atomic
def advance_trip(user, trip_id, node_id):
    require_role(user, "Drivers")
    trip = get_object_or_404(Trip.objects.select_for_update(), pk=trip_id, driver=user)
    if trip.status not in ["active", "in_progress"]:
        raise ValidationError("This trip is no longer active.")
    if node_id == trip.current_node_id:
        return trip  # duplicate location update
    next_stop = trip.route_nodes.filter(visited=False).order_by("order").first()
    if not next_stop or next_stop.node_id != node_id:
        raise ValidationError("Advance only to the next planned stop.")
    if trip.status == "active":
        begin_trip(trip)
    next_stop.visited = True
    next_stop.save(update_fields=["visited"])
    trip.current_node_id = node_id
    if not trip.route_nodes.filter(visited=False).exists():
        trip.status = "completed"
        affected = CarpoolRequest.objects.filter(confirmed_offer__trip=trip, status="confirmed")
        passenger_ids = list(affected.values_list("passenger_id", flat=True))
        affected.update(status="completed")
        record_event(user, "trip_completed", trip, notices=[(pid, f"Trip #{trip.pk} was marked complete by the driver.") for pid in passenger_ids])
    else:
        record_event(user, "stop_reached", trip)
    trip.save(update_fields=["current_node", "status", "updated_at"])
    return trip
