from hashlib import sha256

from django.contrib import messages
from django.conf import settings
from django.contrib.auth import login
from django.contrib.auth.decorators import login_required
from django.contrib.auth.models import Group
from django.contrib.auth.views import LoginView
from django.core.cache import cache
from django.core.paginator import Paginator
from django.db import transaction
from django.db.models import Count, F, Prefetch, Q
from django.http import HttpResponse, JsonResponse
from django.shortcuts import render, redirect, get_object_or_404
from django.utils import timezone
from django.views.decorators.http import require_POST
from rest_framework.exceptions import APIException

from core.models import ServiceStatus
from network.models import Node
from trips.models import Trip, CarpoolRequest, DriverOffer
from trips import services
from .forms import SignUpForm, RoleForm, TripForm, RequestForm
from .decorators import driver_required, passenger_required


def attempt_allowed(request, scope, limit):
    # Do not trust client-supplied forwarding headers. Configure ingress limits too.
    address = request.META.get("REMOTE_ADDR", "unknown")
    key = "carpool:attempt:" + sha256(f"{scope}:{address}".encode()).hexdigest()
    if cache.add(key, 1, timeout=300):
        return True
    try:
        return cache.incr(key) <= limit
    except ValueError:
        return cache.add(key, 1, timeout=300)


class CarpoolLoginView(LoginView):
    template_name = "registration/login.html"
    redirect_authenticated_user = True

    def post(self, request, *args, **kwargs):
        if not attempt_allowed(request, "login", 20):
            return HttpResponse("Too many sign-in attempts. Try again in five minutes.", status=429)
        return super().post(request, *args, **kwargs)


def signup(request):
    if request.user.is_authenticated:
        return redirect("post_login")
    if not settings.CARPOOL_OPEN_REGISTRATION:
        return render(request, "registration/pilot_closed.html", status=403)
    if request.method == "POST" and not attempt_allowed(request, "signup", 10):
        return HttpResponse("Too many registration attempts. Try again later.", status=429)
    form = SignUpForm(request.POST if request.method == "POST" else None)
    if request.method == "POST" and form.is_valid():
        with transaction.atomic():
            user = form.save()
            group, _ = Group.objects.get_or_create(name=form.cleaned_data["role"])
            user.groups.add(group)
        login(request, user, backend="django.contrib.auth.backends.ModelBackend")
        return redirect("post_login")
    return render(request, "registration/signup.html", {"form": form})


@login_required
def choose_role(request):
    if request.user.groups.filter(name__in=["Drivers", "Passengers"]).exists() or request.user.is_staff:
        return redirect("post_login")
    form = RoleForm(request.POST if request.method == "POST" else None)
    if request.method == "POST" and form.is_valid():
        with transaction.atomic():
            from django.contrib.auth import get_user_model
            user = get_user_model().objects.select_for_update().get(pk=request.user.pk)
            if not user.groups.filter(name__in=["Drivers", "Passengers"]).exists():
                user.groups.add(Group.objects.get_or_create(name=form.cleaned_data["role"])[0])
        return redirect("post_login")
    return render(request, "registration/choose_role.html", {"form": form})


def page(request, queryset, param="page"):
    return Paginator(queryset, 15).get_page(request.GET.get(param))


@passenger_required
def passenger_dashboard(request):
    rides = Trip.objects.filter(
        status="active", departure_time__gt=timezone.now()
    ).annotate(
        booked=Count("driver_offers", filter=Q(driver_offers__status="confirmed"), distinct=True)
    ).filter(booked__lt=F("max_passengers")).select_related(
        "driver", "start_node", "end_node"
    ).order_by("departure_time", "pk")
    if settings.CARPOOL_REQUIRE_DRIVER_APPROVAL:
        rides = rides.filter(driver__driver_approval__approved=True)
    origin = request.GET.get("origin", "")
    destination = request.GET.get("destination", "")
    if origin.isdecimal() and len(origin) < 19:
        rides = rides.filter(start_node_id=int(origin))
    if destination.isdecimal() and len(destination) < 19:
        rides = rides.filter(end_node_id=int(destination))
    requests = CarpoolRequest.objects.filter(passenger=request.user).select_related(
        "pickup_node", "destination_node", "confirmed_offer__trip__driver"
    ).prefetch_related(Prefetch("offers", queryset=DriverOffer.objects.select_related("trip__driver").order_by("-created_at"))).order_by("-created_at")
    return render(request, "passenger/dashboard.html", {
        "rides": page(request, rides, "rides_page"), "requests": page(request, requests, "requests_page"),
        "nodes": Node.objects.all(), "origin": origin, "destination": destination,
        "service_active": ServiceStatus.get_status().is_active, "now": timezone.now(),
    })


