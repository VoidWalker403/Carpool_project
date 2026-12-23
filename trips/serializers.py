from rest_framework import serializers
from .models import Trip, TripRoute, CarpoolRequest, DriverOffer
from . import services


class TripRouteSerializer(serializers.ModelSerializer):
    node_name = serializers.CharField(source="node.name", read_only=True)

    class Meta:
        model = TripRoute
        fields = ["order", "node", "node_name", "visited"]


class TripSerializer(serializers.ModelSerializer):
    route_nodes = TripRouteSerializer(many=True, read_only=True)
    driver_username = serializers.CharField(source="driver.username", read_only=True)
    start_node_name = serializers.CharField(source="start_node.name", read_only=True)
    end_node_name = serializers.CharField(source="end_node.name", read_only=True)
    current_node_name = serializers.CharField(
        source="current_node.name", read_only=True
    )
    departure_time = serializers.DateTimeField(required=True)
    max_passengers = serializers.IntegerField(min_value=1, max_value=services.MAX_SEATS)
    seats_remaining = serializers.IntegerField(read_only=True)

    class Meta:
        model = Trip
        fields = [
            "id",
            "driver_username",
            "start_node",
            "start_node_name",
            "end_node",
            "end_node_name",
            "current_node",
            "current_node_name",
            "departure_time",
            "max_passengers",
            "duration_seconds",
            "distance_m",
            "seats_remaining",
            "status",
            "route_nodes",
            "created_at",
        ]
        read_only_fields = ["status", "current_node", "duration_seconds", "distance_m"]

    def create(self, validated_data):
        return services.publish_trip(validated_data.pop("driver"), **validated_data)


class UpdateCurrentNodeSerializer(serializers.Serializer):
    node_id = serializers.IntegerField(min_value=1)


class DriverOfferSerializer(serializers.ModelSerializer):
    driver_username = serializers.CharField(
        source="trip.driver.username", read_only=True
    )
    departure_time = serializers.DateTimeField(
        source="trip.departure_time", read_only=True
    )
    trip_id = serializers.IntegerField(read_only=True)
    vehicle = serializers.SerializerMethodField()

    def get_vehicle(self, offer):
        if offer.status != "confirmed" or offer.trip.status not in [
            "active",
            "in_progress",
        ]:
            return None
        approval = getattr(offer.trip.driver, "driver_approval", None)
        if not approval or not approval.approved:
            return None
        return {
            "description": approval.vehicle_description,
            "registration_mark": approval.registration_mark,
        }

    class Meta:
        model = DriverOffer
        fields = [
            "id",
            "trip_id",
            "driver_username",
            "departure_time",
            "detour_nodes",
            "detour_distance",
            "fare",
            "status",
            "vehicle",
            "pickup_eta",
            "dropoff_eta",
            "leg_m",
        ]
        read_only_fields = fields


class CarpoolRequestSerializer(serializers.ModelSerializer):
    offers = DriverOfferSerializer(many=True, read_only=True)
    passenger_username = serializers.CharField(
        source="passenger.username", read_only=True
    )
    pickup_node_name = serializers.CharField(source="pickup_node.name", read_only=True)
    destination_node_name = serializers.CharField(
        source="destination_node.name", read_only=True
    )
    requested_departure = serializers.DateTimeField(required=True)

    class Meta:
        model = CarpoolRequest
        fields = [
            "id",
            "passenger_username",
            "pickup_node",
            "pickup_node_name",
            "destination_node",
            "destination_node_name",
            "requested_departure",
            "status",
            "offers",
            "created_at",
        ]
        read_only_fields = ["status", "offers"]

    def create(self, validated_data):
        return services.submit_request(
            validated_data.pop("passenger"), **validated_data
        )
