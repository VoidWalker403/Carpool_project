from django.urls import path
from . import views

urlpatterns = [
    path("signup/", views.signup, name="signup"),
    path("choose-role/", views.choose_role, name="choose_role"),
    path("driver/", views.driver_dashboard, name="driver_dashboard"),
    path("passenger/", views.passenger_dashboard, name="passenger_dashboard"),
    path("driver/offer-ride/", views.offer_ride, name="offer_ride"),
    path("driver/update-location/", views.update_live_location, name="update_live_location"),
    path("driver/trips/<int:trip_id>/", views.trip_detail, name="web_trip_detail"),
    path("driver/trips/<int:trip_id>/offer/<int:request_id>/", views.web_offer, name="web_offer"),
    path("driver/trips/<int:trip_id>/start/", views.web_start_trip, name="web_start_trip"),
    path("driver/trips/<int:trip_id>/advance/<int:node_id>/", views.web_advance_trip, name="web_advance_trip"),
    path("driver/trips/<int:trip_id>/cancel/", views.web_cancel_trip, name="web_cancel_trip"),
    path("passenger/request/", views.request_ride, name="request_ride"),
    path("passenger/requests/<int:request_id>/confirm/<int:offer_id>/", views.web_confirm, name="web_confirm"),
    path("passenger/requests/<int:request_id>/cancel/", views.web_cancel_request, name="web_cancel_request"),
]
