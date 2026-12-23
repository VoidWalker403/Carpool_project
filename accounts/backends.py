from allauth.account.models import EmailAddress
from django.conf import settings
from django.contrib.auth.backends import ModelBackend


class MemberBackend(ModelBackend):
    """Re-check mailbox eligibility at sign-in and on each session lookup."""

    def user_can_authenticate(self, user):
        if not super().user_can_authenticate(user):
            return False
        if user.is_staff or not settings.CARPOOL_REQUIRE_VERIFIED_MEMBER:
            return True
        return bool(user.email) and EmailAddress.objects.filter(
            user=user, verified=True, email__iexact=user.email
        ).exists()
