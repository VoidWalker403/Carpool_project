from django.contrib.auth.decorators import login_required
from django.shortcuts import redirect


@login_required
def post_login_redirect(request):
    if request.user.is_staff:
        return redirect("admin:index")
    if request.user.groups.filter(name="Drivers").exists():
        return redirect("driver_dashboard")
    if request.user.groups.filter(name="Passengers").exists():
        return redirect("passenger_dashboard")
    return redirect("choose_role")
