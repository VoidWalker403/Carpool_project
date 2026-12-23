from django.db import models
from django.conf import settings
from network.models import Node

class Trip(models.Model):
    STATUS_CHOICES = [
        ('active', 'Active'),
        ('in_progress', 'In Progress'),
        ('completed', 'Completed'),
        ('cancelled', 'Cancelled'),
    ]

    driver = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.PROTECT,
        related_name='trips'
    )
    start_node = models.ForeignKey(
        Node, on_delete=models.PROTECT, related_name='trips_starting_here'
    )
    end_node = models.ForeignKey(
        Node, on_delete=models.PROTECT, related_name='trips_ending_here'
    )
    current_node = models.ForeignKey(
        Node, on_delete=models.SET_NULL,
        null=True, blank=True, related_name='driver_currently_here'
    )
    departure_time = models.DateTimeField(null=True, blank=True, db_index=True)
    max_passengers = models.PositiveIntegerField(default=1)
    status = models.CharField(max_length=20, choices=STATUS_CHOICES, default='active')
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        constraints = [
            models.CheckConstraint(condition=models.Q(max_passengers__gte=1), name="trip_positive_capacity"),
            models.CheckConstraint(condition=~models.Q(start_node=models.F("end_node")), name="trip_distinct_stops"),
        ]
        indexes = [models.Index(fields=["status", "departure_time"], name="trip_status_departure")]

    @property
    def seats_remaining(self):
        return max(0, self.max_passengers - self.driver_offers.filter(status="confirmed").count())

    def __str__(self):
        return f"Trip by {self.driver} | {self.start_node} → {self.end_node} [{self.status}]"


class TripRoute(models.Model):
    
    trip = models.ForeignKey(Trip, on_delete=models.CASCADE, related_name='route_nodes')
    node = models.ForeignKey(Node, on_delete=models.PROTECT)
    order = models.PositiveIntegerField() 
    visited = models.BooleanField(default=False) 

    class Meta:
        ordering = ['order']
        unique_together = ('trip', 'order')

    def __str__(self):
        return f"Trip {self.trip.id} | Step {self.order}: {self.node.name} ({'visited' if self.visited else 'pending'})"

class CarpoolRequest(models.Model):
    STATUS_CHOICES = [
        ('pending', 'Pending'),
        ('confirmed', 'Confirmed'),
        ('cancelled', 'Cancelled'),
        ('completed', 'Completed'),
    ]

    passenger = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.PROTECT,
        related_name='carpool_requests'
    )
    pickup_node = models.ForeignKey(
        Node, on_delete=models.PROTECT, related_name='pickup_requests'
    )
    destination_node = models.ForeignKey(
        Node, on_delete=models.PROTECT, related_name='destination_requests'
    )
    requested_departure = models.DateTimeField(null=True, blank=True, db_index=True)
    status = models.CharField(max_length=20, choices=STATUS_CHOICES, default='pending')
    confirmed_offer = models.OneToOneField(
        'DriverOffer', on_delete=models.SET_NULL,
        null=True, blank=True, related_name='confirmed_for_request'
    )
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        indexes = [models.Index(fields=["status", "requested_departure"], name="request_status_departure")]
        constraints = [models.CheckConstraint(condition=~models.Q(pickup_node=models.F("destination_node")), name="request_distinct_stops")]

    def __str__(self):
        return f"Request by {self.passenger} | {self.pickup_node} → {self.destination_node} [{self.status}]"


class DriverOffer(models.Model):
    STATUS_CHOICES = [
        ('pending', 'Pending'),
        ('confirmed', 'Confirmed'),
        ('rejected', 'Rejected'),
    ]

    trip = models.ForeignKey(
        Trip, on_delete=models.CASCADE, related_name='driver_offers'
    )
    carpool_request = models.ForeignKey(
        CarpoolRequest, on_delete=models.CASCADE, related_name='offers'
    )
    detour_nodes = models.JSONField(default=list)  # passenger leg, including pickup and drop-off
    proposed_route = models.JSONField(default=list)  # full driver route at quote time
    detour_distance = models.IntegerField(default=0)  # extra hops
    fare = models.DecimalField(max_digits=8, decimal_places=2, default=0.00)
    status = models.CharField(max_length=20, choices=STATUS_CHOICES, default='pending')
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        constraints = [
            models.UniqueConstraint(fields=["trip", "carpool_request"], condition=models.Q(status__in=["pending", "confirmed"]), name="one_open_trip_request_offer"),
            models.UniqueConstraint(fields=["carpool_request"], condition=models.Q(status="confirmed"), name="one_confirmed_offer_per_request"),
        ]

    def __str__(self):
        return f"Offer by {self.trip.driver} for request {self.carpool_request.id} [{self.status}]"

class BookingEvent(models.Model):
    """Append-only application event for booking lifecycle investigation."""
    actor = models.ForeignKey(settings.AUTH_USER_MODEL, null=True, on_delete=models.SET_NULL)
    trip = models.ForeignKey(Trip, null=True, blank=True, on_delete=models.PROTECT)
    ride_request = models.ForeignKey(CarpoolRequest, null=True, blank=True, on_delete=models.PROTECT)
    offer = models.ForeignKey(DriverOffer, null=True, blank=True, on_delete=models.PROTECT)
    kind = models.CharField(max_length=32)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["-created_at", "-pk"]


class BookingNotice(models.Model):
    recipient = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="booking_notices")
    kind = models.CharField(max_length=32)
    message = models.CharField(max_length=240)
    created_at = models.DateTimeField(auto_now_add=True)
    read_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        ordering = ["-created_at", "-pk"]
        indexes = [models.Index(fields=["recipient", "read_at"], name="notice_recipient_read")]


class TripReport(models.Model):
    CATEGORY_CHOICES = [
        ("safety", "Safety concern"), ("no_show", "No-show or cancellation"),
        ("conduct", "Conduct concern"), ("route", "Route or pickup problem"), ("other", "Other"),
    ]
    STATUS_CHOICES = [("open", "Submitted"), ("reviewing", "Under review"), ("resolved", "Resolved")]
    trip = models.ForeignKey(Trip, on_delete=models.PROTECT, related_name="reports")
    reporter = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.PROTECT, related_name="trip_reports")
    category = models.CharField(max_length=20, choices=CATEGORY_CHOICES)
    description = models.CharField(max_length=1000)
    status = models.CharField(max_length=20, choices=STATUS_CHOICES, default="open")
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ["-created_at", "-pk"]
        indexes = [models.Index(fields=["status", "created_at"], name="report_status_created")]
