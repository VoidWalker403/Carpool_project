from django.contrib import admin
from django.core.exceptions import ValidationError
from django import forms
from .models import RideOffer, DriverApproval


class DriverApprovalForm(forms.ModelForm):
    class Meta:
        model = DriverApproval
        fields = ["driver", "approved", "vehicle_description", "registration_mark"]

    def clean(self):
        data = super().clean()
        if data.get("approved"):
            driver = data.get("driver")
            if not driver or not driver.groups.filter(name="Drivers").exists():
                raise ValidationError("Approve only users who have the Drivers role.")
            if (
                not data.get("vehicle_description", "").strip()
                or not data.get("registration_mark", "").strip()
            ):
                raise ValidationError(
                    "Record the reviewed vehicle description and registration mark."
                )
        return data


@admin.register(DriverApproval)
class DriverApprovalAdmin(admin.ModelAdmin):
    form = DriverApprovalForm
    list_display = (
        "driver",
        "approved",
        "vehicle_description",
        "reviewed_by",
        "updated_at",
    )
    list_filter = ("approved",)
    search_fields = ("driver__username", "registration_mark")
    readonly_fields = ("reviewed_by", "updated_at")

    def save_model(self, request, obj, form, change):
        obj.reviewed_by = request.user
        super().save_model(request, obj, form, change)

    def has_delete_permission(self, request, obj=None):
        return False


@admin.register(RideOffer)
class LegacyRideOfferAdmin(admin.ModelAdmin):
    """Historical offers from the unused earlier workflow."""

    list_display = ("driver", "from_location", "to_location", "departure_time")

    def has_add_permission(self, request):
        return False

    def has_change_permission(self, request, obj=None):
        return False

    def has_delete_permission(self, request, obj=None):
        return False


from .models import Invitation, MemberPreferences
from django.utils import timezone
from django.contrib import messages
from django.db import transaction


@admin.register(Invitation)
class InvitationAdmin(admin.ModelAdmin):
    list_display = ("email", "role", "issued_at", "issued_by", "accepted_at", "revoked")
    readonly_fields = ("issued_at", "issued_by", "accepted_at")
    actions = ["deliver"]

    def save_model(self, request, obj, form, change):
        obj.email = obj.email.strip().lower()
        if not change:
            obj.issued_by = request.user
        super().save_model(request, obj, form, change)

    @admin.action(
        description="Issue or resend a 48-hour invitation", permissions=["change"]
    )
    def deliver(self, request, queryset):
        from .identity import send_invitation

        for pk in queryset.values_list("pk", flat=True):
            with transaction.atomic():
                invite = (
                    Invitation.objects.select_for_update()
                    .filter(pk=pk, accepted_at=None, revoked=False)
                    .first()
                )
                if not invite:
                    continue
                invite.issued_at, invite.issued_by = timezone.now(), request.user
                invite.save()
                self.log_change(request, invite, "Issued invitation")
            try:
                if not send_invitation(invite):
                    raise OSError()
            except OSError:
                self.message_user(
                    request,
                    "Invitation delivery failed. Reissue after checking SMTP.",
                    messages.ERROR,
                )
            else:
                self.message_user(request, "Invitation submitted to mail backend.")


@admin.register(MemberPreferences)
class PreferenceAdmin(admin.ModelAdmin):
    list_display = ("user", "email_updates", "closure_requested")
    list_filter = ("closure_requested",)
    readonly_fields = list_display

    def has_add_permission(self, request):
        return False

    def has_delete_permission(self, request, obj=None):
        return False
