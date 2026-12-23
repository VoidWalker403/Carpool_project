from datetime import timedelta
from urllib.parse import urlsplit

from allauth.account.models import EmailAddress
from django.contrib.auth.models import User, Group
from django.core import mail
from django.core.cache import cache
from django.test import TestCase, override_settings
from django.urls import reverse
from django.utils import timezone
from django_otp.plugins.otp_totp.models import TOTPDevice
from django_otp.oath import totp

from .identity import invitation_url, send_invitation
from .models import DriverApproval, Invitation


class IdentityTests(TestCase):
    def setUp(self):
        cache.clear()
        self.user = User.objects.create_user(
            "member", email="member@example.org", password="a long passphrase 145!"
        )
        self.invite = Invitation.objects.create(
            email="invited@example.org", role="Passengers"
        )
        self.link = urlsplit(invitation_url(self.invite)).path

    @override_settings(CARPOOL_OPEN_REGISTRATION=False)
    def test_invite_bound_to_role_and_mailbox(self):
        send_invitation(self.invite)
        self.assertIn(self.link, mail.outbox[0].body)
        response = self.client.post(
            self.link,
            {
                "username": "invited",
                "role": "Drivers",
                "email": "other@example.org",
                "password1": "Very different 9569!",
                "password2": "Very different 9569!",
            },
        )
        self.assertRedirects(response, reverse("login"))
        invited = User.objects.get(username="invited")
        self.assertTrue(invited.groups.filter(name="Passengers").exists())
        self.assertTrue(
            EmailAddress.objects.filter(
                user=invited, verified=True, email=self.invite.email
            ).exists()
        )
        self.assertEqual(self.client.get(self.link).status_code, 410)

    def test_revoked_expired_and_tampered(self):
        self.assertEqual(self.client.get(self.link[:-1] + "invalid/").status_code, 410)
        self.invite.revoked = True
        self.invite.save()
        self.assertEqual(self.client.get(self.link).status_code, 410)
        self.invite.revoked = False
        self.invite.issued_at = timezone.now() - timedelta(days=4)
        self.invite.save()
        self.assertEqual(
            self.client.get(urlsplit(invitation_url(self.invite)).path).status_code, 410
        )

    def test_verified_recovery_invalidates_previous_session(self):
        self.client.force_login(self.user)
        from django.test import Client

        c = Client()
        c.post(reverse("password_reset"), {"email": self.user.email})
        self.assertFalse(mail.outbox)
        EmailAddress.objects.create(
            user=self.user, email=self.user.email, verified=True
        )
        c.post(reverse("password_reset"), {"email": self.user.email})
        link = urlsplit(mail.outbox[0].body.splitlines()[2]).path
        response = c.get(link)
        self.assertEqual(response.status_code, 302)
        result = c.post(
            response.url,
            {"new_password1": "new-Phrase-2351$", "new_password2": "new-Phrase-2351$"},
        )
        self.assertRedirects(result, reverse("login"))
        self.assertEqual(self.client.get(reverse("profile")).status_code, 302)
        self.assertEqual(c.get(link).status_code, 200)
        self.assertContains(c.get(link), "invalid or expired")

    def test_admin_requires_second_factor(self):
        self.user.is_staff = True
        self.user.is_superuser = True
        self.user.save()
        device = TOTPDevice.objects.create(user=self.user, name="Test", confirmed=True)
        self.client.force_login(self.user)
        self.assertEqual(self.client.get("/admin/").status_code, 302)
        self.client.logout()
        data = {
            "username": self.user.username,
            "password": "a long passphrase 145!",
            "next": "/admin/",
        }
        self.assertEqual(self.client.post("/admin/login/", data).status_code, 200)
        data["otp_device"] = device.persistent_id
        data["otp_token"] = str(totp(device.bin_key))
        self.assertRedirects(self.client.post("/admin/login/", data), "/admin/")

    def test_driver_vehicle_update_resets_approval(self):
        self.user.groups.add(Group.objects.create(name="Drivers"))
        obj = DriverApproval.objects.create(driver=self.user, approved=True)
        self.client.force_login(self.user)
        self.client.post(
            reverse("vehicle"),
            {
                "vehicle_description": "Sky blue hatchback",
                "registration_mark": "DEMO123",
            },
        )
        obj.refresh_from_db()
        self.assertFalse(obj.approved)
        self.assertEqual(obj.registration_mark, "DEMO123")

    def test_profile_and_export(self):
        self.client.force_login(self.user)
        self.assertContains(self.client.get(reverse("profile")), "Your data")
        self.assertEqual(
            self.client.post(reverse("export")).json()["email"], self.user.email
        )
        self.assertEqual(self.client.get(reverse("export")).status_code, 405)

    def test_operations_requires_verified_staff(self):
        self.user.is_staff = True
        self.user.is_superuser = True
        self.user.save()
        self.client.force_login(self.user)
        url = reverse("overview")
        self.assertEqual(self.client.get(url).status_code, 302)
        device = TOTPDevice.objects.create(user=self.user, name="Test", confirmed=True)
        session = self.client.session
        session["otp_device_id"] = device.persistent_id
        session.save()
        self.assertContains(self.client.get(url), "Operator queue")
        self.assertEqual(self.client.get(reverse("ready")).status_code, 200)
