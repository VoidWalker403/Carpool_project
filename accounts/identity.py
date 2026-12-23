from datetime import timedelta
from django import forms
from django.conf import settings
from django.contrib import messages
from django.contrib.auth.decorators import login_required
from django.contrib.auth.forms import UserCreationForm, PasswordResetForm
from django.contrib.auth.models import User, Group
from django.contrib.auth.views import PasswordResetView
from django.core import signing
from django.core.mail import send_mail
from django.db import transaction, IntegrityError
from django.http import HttpResponse, JsonResponse
from django.shortcuts import render, redirect
from django.urls import reverse
from django.utils import timezone
from django.views.decorators.cache import never_cache
from django.views.decorators.http import require_POST
from allauth.account.models import EmailAddress
from .models import Invitation, MemberPreferences, DriverApproval
from .views import attempt_allowed
from .decorators import driver_required


def preferences(request):
    return {
        "open_signup": settings.CARPOOL_OPEN_REGISTRATION,
        "support_email": settings.SUPPORT_EMAIL,
        "service_zone": settings.TIME_ZONE,
        "public_origin": settings.PUBLIC_ORIGIN,
    }


def invitation_url(invite):
    token = signing.dumps(
        [invite.pk, invite.email, invite.role, invite.issued_at.isoformat()],
        salt="member-invite",
    )
    return settings.PUBLIC_ORIGIN + reverse("join", args=[token])


def send_invitation(invite):
    return send_mail(
        "Join Carpool",
        f"Your {invite.get_role_display().lower()} invitation expires after 48 hours. "
        f"Choose your own sign-in details here.\n\n{invitation_url(invite)}\n\nIgnore this if you did not request access.",
        settings.DEFAULT_FROM_EMAIL,
        [invite.email],
    )


@never_cache
def join(request, token):
    if request.user.is_authenticated:
        return redirect("post_login")
    if request.method == "POST" and not attempt_allowed(request, "invitation", 15):
        return HttpResponse("Too many requests.", status=429)
    try:
        pk, email, role, issued = signing.loads(
            token, salt="member-invite", max_age=48 * 3600
        )
    except (signing.BadSignature, ValueError, TypeError):
        return render(request, "registration/expired.html", status=410)
    form = UserCreationForm(request.POST if request.method == "POST" else None)
    with transaction.atomic():
        invite = (
            Invitation.objects.select_for_update()
            .filter(
                pk=pk,
                email=email,
                role=role,
                revoked=False,
                issued_at__gte=timezone.now() - timedelta(hours=48),
                accepted_at=None,
            )
            .first()
        )
        if (
            not invite
            or issued != invite.issued_at.isoformat()
            or role not in ("Drivers", "Passengers")
            or User.objects.filter(email__iexact=email).exists()
            or EmailAddress.objects.filter(email__iexact=email).exists()
        ):
            return render(request, "registration/expired.html", status=410)
        if request.method == "POST" and form.is_valid():
            try:
                with transaction.atomic():
                    user = form.save(commit=False)
                    user.email = email
                    user.save()
                    user.groups.add(Group.objects.get_or_create(name=role)[0])
                    EmailAddress.objects.create(
                        user=user, email=email, verified=True, primary=True
                    )
                    invite.accepted_at = timezone.now()
                    invite.save(update_fields=["accepted_at"])
            except IntegrityError:
                form.add_error(
                    None, "This username or invitation has already been used."
                )
            else:
                messages.success(request, "Email verified. You can now sign in.")
                return redirect("login")
    return render(
        request,
        "registration/action.html",
        {
            "heading": f"Join as a {invite.get_role_display().lower()}",
            "form": form,
            "action": "Verify email and create account",
        },
    )


class VerifiedRecovery(PasswordResetForm):
    def get_users(self, email):
        verified = EmailAddress.objects.filter(
            email__iexact=email, verified=True
        ).values("user_id")
        candidates = User.objects.filter(
            is_active=True,
            is_staff=False,
            is_superuser=False,
            email__iexact=email,
            pk__in=verified,
        )
        # Legacy social-only users can set a password after proving verified mailbox access.
        return list(candidates) if candidates.count() == 1 else []


