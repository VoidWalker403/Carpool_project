from django_otp.admin import OTPAdminSite
from django.http import HttpResponse


class OperatorSite(OTPAdminSite):
    site_header = "Carpool operations"
    site_title = "Carpool operations"

    def __init__(self):
        super().__init__(name="admin")

    def login(self, request, extra_context=None):
        from accounts.views import attempt_allowed

        if request.method == "POST" and not attempt_allowed(request, "admin", 12):
            return HttpResponse("Please try again in five minutes.", status=429)
        return super().login(request, extra_context)
