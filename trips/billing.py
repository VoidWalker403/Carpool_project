"""Optional test-mode hosted checkout for completed journeys. No card data stored."""

import hashlib
import hmac
import json
import re
from urllib.parse import urlsplit

import requests
from django.conf import settings
from django.contrib.auth.decorators import login_required
from django.db import transaction
from django.http import Http404, HttpResponse
from django.shortcuts import get_object_or_404, redirect, render
from django.views.decorators.csrf import csrf_exempt
from django.views.decorators.http import require_POST

from .models import BookingNotice, Contribution, DriverOffer, ProviderEvent

State = Contribution.State


class ProviderError(Exception):
    pass


def gateway(method, path, body=None, key=None):
    if not settings.PAYMENT_TEST or not settings.RAZORPAY_KEY_ID.startswith(
        "rzp_test_"
    ):
        raise ProviderError("Test gateway unavailable")
    try:
        response = requests.request(
            method,
            "https://api.razorpay.com/v1/" + path,
            json=body,
            auth=(settings.RAZORPAY_KEY_ID, settings.RAZORPAY_SECRET),
            headers={"X-Refund-Idempotency": key} if key else {},
            timeout=(3, 8),
            allow_redirects=False,
        )
        if not 200 <= response.status_code < 300:
            raise ProviderError("Unexpected gateway response")
        data = response.json()
        if not isinstance(data, dict):
            raise ProviderError("Invalid gateway body")
        return data
    except (requests.RequestException, ValueError) as exc:
        raise ProviderError("Gateway unavailable") from exc


def check_id(identifier, prefix):
    if not isinstance(identifier, str) or not re.fullmatch(
        prefix + r"_[A-Za-z0-9]{1,56}", identifier
    ):
        raise ProviderError("Unexpected provider identifier")
    return identifier


def validate_link(charge, link):
    check_id(link.get("id"), "plink")
    if (
        link.get("reference_id") != charge.reference.hex
        or link.get("currency") != "INR"
        or link.get("amount") != charge.amount_paise
        or (charge.link_id and link["id"] != charge.link_id)
    ):
        raise ProviderError("Link does not match contribution")


def capture(charge, link, payment):
    validate_link(charge, link)
    payment_id = check_id(payment.get("id"), "pay")
    if (
        link.get("status") != "paid"
        or link.get("amount_paid") != charge.amount_paise
        or payment.get("currency") != "INR"
        or payment.get("amount") != charge.amount_paise
        or payment.get("status") != "captured"
        or payment.get("captured") is not True
        or not payment.get("order_id")
        or payment.get("order_id") != link.get("order_id")
        or (charge.payment_id and charge.payment_id != payment_id)
    ):
        raise ProviderError("Payment does not match link")
    if charge.state not in (State.OPEN, State.NEW):
        return
    charge.payment_id, charge.link_id, charge.state = payment_id, link["id"], State.PAID
    charge.save()
    notify(charge)


def notify(charge):
    BookingNotice.objects.create(
        recipient_id=charge.offer.carpool_request.passenger_id,
        kind="billing",
        message=f"Test contribution for trip #{charge.offer.trip_id}: {charge.get_state_display()}.",
    )


def apply_refund(charge, refund):
    rid = check_id(refund.get("id"), "rfnd")
    if (
        refund.get("payment_id") != charge.payment_id
        or refund.get("amount") != charge.amount_paise
        or refund.get("currency") != "INR"
        or (charge.refund_id and charge.refund_id != rid)
    ):
        raise ProviderError("Refund does not match payment")
    if charge.state == State.REFUNDED:
        return
    new = {
        "processed": State.REFUNDED,
        "pending": State.REFUNDING,
        "failed": State.REVIEW,
    }.get(refund.get("status"))
    if new is None:
        raise ProviderError("Unknown refund status")
    if charge.state != new:
        charge.state = new
        charge.refund_id = rid
        charge.save()
        notify(charge)


def attach(charge, link):
    validate_link(charge, link)
    url = link.get("short_url", "")
    try:
        dest = urlsplit(url)
    except ValueError as exc:
        raise ProviderError("Invalid checkout link") from exc
    if dest.scheme != "https" or dest.netloc not in (
        "rzp.io",
        "rzp.io.in",
        "razorpay.com",
    ):
        raise ProviderError("Invalid checkout host")
    if link.get("status") != "created":
        raise ProviderError("Unexpected link status")
    charge.link_id = link["id"]
    charge.checkout_url = url
    charge.state = State.OPEN
    charge.save()


@login_required
def statement(request):
    offers = (
        DriverOffer.objects.filter(
            carpool_request__passenger=request.user,
            carpool_request__status="completed",
            carpool_request__confirmed_offer_id__isnull=False,
            trip__status="completed",
            status="confirmed",
        )
        .select_related(
            "trip",
            "carpool_request__pickup_node",
            "carpool_request__destination_node",
            "contribution",
        )
        .order_by("-trip__departure_time")
    )
    from django.core.paginator import Paginator

    return render(
        request,
        "trips/statement.html",
        {
            "offers": Paginator(offers, 20).get_page(request.GET.get("page")),
            "enabled": settings.PAYMENT_TEST,
        },
    )