class RecoveryView(PasswordResetView):
    form_class = VerifiedRecovery
    template_name = "registration/action.html"
    extra_context = {"heading": "Recover access", "action": "Send recovery link"}
    email_template_name = "registration/recovery.txt"
    extra_email_context = {"origin": settings.PUBLIC_ORIGIN}

    def post(self, request, *args, **kwargs):
        if not attempt_allowed(request, "recover", 6):
            return HttpResponse("Try again later.", status=429)
        return super().post(request, *args, **kwargs)


@login_required
@never_cache
def profile(request):
    prefs, _ = MemberPreferences.objects.get_or_create(user=request.user)
    verified = EmailAddress.objects.filter(
        user=request.user, email__iexact=request.user.email, verified=True
    ).exists()
    if request.method == "POST":
        if request.POST.get("action") == "close":
            prefs.closure_requested = timezone.now()
            prefs.email_updates = False
            messages.info(request, "Account closure submitted for operator review.")
        elif request.POST.get("action") == "mail":
            prefs.email_updates = (
                verified
                and request.POST.get("mail") == "on"
                and not prefs.closure_requested
            )
            messages.success(request, "Preferences saved.")
        prefs.save()
        return redirect("profile")
    return render(
        request,
        "registration/profile.html",
        {
            "prefs": prefs,
            "verified": verified,
            "driver": request.user.groups.filter(name="Drivers").exists(),
        },
    )


@login_required
@require_POST
@never_cache
def export(request):
    from trips.models import CarpoolRequest, Trip, TripReport, BookingNotice

    user = request.user
    response = JsonResponse(
        {
            "username": user.username,
            "email": user.email,
            "rides": list(
                Trip.objects.filter(driver=user).values(
                    "id",
                    "start_node__name",
                    "end_node__name",
                    "status",
                    "departure_time",
                )
            ),
            "requests": list(
                CarpoolRequest.objects.filter(passenger=user).values(
                    "id",
                    "pickup_node__name",
                    "destination_node__name",
                    "status",
                    "requested_departure",
                    "confirmed_offer__fare",
                )
            ),
            "reports": list(
                TripReport.objects.filter(reporter=user).values(
                    "trip_id", "category", "description", "status"
                )
            ),
            "updates": list(
                BookingNotice.objects.filter(recipient=user).values(
                    "message", "created_at"
                )
            ),
        }
    )
    response["Content-Disposition"] = 'attachment; filename="carpool-account.json"'
    return response


class VehicleForm(forms.Form):
    vehicle_description = forms.CharField(
        max_length=120, label="Make, model and colour"
    )
    registration_mark = forms.CharField(max_length=24, label="Registration mark")


@driver_required
@transaction.atomic
def vehicle(request):
    driver = User.objects.select_for_update().get(pk=request.user.pk)
    obj = DriverApproval.objects.select_for_update().filter(driver=driver).first()
    form = VehicleForm(
        request.POST if request.method == "POST" else None,
        initial=vars(obj) if obj else None,
    )
    if request.method == "POST" and form.is_valid():
        if driver.trips.filter(status__in=["active", "in_progress"]).exists():
            form.add_error(
                None, "Finish or cancel open rides before changing vehicles."
            )
        else:
            DriverApproval.objects.update_or_create(
                driver=driver,
                defaults={**form.cleaned_data, "approved": False, "reviewed_by": None},
            )
            messages.success(request, "Vehicle submitted for operator review.")
            return redirect("driver_dashboard")
    return render(
        request,
        "registration/action.html",
        {
            "heading": "Your vehicle",
            "form": form,
            "action": "Submit for review",
            "detail": "Submitting a vehicle resets its approval. An operator must review it before you publish rides.",
        },
    )
