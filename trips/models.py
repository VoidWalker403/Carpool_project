import uuid
from django.db import models
from django.conf import settings
from network.models import Node


class Trip(models.Model):
    STATUS_CHOICES = [
        ("active", "Active"),
        ("in_progress", "In Progress"),
        ("completed", "Completed"),
        ("cancelled", "Cancelled"),
    ]

    driver = models.ForeignKey(
        settings.AUTH_USER_MODEL, on_delete=models.PROTECT, related_name="trips"
    )
    start_node = models.ForeignKey(
        Node, on_delete=models.PROTECT, related_name="trips_starting_here"
    )
    end_node = models.ForeignKey(
        Node, on_delete=models.PROTECT, related_name="trips_ending_here"
    )
    current_node = models.ForeignKey(
        Node,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="driver_currently_here",
    )
    duration_seconds = models.PositiveIntegerField(null=True, blank=True)
    distance_m = models.PositiveIntegerField(null=True, blank=True)
    departure_time = models.DateTimeField(null=True, blank=True, db_index=True)
    max_passengers = models.PositiveIntegerField(default=1)
    status = models.CharField(max_length=20, choices=STATUS_CHOICES, default="active")
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        constraints = [
            models.CheckConstraint(
                condition=models.Q(max_passengers__gte=1), name="trip_positive_capacity"
            ),
            models.CheckConstraint(
                condition=~models.Q(start_node=models.F("end_node")),
                name="trip_distinct_stops",
            ),
        ]
        indexes = [
            models.Index(
                fields=["status", "departure_time"], name="trip_status_departure"
            )
        ]

    @property
    def seats_remaining(self):
        from .capacity import available

        return available(self, list(self.route_nodes.values_list("node_id", flat=True)))

    @property
    def duration_minutes(self):
        return (self.duration_seconds + 59) // 60 if self.duration_seconds else None

    def __str__(self):
        return f"Trip by {self.driver} | {self.start_node} → {self.end_node} [{self.status}]"


class TripRoute(models.Model):
    trip = models.ForeignKey(Trip, on_delete=models.CASCADE, related_name="route_nodes")
    node = models.ForeignKey(Node, on_delete=models.PROTECT)
    order = models.PositiveIntegerField()
    visited = models.BooleanField(default=False)

    class Meta:
        ordering = ["order"]
        unique_together = ("trip", "order")

    def __str__(self):
        return f"Trip {self.trip.id} | Step {self.order}: {self.node.name} ({'visited' if self.visited else 'pending'})"


class CarpoolRequest(models.Model):
    STATUS_CHOICES = [
        ("pending", "Pending"),
        ("confirmed", "Confirmed"),
        ("cancelled", "Cancelled"),
        ("completed", "Completed"),
    ]

    passenger = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.PROTECT,
        related_name="carpool_requests",
    )
    pickup_node = models.ForeignKey(
        Node, on_delete=models.PROTECT, related_name="pickup_requests"
    )
    destination_node = models.ForeignKey(
        Node, on_delete=models.PROTECT, related_name="destination_requests"
    )
    requested_departure = models.DateTimeField(null=True, blank=True, db_index=True)
    status = models.CharField(max_length=20, choices=STATUS_CHOICES, default="pending")
    confirmed_offer = models.OneToOneField(
        "DriverOffer",
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="confirmed_for_request",
    )
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        indexes = [
            models.Index(
                fields=["status", "requested_departure"],
                name="request_status_departure",
            )
        ]
        constraints = [
            models.CheckConstraint(
                condition=~models.Q(pickup_node=models.F("destination_node")),
                name="request_distinct_stops",
            )
        ]

    def __str__(self):
        return f"Request by {self.passenger} | {self.pickup_node} → {self.destination_node} [{self.status}]"


class DriverOffer(models.Model):
    STATUS_CHOICES = [
        ("pending", "Pending"),
        ("confirmed", "Confirmed"),
        ("rejected", "Rejected"),
    ]

    trip = models.ForeignKey(
        Trip, on_delete=models.CASCADE, related_name="driver_offers"
    )
    carpool_request = models.ForeignKey(
        CarpoolRequest, on_delete=models.CASCADE, related_name="offers"
    )
    reminder_sent = models.BooleanField(default=False)
    pickup_eta = models.DateTimeField(null=True, blank=True)
    dropoff_eta = models.DateTimeField(null=True, blank=True)
    leg_m = models.PositiveIntegerField(null=True, blank=True)
    detour_nodes = models.JSONField(
        default=list
    )  # passenger leg, including pickup and drop-off
    proposed_route = models.JSONField(default=list)  # full driver route at quote time
    detour_distance = models.IntegerField(default=0)  # extra hops
    fare = models.DecimalField(max_digits=8, decimal_places=2, default=0.00)
    status = models.CharField(max_length=20, choices=STATUS_CHOICES, default="pending")
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        constraints = [
            models.UniqueConstraint(
                fields=["trip", "carpool_request"],
                condition=models.Q(status__in=["pending", "confirmed"]),
                name="one_open_trip_request_offer",
            ),
            models.UniqueConstraint(
                fields=["carpool_request"],
                condition=models.Q(status="confirmed"),
                name="one_confirmed_offer_per_request",
            ),
        ]

    def __str__(self):
        return f"Offer by {self.trip.driver} for request {self.carpool_request.id} [{self.status}]"


