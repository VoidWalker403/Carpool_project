from django.contrib.auth import views
from django.urls import path, reverse_lazy
from . import identity

urlpatterns = [
    path("join/<str:token>/", identity.join, name="join"),
    path("account/", identity.profile, name="profile"),
    path("account/export/", identity.export, name="export"),
    path("account/vehicle/", identity.vehicle, name="vehicle"),
    path(
        "account/password/",
        views.PasswordChangeView.as_view(
            template_name="registration/action.html",
            extra_context={
                "heading": "Change password",
                "action": "Change password and revoke other sessions",
            },
            success_url=reverse_lazy("profile"),
        ),
        name="change_password",
    ),
    path("recover/", identity.RecoveryView.as_view(), name="password_reset"),
    path(
        "recover/sent/",
        views.PasswordResetDoneView.as_view(template_name="registration/sent.html"),
        name="password_reset_done",
    ),
    path(
        "reset/<uidb64>/<token>/",
        views.PasswordResetConfirmView.as_view(
            template_name="registration/action.html",
            extra_context={
                "heading": "Choose a password",
                "action": "Save new password",
            },
            success_url=reverse_lazy("login"),
        ),
        name="password_reset_confirm",
    ),
]
