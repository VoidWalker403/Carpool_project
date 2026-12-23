from django.contrib import admin
from django.contrib.auth import views as auth_views
from django.db import connection, DatabaseError
from django.http import JsonResponse
from django.urls import path, include
from django.views.generic import RedirectView
from accounts.views import CarpoolLoginView
from accounts.views_redirect import post_login_redirect
from network.views import NodeListView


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
    path("api/trips/", include("trips.urls")),
    path("api/stops/", NodeListView.as_view(), name="api_stops"),
]