class BookingEvent(models.Model):
    """Append-only application event for booking lifecycle investigation."""

    actor = models.ForeignKey(
        settings.AUTH_USER_MODEL, null=True, on_delete=models.SET_NULL
    )
    trip = models.ForeignKey(Trip, null=True, blank=True, on_delete=models.PROTECT)
    ride_request = models.ForeignKey(
        CarpoolRequest, null=True, blank=True, on_delete=models.PROTECT
    )
    offer = models.ForeignKey(
        DriverOffer, null=True, blank=True, on_delete=models.PROTECT
    )
    kind = models.CharField(max_length=32)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["-created_at", "-pk"]


class BookingNotice(models.Model):
    recipient = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.CASCADE,
        related_name="booking_notices",
    )
    kind = models.CharField(max_length=32)
    message = models.CharField(max_length=240)
    created_at = models.DateTimeField(auto_now_add=True)
    email_sent = models.DateTimeField(null=True, blank=True)
    email_attempts = models.PositiveSmallIntegerField(default=0)
    retry_at = models.DateTimeField(null=True, blank=True)
    read_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        ordering = ["-created_at", "-pk"]
        indexes = [
            models.Index(fields=["recipient", "read_at"], name="notice_recipient_read")
        ]


class TripReport(models.Model):
    CATEGORY_CHOICES = [
        ("safety", "Safety concern"),
        ("no_show", "No-show or cancellation"),
        ("conduct", "Conduct concern"),
        ("route", "Route or pickup problem"),
        ("other", "Other"),
    ]
    STATUS_CHOICES = [
        ("open", "Submitted"),
        ("reviewing", "Under review"),
        ("resolved", "Resolved"),
    ]
    trip = models.ForeignKey(Trip, on_delete=models.PROTECT, related_name="reports")
    reporter = models.ForeignKey(
        settings.AUTH_USER_MODEL, on_delete=models.PROTECT, related_name="trip_reports"
    )
    category = models.CharField(max_length=20, choices=CATEGORY_CHOICES)
    description = models.CharField(max_length=1000)
    alert_sent = models.DateTimeField(null=True, editable=False)
    alert_attempts = models.PositiveSmallIntegerField(default=0, editable=False)
    alert_retry_at = models.DateTimeField(null=True, editable=False)
    status = models.CharField(max_length=20, choices=STATUS_CHOICES, default="open")
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ["-created_at", "-pk"]
        indexes = [
            models.Index(fields=["status", "created_at"], name="report_status_created")
        ]


class Conversation(models.Model):
    offer = models.ForeignKey(
        DriverOffer, on_delete=models.CASCADE, related_name="chat"
    )
    sender = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.PROTECT)
    body = models.CharField(max_length=500)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["-created_at", "-pk"]


class TripShare(models.Model):
    """A revocable, short-lived link. The random nonce is never used as a credential by itself."""

    owner = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE)
    offer = models.ForeignKey(DriverOffer, on_delete=models.CASCADE)
    nonce = models.UUIDField(default=uuid.uuid4, unique=True)
    expires = models.DateTimeField(db_index=True)

    class Meta:
        constraints = [
            models.UniqueConstraint(
                fields=["owner", "offer"], name="one_share_per_member_offer"
            )
        ]


class Contribution(models.Model):
    class State(models.TextChoices):
        NEW = "new", "Awaiting link"
        OPEN = "open", "Awaiting payment"
        PAID = "paid", "Paid"
        REFUND_DUE = "refund_due", "Refund queued"
        REFUNDING = "refunding", "Refund processing"
        REFUNDED = "refunded", "Refunded"
        REVIEW = "review", "Needs operator review"

    offer = models.OneToOneField(
        DriverOffer, on_delete=models.PROTECT, related_name="contribution"
    )
    reference = models.UUIDField(default=uuid.uuid4, unique=True)
    amount_paise = models.PositiveIntegerField()
    state = models.CharField(
        max_length=16, choices=State.choices, default=State.NEW, db_index=True
    )
    link_id = models.CharField(max_length=64, unique=True, null=True)
    checkout_url = models.URLField(blank=True)
    payment_id = models.CharField(max_length=64, unique=True, null=True)
    refund_id = models.CharField(max_length=64, unique=True, null=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        permissions = [("approve_refund", "Can queue a full contribution refund")]


class ProviderEvent(models.Model):
    event_id = models.CharField(max_length=128, unique=True)
    contribution = models.ForeignKey(Contribution, on_delete=models.PROTECT)
    kind = models.CharField(max_length=48)
    received = models.DateTimeField(auto_now_add=True)
