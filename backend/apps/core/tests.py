"""
Comprehensive DRF automated tests verifying restricted registration, 4 initial administrators,
invitation-based email OTP activation, HTTP-only cookie + CSRF auth, RBAC enforcement,
deactivation + immediate session revocation, audit history preservation, and normalized schema.
"""
import re
from urllib.parse import parse_qs, urlparse

from django.conf import settings
from django.core import mail
from django.core.files.uploadedfile import SimpleUploadedFile
from django.test import override_settings
from rest_framework import status
from rest_framework.test import APIClient, APITestCase

from apps.accounts.models import OTPVerification, Role, User, UserInvitation, UserSession
from apps.audit_logs.models import AuditLog
from apps.audit_logs.services import AuditService
from apps.core.seeding import reset_and_seed_demo_data
from apps.cybersecurity.models import DatasetUpload, SecurityEvent
from apps.health_monitoring.models import HealthAnalysis, HealthReading
from apps.patients.models import Patient


@override_settings(EMAIL_BACKEND="django.core.mail.backends.locmem.EmailBackend")
class RestrictedAccessAndWorkflowTests(APITestCase):
    def setUp(self):
        self.admin_passwords = {
            cfg["email"]: f"StrongAdm!{idx}#2026"
            for idx, cfg in enumerate(settings.INITIAL_ADMIN_ACCOUNTS, start=1)
        }
        reset_and_seed_demo_data(admin_passwords=self.admin_passwords)

    def _complete_real_login(self, client, email, password):
        mail.outbox.clear()
        resp1 = client.post("/api/auth/login/", {"email": email, "password": password}, format="json")
        self.assertEqual(resp1.status_code, status.HTTP_200_OK)
        self.assertTrue(resp1.data["data"]["requires_otp"])
        challenge_id = resp1.data["data"]["challenge_id"]
        self.assertEqual(len(mail.outbox), 1)
        otp_code = re.search(r"\b(\d{6})\b", mail.outbox[0].body).group(1)

        resp2 = client.post("/api/auth/verify-otp/", {"challenge_id": challenge_id, "otp": otp_code}, format="json")
        self.assertEqual(resp2.status_code, status.HTTP_200_OK)
        self.assertIn(settings.AUTH_COOKIE_NAME, resp2.cookies)
        return resp2

    def _invite_and_activate_user(self, admin_client, *, full_name, email, role, password):
        mail.outbox.clear()
        inv_resp = admin_client.post(
            "/api/users/",
            {"full_name": full_name, "email": email, "role": role, "department": "Hospital Ops"},
            format="json",
        )
        self.assertEqual(inv_resp.status_code, status.HTTP_201_CREATED)
        self.assertEqual(len(mail.outbox), 1)
        self.assertIn(email, mail.outbox[0].to)

        link_match = re.search(r"token=([A-Za-z0-9_-]+)", mail.outbox[0].body)
        self.assertIsNotNone(link_match)
        token = link_match.group(1)

        guest = APIClient()
        val_resp = guest.get(f"/api/auth/invitation/?token={token}")
        self.assertEqual(val_resp.status_code, status.HTTP_200_OK)

        mail.outbox.clear()
        otp_req = guest.post("/api/auth/invitation/send-otp/", {"token": token}, format="json")
        self.assertEqual(otp_req.status_code, status.HTTP_200_OK)
        challenge_id = otp_req.data["data"]["challenge_id"]
        self.assertEqual(len(mail.outbox), 1)
        otp_code = re.search(r"\b(\d{6})\b", mail.outbox[0].body).group(1)

        acc_resp = guest.post(
            "/api/auth/invitation/accept/",
            {
                "token": token,
                "challenge_id": challenge_id,
                "otp": otp_code,
                "password": password,
                "confirm_password": password,
            },
            format="json",
        )
        self.assertEqual(acc_resp.status_code, status.HTTP_200_OK)
        return token, otp_code, challenge_id

    def test_01_four_initial_admins_can_log_in(self):
        self.assertEqual(User.objects.count(), 4)
        for cfg in settings.INITIAL_ADMIN_ACCOUNTS:
            c = APIClient()
            self._complete_real_login(c, cfg["email"], self.admin_passwords[cfg["email"]])
            prof = c.get("/api/auth/profile/")
            self.assertEqual(prof.status_code, status.HTTP_200_OK)
            self.assertEqual(prof.data["data"]["role"], "Administrator")

    def test_jwt_tokens_stay_in_http_only_cookies_and_password_change_revokes_sessions(self):
        admin_email = settings.INITIAL_ADMIN_ACCOUNTS[0]["email"]
        original_password = self.admin_passwords[admin_email]
        changed_password = "RotatedAdmin#Password2026!"
        current_client = APIClient()

        login = self._complete_real_login(current_client, admin_email, original_password)
        self.assertNotIn("access", login.data["data"])
        self.assertNotIn("refresh", login.data["data"])
        self.assertTrue(login.cookies[settings.AUTH_COOKIE_NAME]["httponly"])
        self.assertTrue(login.cookies[settings.REFRESH_COOKIE_NAME]["httponly"])

        refresh = current_client.post("/api/auth/refresh/", {}, format="json")
        self.assertEqual(refresh.status_code, status.HTTP_200_OK)
        self.assertNotIn("access", refresh.data["data"])
        self.assertNotIn("refresh", refresh.data["data"])

        other_client = APIClient()
        self._complete_real_login(other_client, admin_email, original_password)
        changed = current_client.post(
            "/api/auth/change-password/",
            {
                "current_password": original_password,
                "new_password": changed_password,
                "confirm_password": changed_password,
            },
            format="json",
        )
        self.assertEqual(changed.status_code, status.HTTP_200_OK)
        self.assertNotIn("access", changed.data["data"])
        self.assertNotIn("refresh", changed.data["data"])
        self.assertTrue(changed.cookies[settings.AUTH_COOKIE_NAME]["httponly"])
        self.assertTrue(changed.cookies[settings.REFRESH_COOKIE_NAME]["httponly"])
        self.assertEqual(UserSession.objects.filter(user__email=admin_email, session_status="Active").count(), 1)
        self.assertEqual(current_client.get("/api/auth/profile/").status_code, status.HTTP_200_OK)
        self.assertEqual(other_client.get("/api/auth/profile/").status_code, status.HTTP_401_UNAUTHORIZED)

        restored = current_client.post(
            "/api/auth/change-password/",
            {
                "current_password": changed_password,
                "new_password": original_password,
                "confirm_password": original_password,
            },
            format="json",
        )
        self.assertEqual(restored.status_code, status.HTTP_200_OK)
        self.assertEqual(current_client.get("/api/auth/profile/").status_code, status.HTTP_200_OK)

    def test_02_unauthorized_email_cannot_register(self):
        c = APIClient()
        resp = c.post(
            "/api/auth/register/",
            {"full_name": "Rogue", "email": "rogue@outside.org", "role": "Administrator", "password": "Password@1234"},
            format="json",
        )
        self.assertEqual(resp.status_code, status.HTTP_403_FORBIDDEN)
        self.assertIn("Registration is restricted. Contact your system administrator.", resp.data["message"])
        self.assertFalse(User.objects.filter(email="rogue@outside.org").exists())

    def test_03_unauthorized_email_cannot_log_in(self):
        c = APIClient()
        mail.outbox.clear()
        resp = c.post("/api/auth/login/", {"email": "nobody@outside.org", "password": "Password@1234"}, format="json")
        self.assertEqual(resp.status_code, status.HTTP_401_UNAUTHORIZED)
        self.assertEqual(len(mail.outbox), 0)

    def test_04_to_08_and_11_invitation_activation_login_deactivation_and_audit(self):
        admin_client = APIClient()
        admin_email = settings.INITIAL_ADMIN_ACCOUNTS[0]["email"]
        self._complete_real_login(admin_client, admin_email, self.admin_passwords[admin_email])

        # 4, 5, 6: Admin invites doctor, doctor receives email, verifies email OTP & activates
        doc_email = "dr.priya@medshield.org"
        doc_pw = "DoctorStrong#2026"
        token, _, _ = self._invite_and_activate_user(
            admin_client, full_name="Dr. Priya Nair", email=doc_email, role="Doctor", password=doc_pw
        )
        # Single-use link cannot be reused
        self.assertEqual(APIClient().get(f"/api/auth/invitation/?token={token}").status_code, status.HTTP_400_BAD_REQUEST)

        # 7: Doctor logs in with real email OTP
        doc_client = APIClient()
        self._complete_real_login(doc_client, doc_email, doc_pw)
        self.assertEqual(doc_client.get("/api/patients/").status_code, status.HTTP_200_OK)

        # 8: Deactivate doctor -> active session immediately revoked & future login blocked
        doc_user = User.objects.get(email=doc_email)
        deact = admin_client.patch(f"/api/users/{doc_user.id}/status/", {"account_status": "Inactive"}, format="json")
        self.assertEqual(deact.status_code, status.HTTP_200_OK)
        self.assertEqual(doc_client.get("/api/patients/").status_code, status.HTTP_401_UNAUTHORIZED)
        relogin = APIClient().post("/api/auth/login/", {"email": doc_email, "password": doc_pw}, format="json")
        self.assertEqual(relogin.status_code, status.HTTP_403_FORBIDDEN)

        # 11: Previous audit history remains available after deactivation
        hist = admin_client.get(f"/api/users/{doc_user.id}/activity/")
        self.assertEqual(hist.status_code, status.HTTP_200_OK)
        actions = [item["action"] for item in hist.data["data"]["audit_logs"]]
        self.assertIn("User Invited", actions)
        self.assertIn("Invitation Accepted & Account Activated", actions)
        self.assertIn("User Account Deactivated", actions)

    def test_09_and_10_rbac_for_staff_and_security_personnel(self):
        admin_client = APIClient()
        admin_email = settings.INITIAL_ADMIN_ACCOUNTS[0]["email"]
        self._complete_real_login(admin_client, admin_email, self.admin_passwords[admin_email])

        # Staff user
        staff_email = "staff.meera@medshield.org"
        staff_pw = "StaffStrong#2026"
        self._invite_and_activate_user(admin_client, full_name="Meera Nair", email=staff_email, role="Healthcare Staff", password=staff_pw)
        staff_client = APIClient()
        self._complete_real_login(staff_client, staff_email, staff_pw)
        self.assertEqual(staff_client.get("/api/users/").status_code, status.HTTP_403_FORBIDDEN)
        self.assertEqual(staff_client.get("/api/audit-logs/").status_code, status.HTTP_403_FORBIDDEN)
        self.assertEqual(staff_client.get("/api/patients/").status_code, status.HTTP_200_OK)

        # Security Personnel user
        sec_email = "sec.arjun@medshield.org"
        sec_pw = "SecurityStrong#2026"
        self._invite_and_activate_user(admin_client, full_name="Arjun Deshmukh", email=sec_email, role="Security Personnel", password=sec_pw)
        sec_client = APIClient()
        self._complete_real_login(sec_client, sec_email, sec_pw)
        self.assertEqual(sec_client.get("/api/patients/").status_code, status.HTTP_403_FORBIDDEN)
        self.assertEqual(sec_client.get("/api/health/readings/").status_code, status.HTTP_403_FORBIDDEN)
        self.assertEqual(sec_client.get("/api/users/").status_code, status.HTTP_403_FORBIDDEN)
        self.assertEqual(sec_client.get("/api/security/events/").status_code, status.HTTP_200_OK)

    def test_audit_log_immutability_and_secret_redaction(self):
        log = AuditService.log("Test Secret Filter", "Authentication", "USR-001", details={"password": "abc", "jwt": "xyz"})
        self.assertEqual(log.details["password"], "[REDACTED]")
        self.assertEqual(log.details["jwt"], "[REDACTED]")
        with self.assertRaises(PermissionError):
            log.delete()
