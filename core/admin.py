from django import forms
from django.conf import settings
from django.contrib import admin
from django.utils.html import format_html

from .management.commands.pilot_check import blockers
from .models import ServiceStatus


class ServiceForm(forms.ModelForm):
    class Meta:
        model = ServiceStatus
        fields = ["is_active", "suspended_reason"]

    def clean(self):
        fields = super().clean()
        # Never prevent suspension. Only enforce the launch check on activation.
        if fields.get("is_active") and settings.CARPOOL_START_PAUSED:
            problems = list(blockers())
            if problems:
                raise forms.ValidationError(problems)
        return fields


@admin.register(ServiceStatus)
class ServiceStatusAdmin(admin.ModelAdmin):
    form = ServiceForm
    list_display = ("status_display", "suspended_reason", "updated_at")
    fields = ("is_active", "suspended_reason")

    def get_changeform_initial_data(self, request):
        return {"is_active": not settings.CARPOOL_START_PAUSED}

    def save_model(self, request, obj, form, change):
        if not change:
            obj.pk = 1
        super().save_model(request, obj, form, change)

    @admin.display(description="Service status")
    def status_display(self, obj):
        colour, label = ("green", "Active") if obj.is_active else ("red", "Suspended")
        return format_html('<strong style="color:{}">{}</strong>', colour, label)

    def has_add_permission(self, request):
        return not ServiceStatus.objects.exists()

    def has_delete_permission(self, request, obj=None):
        return False
