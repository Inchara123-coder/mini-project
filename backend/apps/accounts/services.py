"""Authentication, Invitation, OTP verification, HTTP-only cookie & UserSession services."""
import hashlib
import secrets
import uuid
from datetime import timedelta

from django.conf import settings
from django.contrib.auth.hashers import check_password, make_password
from django.core.mail import send_mail
from django.utils import timezone
from rest_framework_simplejwt.tokens import RefreshToken

from apps.audit_logs.services import AuditService
from .models import OTPVerification, Role, User, UserInvitation, UserSession


ROLE_LANDING_ROUTES = {
    "Administrator": "dashboard",
    "Doctor": "health-analysis",
    "Healthcare Staff": "patients",
    "Security Personnel": "security-analysis",
}


class AuthService:
    @staticmethod
    def generate_otp_code():
        return f"{secrets.randbelow(1000000):06d}"

    @staticmethod
    def generate_invitation_token():
        return secrets.token_urlsafe(36)

    @staticmethod
    def hash_token(raw_token):
        return hashlib.sha256(str(raw_token).encode("utf-8")).hexdigest()

    @staticmethod
    def hash_session_identifier(raw_jti):
        return hashlib.sha256(str(raw_jti).encode("utf-8")).hexdigest()

    @staticmethod
    def get_role_redirect(role_name):
        return ROLE_LANDING_ROUTES.get(role_name, "dashboard")

    @classmethod
    def create_and_send_otp(cls, user, purpose="login", request=None):
        OTPVerification.objects.filter(user=user, purpose=purpose, is_used=False).update(is_used=True)

        raw_otp = cls.generate_otp_code()
        challenge = OTPVerification.objects.create(
            challenge_id=f"OTP-{uuid.uuid4().hex[:10].upper()}",
            user=user,
            purpose=purpose,
            otp_hash=make_password(raw_otp),
            expires_at=timezone.now() + timedelta(minutes=settings.OTP_EXPIRY_MINUTES),
            ip_address=AuditService.get_client_ip(request),
        )

        purpose_label = {
            "login": "Login Verification",
            "invitation": "Email Verification & Account Activation",
            "password_reset": "Password Reset Verification",
        }.get(purpose, purpose.replace("_", " ").title())

        subject = f"MedShield AI — Your 6-Digit {purpose_label} Code"
        body = (
            f"Hello {user.full_name},\n\n"
            f"Your 6-digit verification code for {purpose_label} is: {raw_otp}\n"
            f"This code expires in {settings.OTP_EXPIRY_MINUTES} minutes and is strictly single-use.\n\n"
            "If you did not initiate this request, contact your system administrator immediately."
        )
        send_mail(subject, body, settings.DEFAULT_FROM_EMAIL, [user.email], fail_silently=False)
        return challenge, raw_otp

    @staticmethod
    def verify_otp_challenge(challenge_id, raw_otp, purpose="login", user=None):
        qs = OTPVerification.objects.select_related("user", "user__role_ref").filter(
            challenge_id=challenge_id, purpose=purpose
        )
        if user is not None:
            qs = qs.filter(user=user)
        challenge = qs.first()
        if not challenge:
            return None, "Invalid or unknown verification challenge."
        if challenge.is_used or challenge.verified_at is not None:
            return None, "This OTP has already been used or invalidated."
        if timezone.now() > challenge.expires_at:
            challenge.is_used = True
            challenge.save(update_fields=["is_used"])
            return None, "OTP has expired. Please request a new code."
        if challenge.attempts >= challenge.max_attempts:
            challenge.is_used = True
            challenge.save(update_fields=["is_used"])
            return None, "Maximum OTP verification attempts exceeded."

        if not check_password(raw_otp, challenge.otp_hash):
            challenge.attempts += 1
            if challenge.attempts >= challenge.max_attempts:
                challenge.is_used = True
            challenge.save(update_fields=["attempts", "is_used"])
            return None, "Invalid OTP code."

        challenge.is_used = True
        challenge.verified_at = timezone.now()
        challenge.save(update_fields=["is_used", "verified_at"])
        return challenge, None

    @classmethod
    def create_user_invitation(cls, *, full_name, email, role_name, department, invited_by, request=None):
        email_clean = email.strip().lower()
        role_obj, _ = Role.objects.get_or_create(role_name=role_name)

        base_username = "".join(ch for ch in email_clean.split("@")[0] if ch.isalnum() or ch in "._-")[:20] or "user"
        username = base_username
        suffix = 1
        while User.objects.filter(username__iexact=username).exists():
            suffix += 1
            username = f"{base_username[:16]}_{suffix}"

        next_num = User.objects.count() + 1
        user_code = f"USR-{next_num:03d}"
        while User.objects.filter(user_code=user_code).exists():
            next_num += 1
            user_code = f"USR-{next_num:03d}"

        user = User(
            user_code=user_code,
            username=username,
            email=email_clean,
            full_name=full_name.strip(),
            role_ref=role_obj,
            department=department or "General Hospital Operations",
            account_status="Pending",
            email_verified=False,
            invited_by=invited_by,
            two_factor_enabled=True,
        )
        user.set_unusable_password()
        user.save()

        invitation, raw_token = cls.issue_invitation_token(user=user, role_obj=role_obj, invited_by=invited_by, resend=False)
        cls.send_invitation_email(user=user, invitation=invitation, raw_token=raw_token)
        return user, invitation, raw_token

    @classmethod
    def issue_invitation_token(cls, *, user, role_obj, invited_by, resend=False):
        UserInvitation.objects.filter(user=user, is_used=False, status="Pending").update(status="Revoked", is_used=True)
        raw_token = cls.generate_invitation_token()
        resend_count = (user.invitations.count() if resend else 0)
        invitation = UserInvitation.objects.create(
            invitation_code=f"INV-{uuid.uuid4().hex[:8].upper()}",
            user=user,
            email=user.email,
            role=role_obj,
            invited_by=invited_by,
            token_hash=cls.hash_token(raw_token),
            status="Pending",
            expires_at=timezone.now() + timedelta(hours=settings.INVITATION_EXPIRY_HOURS),
            resend_count=resend_count,
        )
        return invitation, raw_token

    @staticmethod
    def send_invitation_email(*, user, invitation, raw_token):
        activation_url = f"{settings.FRONTEND_BASE_URL}/#accept-invitation?token={raw_token}"
        subject = "MedShield AI — Authorized Invitation to Activate Your Account"
        body = (
            f"Hello {user.full_name},\n\n"
            f"You have been invited by an Administrator to access MedShield AI as: {user.role}.\n\n"
            f"Open your single-use activation link below (expires in {settings.INVITATION_EXPIRY_HOURS} hours):\n"
            f"{activation_url}\n\n"
            f"Invitation Code: {invitation.invitation_code}\n"
            "You will be asked to verify your email via a 6-digit OTP and set a strong password before signing in.\n\n"
            "— MedShield AI Security Administration"
        )
        send_mail(subject, body, settings.DEFAULT_FROM_EMAIL, [user.email], fail_silently=False)
        return activation_url

    @classmethod
    def validate_invitation_token(cls, raw_token):
        if not raw_token:
            return None, "Invitation token is required."
        inv = UserInvitation.objects.select_related("user", "role", "invited_by").filter(
            token_hash=cls.hash_token(raw_token)
        ).first()
        if not inv:
            return None, "Invalid invitation link."
        if inv.is_used or inv.status == "Accepted":
            return None, "This invitation link has already been used."
        if inv.status == "Revoked" or inv.user.account_status == "Inactive":
            return None, "This invitation has been revoked. Contact your system administrator."
        if timezone.now() > inv.expires_at or inv.status == "Expired":
            inv.status = "Expired"
            inv.is_used = True
            inv.save(update_fields=["status", "is_used"])
            return None, "This invitation link has expired. Request a new invitation from an administrator."
        return inv, None

    @classmethod
    def issue_jwt_session(cls, user, request=None, auth_method="Password + OTP"):
        session_jti = uuid.uuid4().hex
        refresh = RefreshToken.for_user(user)
        refresh["role"] = user.role
        refresh["user_code"] = user.user_code
        refresh["session_jti"] = session_jti
        access = refresh.access_token
        access["role"] = user.role
        access["user_code"] = user.user_code
        access["session_jti"] = session_jti

        session_hash = cls.hash_session_identifier(session_jti)
        expires_at = timezone.now() + settings.SIMPLE_JWT["REFRESH_TOKEN_LIFETIME"]

        UserSession.objects.create(
            user=user,
            session_identifier_hash=session_hash,
            ip_address=AuditService.get_client_ip(request),
            user_agent=(request.META.get("HTTP_USER_AGENT", "")[:250] if request else ""),
            auth_method=auth_method,
            expires_at=expires_at,
            session_status="Active",
        )
        user.last_login = timezone.now()
        user.save(update_fields=["last_login", "updated_at"])

        return {
            "access": str(access),
            "refresh": str(refresh),
            "session_identifier_hash": session_hash[:16] + "...",
        }

    @staticmethod
    def attach_auth_cookies(response, tokens):
        access_max_age = int(settings.SIMPLE_JWT["ACCESS_TOKEN_LIFETIME"].total_seconds())
        refresh_max_age = int(settings.SIMPLE_JWT["REFRESH_TOKEN_LIFETIME"].total_seconds())
        secure_cookie = not settings.DEBUG
        response.set_cookie(
            key=settings.AUTH_COOKIE_NAME,
            value=tokens["access"],
            max_age=access_max_age,
            httponly=True,
            secure=secure_cookie,
            samesite=settings.AUTH_COOKIE_SAMESITE,
            path="/",
        )
        response.set_cookie(
            key=settings.REFRESH_COOKIE_NAME,
            value=tokens["refresh"],
            max_age=refresh_max_age,
            httponly=True,
            secure=secure_cookie,
            samesite=settings.AUTH_COOKIE_SAMESITE,
            path="/api/auth/",
        )
        return response

    @staticmethod
    def clear_auth_cookies(response):
        response.delete_cookie(settings.AUTH_COOKIE_NAME, path="/")
        response.delete_cookie(settings.REFRESH_COOKIE_NAME, path="/api/auth/")
        return response

    @staticmethod
    def revoke_user_sessions(user, reason_status="Revoked"):
        return UserSession.objects.filter(user=user, session_status="Active").update(
            session_status=reason_status,
            logout_time=timezone.now(),
        )
