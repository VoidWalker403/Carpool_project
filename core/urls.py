from django.contrib import admin
from django.contrib.auth import views as auth_views
from django.db import DatabaseError, connection
from django.http import JsonResponse
from django.urls import include, path
from django.views.generic import RedirectView, TemplateView

from accounts.views import CarpoolLoginView
from accounts.views_redirect import post_login_redirect
from core.operations import overview, ready
from network.views import NodeListView
from trips import billing, journey, support_views


def health(request):
    try:
        with connection.cursor() as cursor:
            cursor.execute("SELECT 1")
            cursor.fetchone()
    except DatabaseError:
        return JsonResponse({"status": "unavailable"}, status=503)
    return JsonResponse({"status": "ok"})


urlpatterns = [
    path("", RedirectView.as_view(pattern_name="post_login", permanent=False)),
    path("ready/", ready, name="ready"),
    path("operations/", overview, name="overview"),
    path(
        "sw.js",
        TemplateView.as_view(
            template_name="sw.js", content_type="application/javascript"
        ),
        name="sw",
    ),
    path("health/", health, name="health"),
    path("admin/", admin.site.urls),
    path("login/", CarpoolLoginView.as_view(), name="login"),
    path("logout/", auth_views.LogoutView.as_view(), name="logout"),
    path("post-login/", post_login_redirect, name="post_login"),
    path("", include("accounts.urls")),
    path("", include("accounts.identity_urls")),
    path("api/trips/", include("trips.urls")),
    path("journey/<int:pk>/", journey.journey, name="journey"),
    path("journey/<int:pk>/share/", journey.sharing, name="sharing"),
    path("shared/<str:token>/", journey.shared_progress, name="shared_progress"),
    path("contributions/", billing.statement, name="statement"),
    path("contributions/<int:pk>/checkout/", billing.checkout, name="checkout"),
    path("hooks/razorpay/", billing.webhook, name="payment_webhook"),
    path("updates/", support_views.notices, name="notices"),
    path("updates/read/", support_views.mark_notices_read, name="mark_notices_read"),
    path("support/", support_views.support, name="support"),
    path("support/trip/<int:trip_id>/", support_views.report_trip, name="report_trip"),
    path("api/stops/", NodeListView.as_view(), name="api_stops"),
]
