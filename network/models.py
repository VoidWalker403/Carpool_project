from django.contrib.auth.models import User
from django.core.exceptions import ValidationError
from django.core.validators import MaxValueValidator, MinValueValidator
from django.db import models


class Post(models.Model):
    user = models.ForeignKey(User, on_delete=models.CASCADE)
    content = models.TextField()
    created_at = models.DateTimeField(auto_now_add=True)

    def __str__(self):
        return f"{self.user.username} - {self.created_at}"


from django.db import models


class Node(models.Model):
    """Represents a physical location or waypoint on the road network."""

    name = models.CharField(max_length=255, unique=True)
    description = models.TextField(blank=True)
    latitude = models.FloatField(
        null=True,
        blank=True,
        validators=[MinValueValidator(-90), MaxValueValidator(90)],
    )
    longitude = models.FloatField(
        null=True,
        blank=True,
        validators=[MinValueValidator(-180), MaxValueValidator(180)],
    )
    created_at = models.DateTimeField(auto_now_add=True)

    def clean(self):
        if (self.latitude is None) != (self.longitude is None):
            raise ValidationError(
                "Enter both latitude and longitude or leave both blank."
            )

    def __str__(self):
        return self.name

    class Meta:
        ordering = ["name"]


class Edge(models.Model):
    """
    Represents a directed connection between two nodes (one-way road).
    Distances and times are operator-supplied for each direction.
    """

    distance_m = models.PositiveIntegerField(
        null=True, blank=True, validators=[MinValueValidator(1)]
    )
    travel_seconds = models.PositiveIntegerField(
        null=True, blank=True, validators=[MinValueValidator(1)]
    )
    reviewed = models.BooleanField(
        default=False, help_text="Approved for use in the live route network"
    )

    def clean(self):
        if self.source_id == self.destination_id:
            raise ValidationError("Choose two different stops.")
        if self.reviewed and not (self.distance_m and self.travel_seconds):
            raise ValidationError(
                "Review requires distance in metres and travel time in seconds."
            )

    source = models.ForeignKey(
        Node, on_delete=models.CASCADE, related_name="outgoing_edges"
    )
    destination = models.ForeignKey(
        Node, on_delete=models.CASCADE, related_name="incoming_edges"
    )
    created_at = models.DateTimeField(auto_now_add=True)

    def __str__(self):
        return f"{self.source.name} → {self.destination.name}"

    class Meta:
        unique_together = ("source", "destination")  # no duplicate edges
        ordering = ["source__name", "destination__name"]
