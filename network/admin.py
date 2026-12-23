from django.contrib import admin

from .models import Edge, Node


@admin.register(Node)
class NodeAdmin(admin.ModelAdmin):
    search_fields = ("name",)
    ordering = ("name",)

    def get_outgoing_edges(self, obj):
        edges = obj.outgoing_edges.all()
        return ", ".join([str(e.destination.name) for e in edges]) or "None"

    get_outgoing_edges.short_description = "Connects To"

    list_display = ("id", "name", "description", "get_outgoing_edges", "created_at")


@admin.register(Edge)
class EdgeAdmin(admin.ModelAdmin):
    list_display = (
        "id",
        "source",
        "arrow",
        "destination",
        "distance_m",
        "travel_seconds",
        "reviewed",
    )
    search_fields = ("source__name", "destination__name")
    autocomplete_fields = ("source", "destination")

    def arrow(self, obj):
        return "→"

    arrow.short_description = ""
