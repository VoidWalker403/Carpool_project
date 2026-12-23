import uuid
from datetime import timedelta

from django import forms
from django.conf import settings
from django.contrib.auth.decorators import login_required
from django.core import signing
from django.db import transaction
from django.db.models import Q
from django.http import Http404, HttpResponse
from django.shortcuts import get_object_or_404, redirect, render
from django.urls import reverse
from django.utils import timezone
from django.views.decorators.cache import never_cache
from django.views.decorators.http import require_POST

from accounts.views import attempt_allowed

from .models import (
    BookingEvent,
    BookingNotice,
    Conversation,
    DriverOffer,
    Trip,
    TripShare,
)


def participant(user, pk, lock=False):
    query = DriverOffer.objects.select_related(
        "trip__driver",
        "carpool_request__passenger",
        "carpool_request__pickup_node",
        "carpool_request__destination_node",
    )
    if lock:
        # Serialize against trip close and passenger cancellation.
        ref = get_object_or_404(
            DriverOffer.objects.filter(
                Q(trip__driver=user) | Q(carpool_request__passenger=user)
            ),
            pk=pk,
        )
        Trip.objects.select_for_update().get(pk=ref.trip_id)
    return get_object_or_404(
        query.filter(Q(trip__driver=user) | Q(carpool_request__passenger=user)),
        pk=pk,
        status="confirmed",
        carpool_request__confirmed_offer_id=pk,
        carpool_request__status="confirmed",
        trip__status__in=["active", "in_progress"],
    )


class ChatForm(forms.Form):
    body = forms.CharField(
        max_length=500, label="Message", widget=forms.Textarea(attrs={"rows": 2})
    )


def share_url(share):
    token = signing.dumps(str(share.nonce), salt="read-stop-progress")
    return settings.PUBLIC_ORIGIN + reverse("shared_progress", args=[token])


@login_required
@never_cache
@transaction.atomic
def journey(request, pk):
    offer = participant(request.user, pk, lock=request.method == "POST")
    form = ChatForm(request.POST if request.method == "POST" else None)
    if request.method == "POST" and form.is_valid():
        if not attempt_allowed(request, f"chat-{request.user.pk}", 30):
            return HttpResponse(
                "Please wait before sending another message.", status=429
            )
        Conversation.objects.create(
            offer=offer, sender=request.user, body=form.cleaned_data["body"]
        )
        target = (
            offer.trip.driver
            if request.user.pk != offer.trip.driver_id
            else offer.carpool_request.passenger
        )
        BookingNotice.objects.create(
            recipient=target,
            kind="message",
            message=f"New message on trip #{offer.trip_id}. Open the booking to read it.",
        )
        return redirect("journey", pk=pk)
    share = TripShare.objects.filter(
        owner=request.user, offer=offer, expires__gt=timezone.now()
    ).first()
    return render(
        request,
        "trips/journey.html",
        {
            "offer": offer,
            "chat": list(offer.chat.select_related("sender")[:50])[::-1],
            "form": form,
            "share": share,
            "share_url": share_url(share) if share else None,
        },
    )


@login_required
@require_POST
@transaction.atomic
def sharing(request, pk):
    offer = participant(request.user, pk, lock=True)
    if request.POST.get("action") == "share":
        expiry = min(
            timezone.now() + timedelta(hours=12),
            offer.trip.departure_time + timedelta(hours=10),
        )
        if expiry <= timezone.now():
            return HttpResponse("Sharing window has expired.", status=400)
        TripShare.objects.update_or_create(
            owner=request.user,
            offer=offer,
            defaults={"expires": expiry, "nonce": uuid.uuid4()},
        )
        kind = "share_created"
    else:
        TripShare.objects.filter(owner=request.user, offer=offer).delete()
        kind = "share_revoked"
    BookingEvent.objects.create(
        actor=request.user, offer=offer, trip=offer.trip, kind=kind
    )
    return redirect("journey", pk=pk)


@never_cache
def shared_progress(request, token):
    try:
        nonce = signing.loads(token, salt="read-stop-progress", max_age=43200)
    except signing.BadSignature:
        raise Http404
    share = get_object_or_404(
        TripShare, nonce=nonce, expires__gt=timezone.now(), owner__is_active=True
    )
    offer = participant(share.owner, share.offer_id)
    # Only public meeting stops and a driver-reported status. No name, chat or vehicle details.
    response = render(
        request,
        "trips/progress.html",
        {
            "start": offer.carpool_request.pickup_node.name,
            "end": offer.carpool_request.destination_node.name,
            "last": offer.trip.current_node.name
            if offer.trip.current_node_id
            else None,
            "status": offer.trip.get_status_display(),
            "time": offer.trip.updated_at,
            "departure": offer.trip.departure_time,
        },
    )
    response["X-Robots-Tag"] = "noindex, nofollow, noarchive"
    return response
