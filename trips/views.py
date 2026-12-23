from django.shortcuts import get_object_or_404, render
from rest_framework import generics
from rest_framework.views import APIView
from rest_framework.response import Response
from rest_framework.permissions import IsAuthenticated, BasePermission

from .models import Trip, CarpoolRequest
from .serializers import TripSerializer, UpdateCurrentNodeSerializer, CarpoolRequestSerializer, DriverOfferSerializer
from . import services


class DriverPermission(BasePermission):
    def has_permission(self, request, view):
        return request.user.is_authenticated and request.user.groups.filter(name="Drivers").exists()


class PassengerPermission(BasePermission):
    def has_permission(self, request, view):
        return request.user.is_authenticated and request.user.groups.filter(name="Passengers").exists()


class PublishTripView(generics.CreateAPIView):
    serializer_class = TripSerializer
    permission_classes = [DriverPermission]

    def perform_create(self, serializer):
        serializer.save(driver=self.request.user)


class MyTripsView(generics.ListAPIView):
    serializer_class = TripSerializer
    permission_classes = [DriverPermission]

    def get_queryset(self):
        return Trip.objects.filter(driver=self.request.user).select_related(
            "driver", "start_node", "end_node", "current_node"
        ).prefetch_related("route_nodes__node").order_by("-created_at")


class CancelTripView(APIView):
    permission_classes = [DriverPermission]

    def post(self, request, trip_id):
        services.cancel_trip(request.user, trip_id)
        return Response({"message": "Trip cancelled."})


class StartTripView(APIView):
    permission_classes = [DriverPermission]

    def post(self, request, trip_id):
        trip = services.start_trip(request.user, trip_id)
        return Response({"status": trip.status})


class UpdateCurrentNodeView(APIView):
    permission_classes = [DriverPermission]

    def post(self, request, trip_id):
        serializer = UpdateCurrentNodeSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        trip = services.advance_trip(request.user, trip_id, serializer.validated_data["node_id"])
        return Response({"status": trip.status, "current_node": trip.current_node_id})


class SubmitCarpoolRequestView(generics.CreateAPIView):
    serializer_class = CarpoolRequestSerializer
    permission_classes = [PassengerPermission]

    def perform_create(self, serializer):
        serializer.save(passenger=self.request.user)


class MyRequestsView(generics.ListAPIView):
    serializer_class = CarpoolRequestSerializer
    permission_classes = [PassengerPermission]

    def get_queryset(self):
        return CarpoolRequest.objects.filter(passenger=self.request.user).select_related(
            "passenger", "pickup_node", "destination_node"
        ).prefetch_related("offers__trip__driver").order_by("-created_at")


class ViewOffersView(generics.RetrieveAPIView):
    serializer_class = CarpoolRequestSerializer
    permission_classes = [PassengerPermission]

    def get_object(self):
        return get_object_or_404(CarpoolRequest, pk=self.kwargs["request_id"], passenger=self.request.user)


class ConfirmOfferView(APIView):
    permission_classes = [PassengerPermission]

    def post(self, request, request_id, offer_id):
        offer = services.confirm_offer(request.user, request_id, offer_id)
        return Response(DriverOfferSerializer(offer).data)


class CancelCarpoolRequestView(APIView):
    permission_classes = [PassengerPermission]

    def post(self, request, request_id):
        services.cancel_request(request.user, request_id)
        return Response({"message": "Request cancelled."})


class IncomingRequestsView(APIView):
    permission_classes = [DriverPermission]

    def get(self, request, trip_id):
        trip = get_object_or_404(Trip, pk=trip_id, driver=request.user)
        requests = services.incoming_requests(trip)
        return Response([{
            "id": r.pk, "pickup_node": r.pickup_node.name, "destination_node": r.destination_node.name,
            "requested_departure": r.requested_departure, "extra_hops": r.extra_hops, "quote": str(r.quote)
        } for r in requests])


class MakeOfferView(APIView):
    permission_classes = [DriverPermission]

    def post(self, request, trip_id, request_id):
        offer = services.make_offer(request.user, trip_id, request_id)
        return Response(DriverOfferSerializer(offer).data, status=201)


class DriverTripSummaryView(APIView):
    permission_classes = [DriverPermission]

    def get(self, request, trip_id):
        trip = get_object_or_404(Trip, pk=trip_id, driver=request.user)
        return Response({"trip": TripSerializer(trip).data, "offers": DriverOfferSerializer(trip.driver_offers.all(), many=True).data})
