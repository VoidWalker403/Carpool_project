from io import StringIO
from allauth.account.models import EmailAddress
from django.contrib.auth.models import User
from django.core.management import call_command
from django.core.management.base import CommandError
from django.test import TestCase, override_settings

from .models import ServiceStatus


class LaunchTests(TestCase):
    @override_settings(CARPOOL_START_PAUSED=True)
    def test_new_service_starts_paused_and_respects_existing_choice(self):
        service = ServiceStatus.get_status()
        self.assertFalse(service.is_active)
        service.is_active = True
        service.save()
        self.assertTrue(ServiceStatus.get_status().is_active)

    @override_settings(CARPOOL_REQUIRE_VERIFIED_MEMBER=True)
    def test_production_member_needs_matching_verified_address(self):
        user = User.objects.create_user(
            "legacy", email="legacy@example.org", password="example-account-88007"
        )
        creds = dict(username=user.username, password="example-account-88007")
        self.assertFalse(self.client.login(**creds))
        email = EmailAddress.objects.create(user=user, email=user.email, verified=True)
        self.assertTrue(self.client.login(**creds))
        self.assertEqual(self.client.get("/account/").status_code, 200)
        email.verified = False
        email.save()
        self.assertEqual(self.client.get("/account/").status_code, 302)

    def test_preflight_fails_closed_without_modifying_records(self):
        with self.assertRaises(CommandError) as result:
            call_command("pilot_check", stdout=StringIO())
        for part in (
            "authenticator",
            "reviewed roads",
            "verified passenger",
            "reviewed vehicle",
        ):
            self.assertIn(part, str(result.exception))
        self.assertFalse(ServiceStatus.objects.exists())

    @override_settings(CARPOOL_START_PAUSED=True)
    def test_admin_gate_blocks_opening_but_allows_suspension(self):
        from unittest.mock import patch
        from .admin import ServiceForm

        item = ServiceStatus.get_status()
        with patch("core.admin.blockers", return_value=["Check roads."]):
            form = ServiceForm({"is_active": "on"}, instance=item)
            self.assertFalse(form.is_valid())
            self.assertIn("Check roads.", form.non_field_errors())
            self.assertTrue(
                ServiceForm(
                    {"suspended_reason": "Maintenance"}, instance=item
                ).is_valid()
            )
        with patch("core.admin.blockers", return_value=[]):
            self.assertTrue(ServiceForm({"is_active": "on"}, instance=item).is_valid())
