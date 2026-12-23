import hmac
import json
from decimal import Decimal
from unittest.mock import patch

from django.test import TestCase, override_settings
from django.urls import reverse

from network.models import Edge

from . import billing, services
from .models import Contribution, ProviderEvent
from .tests import BookingMixin, scenario


@override_settings(
    CARPOOL_REQUIRE_DRIVER_APPROVAL=False,
    CARPOOL_INR_PER_KM=Decimal("3"),
    PAYMENT_TEST=True,
    RAZORPAY_WEBHOOK_SECRET="test-webhook-secret",
)
class BillingTests(BookingMixin, TestCase):
    @classmethod
    def setUpTestData(cls):
        cls.driver, cls.other_driver, cls.p1, cls.p2, cls.a, cls.b, cls.c, cls.d = (
            scenario()
        )
        Edge.objects.update(reviewed=True, distance_m=1000, travel_seconds=120)
        trip = cls().build()
        req = services.submit_request(
            cls.p1,
            pickup_node=cls.b,
            destination_node=cls.c,
            requested_departure=trip.departure_time,
        )
        cls.offer_id = services.make_offer(cls.driver, trip.pk, req.pk).pk
        services.confirm_offer(cls.p1, req.pk, cls.offer_id)
        for stop in [cls.b, cls.c]:
            services.advance_trip(cls.driver, trip.pk, stop.pk)

    def setUp(self):
        self.client.force_login(self.p1)
        self.url = reverse("checkout", args=[self.offer_id])

    def link(self, method, path, body=None):
        self.assertEqual(body["amount"], 300)
        return {
            **body,
            "id": "plink_abc",
            "status": "created",
            "short_url": "https://rzp.io/rzp/demo",
        }

    def start_checkout(self):
        with patch("trips.billing.gateway", side_effect=self.link) as provider:
            for _ in range(2):
                self.assertEqual(
                    self.client.post(self.url).url, "https://rzp.io/rzp/demo"
                )
            self.assertEqual(provider.call_count, 1)
        return Contribution.objects.get()

    def payload(self, c):
        link = {
            "reference_id": c.reference.hex,
            "id": c.link_id,
            "currency": "INR",
            "amount": 300,
            "amount_paid": 300,
            "status": "paid",
            "order_id": "order_one",
        }
        payment = {
            "id": "pay_one",
            "amount": 300,
            "currency": "INR",
            "status": "captured",
            "captured": True,
            "order_id": "order_one",
        }
        return {
            "event": "payment_link.paid",
            "payload": {
                "payment_link": {"entity": link},
                "payment": {"entity": payment},
            },
        }

    def post_event(self, data, event_id="evt001", key=b"test-webhook-secret"):
        raw = json.dumps(data).encode()
        signature = hmac.digest(key, raw, "sha256").hex()
        return self.client.post(
            reverse("payment_webhook"),
            raw,
            content_type="application/json",
            headers={
                "X-Razorpay-Signature": signature,
                "X-Razorpay-Event-Id": event_id,
            },
        )

    def test_disallowed_checkout(self):
        self.client.force_login(self.p2)
        self.assertEqual(self.client.post(self.url).status_code, 404)
        self.client.force_login(self.p1)
        with override_settings(PAYMENT_TEST=False):
            self.assertEqual(self.client.post(self.url).status_code, 404)
        self.assertContains(self.client.get(reverse("statement")), "Test checkout")

    def test_timeout_does_not_create_duplicate_checkout(self):
        with patch(
            "trips.billing.gateway", side_effect=billing.ProviderError()
        ) as provider:
            self.assertEqual(self.client.post(self.url).status_code, 503)
            self.assertEqual(self.client.post(self.url).status_code, 302)
            self.assertEqual(provider.call_count, 1)

    def test_invalid_signature_or_amount_never_marks_paid(self):
        charge = self.start_checkout()
        payload = self.payload(charge)
        self.assertEqual(self.post_event(payload, key=b"wrong").status_code, 403)
        payload["payload"]["payment"]["entity"]["amount"] = 301
        self.assertEqual(self.post_event(payload).status_code, 400)
        self.assertFalse(ProviderEvent.objects.exists())
        charge.refresh_from_db()
        self.assertEqual(charge.state, "open")

    def test_duplicate_event_and_refund(self):
        charge = self.start_checkout()
        data = self.payload(charge)
        for _ in range(2):
            self.assertEqual(self.post_event(data).status_code, 204)
        self.assertEqual(ProviderEvent.objects.count(), 1)
        charge.refresh_from_db()
        self.assertEqual(charge.state, "paid")
        charge.state = "refund_due"
        charge.save()
        refund = {
            "id": "rfnd_demo",
            "amount": 300,
            "payment_id": "pay_one",
            "currency": "INR",
            "status": "pending",
        }
        with patch("trips.billing.gateway", return_value=refund) as api:
            billing.reconcile(charge.pk)
            self.assertEqual(api.call_args.args[3], "carpool-" + charge.reference.hex)
        refund["status"] = "processed"
        self.assertEqual(
            self.post_event(
                {
                    "event": "refund.processed",
                    "payload": {"refund": {"entity": refund}},
                },
                "evt2",
            ).status_code,
            204,
        )
        self.post_event(data, "evt3")
        charge.refresh_from_db()
        self.assertEqual(charge.state, "refunded")

    def test_reconciliation_recovers_missed_event(self):
        charge = self.start_checkout()
        data = self.payload(charge)["payload"]
        link = data["payment_link"]["entity"]
        link["payments"] = [{"payment_id": "pay_one"}]
        with patch(
            "trips.billing.gateway", side_effect=[link, data["payment"]["entity"]]
        ):
            billing.reconcile(charge.pk)
        charge.refresh_from_db()
        self.assertEqual(charge.state, "paid")