@login_required
@require_POST
def checkout(request, pk):
    if not settings.PAYMENT_TEST:
        raise Http404
    offer = get_object_or_404(
        DriverOffer,
        pk=pk,
        status="confirmed",
        carpool_request__passenger=request.user,
        carpool_request__status="completed",
        carpool_request__confirmed_offer_id=pk,
        trip__status="completed",
        leg_m__gt=0,
        fare__gte=1,
    )
    # Persist the reference before any network call. Never create a second link on ambiguous timeout.
    charge, created = Contribution.objects.get_or_create(
        offer=offer, defaults={"amount_paise": int(offer.fare * 100)}
    )
    if created:
        try:
            link = gateway(
                "POST",
                "payment_links",
                {
                    "amount": charge.amount_paise,
                    "currency": "INR",
                    "accept_partial": False,
                    "description": "Carpool test contribution",
                    "reference_id": charge.reference.hex,
                },
            )
            with transaction.atomic():
                charge = Contribution.objects.select_for_update().get(pk=charge.pk)
                if charge.state == State.NEW:
                    attach(charge, link)
        except ProviderError:
            return HttpResponse(
                "Checkout pending reconciliation. Check your statement later.",
                status=503,
            )
    if charge.state == State.OPEN:
        return redirect(charge.checkout_url)
    return redirect("statement")


@csrf_exempt
@require_POST
def webhook(request):
    if not settings.PAYMENT_TEST or not settings.RAZORPAY_WEBHOOK_SECRET:
        raise Http404
    raw = request.body
    signature = request.headers.get("X-Razorpay-Signature", "")
    expected = hmac.new(
        settings.RAZORPAY_WEBHOOK_SECRET.encode(), raw, hashlib.sha256
    ).hexdigest()
    if not re.fullmatch("[a-f0-9]{64}", signature) or not hmac.compare_digest(
        expected, signature
    ):
        return HttpResponse(status=403)
    event_id = request.headers.get("X-Razorpay-Event-Id", "")
    if not event_id or len(event_id) > 128:
        return HttpResponse(status=400)
    try:
        body = json.loads(raw)
        kind = body["event"]
        payload = body["payload"]
        if kind not in ("payment_link.paid", "refund.processed", "refund.failed"):
            return HttpResponse(status=204)
        with transaction.atomic():
            if ProviderEvent.objects.filter(event_id=event_id).exists():
                return HttpResponse(status=204)
            locked = Contribution.objects.select_for_update()
            if kind == "payment_link.paid":
                link = payload["payment_link"]["entity"]
                ref = link["reference_id"]
                if not re.fullmatch("[a-f0-9]{32}", ref):
                    return HttpResponse(status=400)
                charge = locked.get(reference=ref)
                payment = payload["payment"]["entity"]
            else:
                refund = payload["refund"]["entity"]
                charge = locked.get(payment_id=check_id(refund["payment_id"], "pay"))
            _, fresh = ProviderEvent.objects.get_or_create(
                event_id=event_id, defaults={"contribution": charge, "kind": kind}
            )
            if fresh:
                if kind == "payment_link.paid":
                    capture(charge, link, payment)
                else:
                    apply_refund(charge, refund)
    except Contribution.DoesNotExist:
        return HttpResponse(status=409)
    except (ValueError, KeyError, TypeError, AttributeError, ProviderError):
        return HttpResponse(status=400)
    return HttpResponse(status=204)


@transaction.atomic
def reconcile(pk):
    # Bounded I/O per locked contribution. No trip or seat locks are held.
    charge = Contribution.objects.select_for_update().get(pk=pk)
    if charge.state == State.REFUND_DUE:
        pid = check_id(charge.payment_id, "pay")
        item = gateway(
            "POST",
            f"payments/{pid}/refund",
            {"amount": charge.amount_paise, "speed": "normal"},
            "carpool-" + charge.reference.hex,
        )
        apply_refund(charge, item)
    elif charge.state == State.REFUNDING:
        apply_refund(
            charge, gateway("GET", "refunds/" + check_id(charge.refund_id, "rfnd"))
        )
    elif charge.state in (State.NEW, State.OPEN):
        if charge.link_id:
            link = gateway("GET", "payment_links/" + check_id(charge.link_id, "plink"))
        else:
            links = gateway(
                "GET", "payment_links?reference_id=" + charge.reference.hex
            ).get("payment_links", [])
            if len(links) != 1:
                raise ProviderError("Verify the remote reference before retrying")
            link = links[0]
        validate_link(charge, link)
        if link.get("status") == "paid":
            payments = link.get("payments") or []
            if len(payments) != 1:
                raise ProviderError("Check payment count")
            pid = check_id(payments[0].get("payment_id"), "pay")
            capture(charge, link, gateway("GET", "payments/" + pid))
        elif link.get("status") in ("expired", "cancelled"):
            charge.state = State.REVIEW
            charge.save()
        elif charge.state == State.NEW:
            attach(charge, link)
        else:
            charge.save(update_fields=["updated_at"])
