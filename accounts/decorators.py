from functools import wraps
from django.contrib.auth.decorators import login_required
from django.core.exceptions import PermissionDenied


def role_required(name):
    def decorate(view):
        @login_required
        @wraps(view)
        def wrapper(request, *args, **kwargs):
            if not request.user.groups.filter(name=name).exists():
                raise PermissionDenied("This page requires a different carpool role.")
            return view(request, *args, **kwargs)
        return wrapper
    return decorate


driver_required = role_required("Drivers")
passenger_required = role_required("Passengers")