@driver_required
def driver_dashboard(request):
    trips = Trip.objects.filter(driver=request.user).select_related(
        "start_node", "end_node", "current_node"
    ).annotate(booked=Count("driver_offers", filter=Q(driver_offers__status="confirmed"))).order_by("-created_at")
    return render(request, "driver/dashboard.html", {
        "trips": page(request, trips), "service_active": ServiceStatus.get_status().is_active,
        "driver_approved": services.driver_approved(request.user),
    })


def form_error(form, error):
    form.add_error(None, str(error.detail[0] if isinstance(error.detail, list) else error.detail))


@driver_required
def offer_ride(request):
    if not services.driver_approved(request.user):
        messages.error(request, "Contact the operator for driver approval before publishing rides.")
        return redirect("driver_dashboard")
    form = TripForm(request.POST if request.method == "POST" else None)
    if request.method == "POST" and form.is_valid():
        try:
            trip = services.publish_trip(request.user, **form.cleaned_data)
        except APIException as error:
            form_error(form, error)
        else:
            messages.success(request, "Ride published. View matching passenger requests below.")
            return redirect("web_trip_detail", trip_id=trip.pk)
    return render(request, "driver/offer_ride.html", {"form": form, "timezone": settings.TIME_ZONE})


@passenger_required
def request_ride(request):
    initial = {}
    if request.GET.get("trip", "").isdecimal() and len(request.GET["trip"]) < 19:
        trip = get_object_or_404(Trip, pk=request.GET["trip"], status="active", departure_time__gt=timezone.now())
        initial = {"pickup_node": trip.start_node_id, "destination_node": trip.end_node_id,
                   "requested_departure": timezone.localtime(trip.departure_time).replace(second=0, microsecond=0)}
    form = RequestForm(request.POST if request.method == "POST" else None, initial=initial)
    if request.method == "POST" and form.is_valid():
        try:
            services.submit_request(request.user, **form.cleaned_data)
        except APIException as error:
            form_error(form, error)
        else:
            messages.success(request, "Request published. Drivers on compatible routes can send offers.")
            return redirect("passenger_dashboard")
    return render(request, "passenger/request_ride.html", {"form": form, "timezone": settings.TIME_ZONE})


@driver_required
def trip_detail(request, trip_id):
    trip = get_object_or_404(Trip.objects.select_related("start_node", "end_node", "current_node"), pk=trip_id, driver=request.user)
    offers = trip.driver_offers.select_related("carpool_request__passenger", "carpool_request__pickup_node", "carpool_request__destination_node").order_by("-created_at")
    stops = trip.route_nodes.select_related("node").all()
    return render(request, "trips/driver_summary.html", {
        "trip": trip, "offers": page(request, offers), "stops": stops, "next_stop": stops.filter(visited=False).first(),
        "incoming": services.incoming_requests(trip) if services.driver_approved(request.user) else [],
        "service_active": ServiceStatus.get_status().is_active,
    })


def flash_action(request, command, args, message, destination, **kwargs):
    try:
        command(request.user, *args)
        messages.success(request, message)
    except APIException as error:
        messages.error(request, str(error.detail[0] if isinstance(error.detail, list) else error.detail))
    return redirect(destination, **kwargs)


@driver_required
@require_POST
def web_offer(request, trip_id, request_id):
    return flash_action(request, services.make_offer, (trip_id, request_id), "Offer sent.", "web_trip_detail", trip_id=trip_id)


@driver_required
@require_POST
def web_cancel_trip(request, trip_id):
    return flash_action(request, services.cancel_trip, (trip_id,), "Ride cancelled.", "web_trip_detail", trip_id=trip_id)


@driver_required
@require_POST
def web_start_trip(request, trip_id):
    return flash_action(request, services.start_trip, (trip_id,), "Trip started.", "web_trip_detail", trip_id=trip_id)


@driver_required
@require_POST
def web_advance_trip(request, trip_id, node_id):
    return flash_action(request, services.advance_trip, (trip_id, node_id), "Stop marked reached.", "web_trip_detail", trip_id=trip_id)


@passenger_required
@require_POST
def web_confirm(request, request_id, offer_id):
    return flash_action(request, services.confirm_offer, (request_id, offer_id), "Booking confirmed.", "passenger_dashboard")


@passenger_required
@require_POST
def web_cancel_request(request, request_id):
    return flash_action(request, services.cancel_request, (request_id,), "Request cancelled.", "passenger_dashboard")


@login_required
@require_POST
def update_live_location(request):
    # Old endpoint retained as an explicit retirement response; no background GPS collection.
    return JsonResponse({"error": "Continuous location storage has been disabled."}, status=410)
