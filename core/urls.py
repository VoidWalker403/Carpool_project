from django.contrib import admin
from django.contrib.auth import views as auth_views
from django.db import connection, DatabaseError
from django.http import JsonResponse
from django.urls import path, include
from django.views.generic import RedirectView
from accounts.views import CarpoolLoginView
from accounts.views_redirect import post_login_redirect
from network.views import NodeListView
from trips import support_views, journey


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
    path("health/", health, name="health"),
    path("admin/", admin.site.urls),
    path("login/", CarpoolLoginView.as_view(), name="login"),
    path("logout/", auth_views.LogoutView.as_view(), name="logout"),
    path("post-login/", post_login_redirect, name="post_login"),
    path("", include("accounts.urls")),
    path("", include("accounts.identity_urls")),
    path("api/trips/", include("trips.urls")),
    path("journey/<int:pk>/", journey.journey,name="journey"),
    path("journey/<int:pk>/share/", journey.sharing,name="sharing"),
    path("shared/<str:token>/",journey.shared_progress,name="shared_progress"),
    path("updates/", support_views.notices, name="notices"),
    path("updates/read/", support_views.mark_notices_read, name="mark_notices_read"),
    path("support/", support_views.support, name="support"),
    path("support/trip/<int:trip_id>/", support_views.report_trip, name="report_trip"),
    path("api/stops/", NodeListView.as_view(), name="api_stops"),
]
