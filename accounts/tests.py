from django.contrib.auth import get_user_model
from django.contrib.auth.models import Group
from django.core.cache import cache
from django.test import TestCase, Client, override_settings
from django.urls import reverse


class AccountTests(TestCase):
    def setUp(self):
        cache.clear()

    @override_settings(CARPOOL_OPEN_REGISTRATION=True)
    def test_signup_creates_role_and_logs_in(self):
        client = Client()
        response = client.post(reverse("signup"), {
            "username": "new-passenger", "email": "test@example.invalid", "role": "Passengers",
            "password1": "Test-Strong-Passphrase-97!", "password2": "Test-Strong-Passphrase-97!",
        }, follow=True)
        self.assertContains(response, "Find your next ride")
        self.assertTrue(get_user_model().objects.get(username="new-passenger").groups.filter(name="Passengers").exists())

    @override_settings(CARPOOL_OPEN_REGISTRATION=False)
    def test_closed_registration_returns_403(self):
        self.assertEqual(self.client.get(reverse("signup")).status_code, 403)

    def test_unassigned_user_can_choose_role_without_redirect_loop(self):
        user = get_user_model().objects.create_user(username="legacy-user", password="test-pass-93")
        self.client.force_login(user)
        self.assertRedirects(self.client.get(reverse("post_login")), reverse("choose_role"))
        self.assertContains(self.client.post(reverse("choose_role"), {"role": "Drivers"}, follow=True), "Driver dashboard")
        self.assertEqual(self.client.get(reverse("passenger_dashboard")).status_code, 403)

    def test_logout_requires_post(self):
        user = get_user_model().objects.create_user(username="test", password="test-pass-93")
        self.client.force_login(user)
        self.assertEqual(self.client.get(reverse("logout")).status_code, 405)
        self.assertRedirects(self.client.post(reverse("logout")), reverse("login"))

    def test_health(self):
        self.assertJSONEqual(self.client.get(reverse("health")).content, {"status": "ok"})

    def test_legacy_location_endpoint_does_not_store_coordinates(self):
        from .models import LiveLocation
        user = get_user_model().objects.create_user(username="test", password="test-pass-93")
        self.client.force_login(user)
        response = self.client.post(reverse("update_live_location"), {"lat": 12, "lng": 15})
        self.assertEqual(response.status_code, 410)
        self.assertFalse(LiveLocation.objects.exists())
