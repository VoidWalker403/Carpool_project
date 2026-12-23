from django import forms
from django.contrib import messages
from django.contrib.auth.decorators import login_required
from django.core.paginator import Paginator
from django.db.models import Q
from django.shortcuts import render, redirect, get_object_or_404
from django.utils import timezone
from django.views.decorators.http import require_POST

from .models import Trip, TripReport


@login_required
def notices(request):
    return render(
        request,
        "trips/notices.html",
        {
            "notices": Paginator(request.user.booking_notices.all(), 20).get_page(
                request.GET.get("page")
            ),
        },
    )


@login_required
@require_POST
def mark_notices_read(request):
    request.user.booking_notices.filter(read_at__isnull=True).update(
        read_at=timezone.now()
    )
    return redirect("notices")


class TripReportForm(forms.ModelForm):
    class Meta:
        model = TripReport
        fields = ["category", "description"]
        widgets = {"description": forms.Textarea(attrs={"rows": 5, "maxlength": 1000})}


def participant_trips(user):
    return Trip.objects.filter(
        Q(driver=user)
        | Q(
            driver_offers__carpool_request__passenger=user,
            driver_offers__confirmed_for_request__passenger=user,
        )
    ).distinct()


@login_required
def support(request):
    reports = request.user.trip_reports.select_related(
        "trip__start_node", "trip__end_node"
    )
    return render(
        request,
        "trips/support.html",
        {
            "trips": Paginator(
                participant_trips(request.user)
                .select_related("start_node", "end_node")
                .order_by("-created_at"),
                20,
            ).get_page(request.GET.get("page")),
            "reports": Paginator(reports, 20).get_page(request.GET.get("reports_page")),
        },
    )


@login_required
def report_trip(request, trip_id):
    trip = get_object_or_404(participant_trips(request.user), pk=trip_id)
    form = TripReportForm(request.POST if request.method == "POST" else None)
    if request.method == "POST" and form.is_valid():
        from django.db import transaction
        from django.contrib.auth import get_user_model

        with transaction.atomic():
            get_user_model().objects.select_for_update().get(pk=request.user.pk)
            current = TripReport.objects.filter(
                reporter=request.user, trip=trip, status__in=["open", "reviewing"]
            )
            # An active non-safety issue must never block a new safety report.
            if form.cleaned_data["category"] == "safety":
                current = current.filter(category="safety")
            if current.exists():
                form.add_error(None, "A report for this trip is already open.")
            else:
                report = form.save(commit=False)
                report.reporter, report.trip = request.user, trip
                report.save()
                messages.success(
                    request,
                    "Report submitted for operator review. This is not real-time emergency support.",
                )
                return redirect("support")
    return render(request, "trips/report.html", {"trip": trip, "form": form})
