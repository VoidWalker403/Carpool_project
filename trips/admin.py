from django.db import transaction
from django.contrib import admin
from django.utils.html import format_html

from .models import CarpoolRequest, DriverOffer, Trip, TripRoute


class ReadOnlyAdmin(admin.ModelAdmin):
    def has_add_permission(self, request):
        return False

    def has_change_permission(self, request, obj=None):
        return False

    def has_delete_permission(self, request, obj=None):
        return False


class TripRouteInline(admin.TabularInline):
    model = TripRoute
    extra = 0
    readonly_fields = ("node", "order", "visited")
    can_delete = False

    def has_add_permission(self, request, obj=None):
        return False


@admin.register(Trip)
class TripAdmin(ReadOnlyAdmin):
    list_display = (
        "id",
        "driver",
        "start_node",
        "end_node",
        "current_node",
        "max_passengers",
        "status_display",
        "created_at",
    )
    list_filter = ("status",)
    search_fields = ("driver__username",)
    readonly_fields = ("driver", "start_node", "end_node", "current_node", "created_at")
    inlines = [TripRouteInline]

    def status_display(self, obj):
        colors = {
            "active": "green",
            "in_progress": "blue",
            "completed": "grey",
            "cancelled": "red",
        }
        color = colors.get(obj.status, "black")
        return format_html(
            '<span style="color:{}; font-weight:bold;">{}</span>',
            color,
            obj.status.upper(),
        )

    status_display.short_description = "Status"

    def get_queryset(self, request):
        qs = super().get_queryset(request)
        return qs.select_related("driver", "start_node", "end_node", "current_node")


@admin.register(CarpoolRequest)
class CarpoolRequestAdmin(ReadOnlyAdmin):
    list_display = (
        "id",
        "passenger",
        "pickup_node",
        "destination_node",
        "status",
        "created_at",
    )
    list_filter = ("status",)
    readonly_fields = (
        "passenger",
        "pickup_node",
        "destination_node",
        "confirmed_offer",
    )


@admin.register(DriverOffer)
class DriverOfferAdmin(ReadOnlyAdmin):
    list_display = (
        "id",
        "trip",
        "carpool_request",
        "detour_distance",
        "fare",
        "status",
    )
    list_filter = ("status",)
    readonly_fields = (
        "trip",
        "carpool_request",
        "detour_nodes",
        "detour_distance",
        "fare",
    )


from .models import BookingEvent, TripReport


@admin.register(BookingEvent)
class BookingEventAdmin(ReadOnlyAdmin):
    list_display = ("kind", "actor", "trip", "ride_request", "offer", "created_at")
    list_filter = ("kind",)
    search_fields = ("actor__username",)


@admin.register(TripReport)
class TripReportAdmin(admin.ModelAdmin):
    list_display = ("id", "trip", "reporter", "category", "status", "created_at")
    readonly_fields = (
        "trip",
        "reporter",
        "category",
        "description",
        "alert_sent",
        "alert_attempts",
        "alert_retry_at",
        "created_at",
        "updated_at",
    )
    list_filter = ("status", "category")
    search_fields = ("reporter__username",)

    @transaction.atomic
    def save_model(self, request, obj, form, change):
        from .models import BookingNotice

        previous = TripReport.objects.select_for_update().get(pk=obj.pk)
        obj.save(update_fields=["status", "updated_at"])
        if previous.status != obj.status:
            BookingNotice.objects.create(
                recipient_id=previous.reporter_id,
                kind="report_status",
                message=f"Report #{obj.pk} is now {obj.get_status_display().lower()}. Review it in Support.",
            )

    def has_add_permission(self, request):
        return False

    def has_delete_permission(self, request, obj=None):
        return False


from .models import Contribution, ProviderEvent


@admin.register(Contribution)
class ContributionAdmin(ReadOnlyAdmin):
    list_display = (
        "id",
        "reference",
        "state",
        "amount_paise",
        "payment_id",
        "refund_id",
        "updated_at",
    )
    list_filter = ("state",)
    actions = ["queue_refund"]
    search_fields = ("reference", "payment_id", "refund_id")

    def has_refund_permission(self, request):
        return request.user.has_perm("trips.approve_refund")

    @admin.action(
        description="Queue full refund for paid test contributions",
        permissions=["refund"],
    )
    @transaction.atomic
    def queue_refund(self, request, queryset):
        for item in queryset.filter(state=Contribution.State.PAID).select_for_update():
            item.state = Contribution.State.REFUND_DUE
            item.save(update_fields=["state", "updated_at"])
            self.log_change(request, item, "Full refund queued")


@admin.register(ProviderEvent)
class ProviderEventAdmin(ReadOnlyAdmin):
    list_display = ("event_id", "kind", "contribution", "received")
