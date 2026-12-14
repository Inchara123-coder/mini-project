"""Views for Restricted Auth, Invitations, Email OTP, HTTP-Only Sessions, Profile, Roles, and Admin User Management."""
from datetime import timedelta

from django.conf import settings
from django.db import transaction
from django.db.models import Q
from django.middleware.csrf import get_token
from django.utils import timezone
from rest_framework import generics, status, viewsets
from rest_framework.decorators import action
from rest_framework.permissions import AllowAny, IsAuthenticated
from rest_framework.views import APIView
from rest_framework_simplejwt.exceptions import TokenError
from rest_framework_simplejwt.tokens import RefreshToken

from apps.audit_logs.models import AuditLog
from apps.audit_logs.services import AuditService
from apps.audit_logs.views import AuditLogSerializer
from apps.core.permissions import IsAdministrator
from apps.core.responses import error_response, success_response
from apps.core.throttles import LoginRateThrottle, OTPRateThrottle
from apps.cybersecurity.services import SecurityTelemetryService
from .models import OTPVerification, Role, User, UserInvitation, UserSession
from .serializers import (
    AcceptInvitationSerializer,
    ChangePasswordSerializer,
    ForgotPasswordSerializer,
    InvitationSendOTPSerializer,
    InviteUserSerializer,
    LoginSerializer,
    ProfileUpdateSerializer,
    ResendOTPSerializer,
    ResetPasswordSerializer,
    RoleSerializer,
    UserInvitationSerializer,
    UserSerializer,
    UserSessionSerializer,
    UserUpdateSerializer,
    VerifyOTPSerializer,
)
from .services import AuthService


RESTRICTED_SIGNUP_MSG = "Registration is restricted. Contact your system administrator."


class CSRFTokenView(APIView):
    permission_classes = [AllowAny]

    def get(self, request):
        token = get_token(request)
        return success_response("CSRF token issued.", {"csrf_token": token})


class RegisterView(APIView):
    """Public self-registration is strictly disabled."""

    permission_classes = [AllowAny]

    def get(self, request):
        return error_response(RESTRICTED_SIGNUP_MSG, {"registration_restricted": True}, status.HTTP_403_FORBIDDEN)

    def post(self, request):
        ip = AuditService.get_client_ip(request) or "127.0.0.1"
        attempted_email = str(request.data.get("email") or "anonymous")[:64]
        AuditService.log(
            "Public Registration Blocked",
            "Authentication",
            attempted_email,
            request=request,
            status="Blocked",
            details={"attempted_email": attempted_email},
        )
        SecurityTelemetryService.record_auth_event(
            user_obj=None,
            user_code="RESTRICTED-REG",
            ip_address=ip,
            event_type="Unauthorized Access",
            failed_attempts=1,
            description=f"Blocked public registration attempt for {attempted_email}.",
            create_alert=True,
            severity="Warning",
        )
        return error_response(RESTRICTED_SIGNUP_MSG, {"registration_restricted": True}, status.HTTP_403_FORBIDDEN)


class InvitationValidateView(APIView):
    """GET /api/auth/invitation/?token=<raw_token>"""

    permission_classes = [AllowAny]
    throttle_classes = [OTPRateThrottle]

    def get(self, request):
        token = (request.query_params.get("token") or "").strip()
        inv, err_msg = AuthService.validate_invitation_token(token)
        if err_msg:
            return error_response(err_msg, status_code=status.HTTP_400_BAD_REQUEST)

        return success_response(
            "Valid invitation found.",
            {
                "invitation_code": inv.invitation_code,
                "full_name": inv.user.full_name,
                "email": inv.email,
                "role": inv.role.role_name,
                "department": inv.user.department,
                "status": inv.status,
                "expires_at": inv.expires_at,
            },
        )


class InvitationSendOTPView(APIView):
    """POST /api/auth/invitation/send-otp/ — Sends real 6-digit OTP to invited user's email."""

    permission_classes = [AllowAny]
    throttle_classes = [OTPRateThrottle]

    def post(self, request):
        serializer = InvitationSendOTPSerializer(data=request.data)
        if not serializer.is_valid():
            return error_response("Invitation token is required.", serializer.errors, status.HTTP_400_BAD_REQUEST)

        inv, err_msg = AuthService.validate_invitation_token(serializer.validated_data["token"])
        if err_msg:
            return error_response(err_msg, status_code=status.HTTP_400_BAD_REQUEST)

        latest_otp = OTPVerification.objects.filter(user=inv.user, purpose="invitation").first()
        if latest_otp:
            elapsed = (timezone.now() - latest_otp.last_sent_at).total_seconds()
            if elapsed < settings.OTP_RESEND_COOLDOWN_SECONDS:
                wait = int(settings.OTP_RESEND_COOLDOWN_SECONDS - elapsed)
                return error_response(
                    f"Please wait {wait}s before requesting another OTP.",
                    {"retry_after_seconds": wait},
                    status.HTTP_429_TOO_MANY_REQUESTS,
                )

        challenge, _ = AuthService.create_and_send_otp(inv.user, purpose="invitation", request=request)
        AuditService.log(
            "Invitation Email OTP Sent",
            "User Management",
            inv.user.user_code,
            user=inv.user,
            request=request,
            details={"invitation_code": inv.invitation_code},
        )
        return success_response(
            "A 6-digit verification OTP has been sent to your registered email.",
            {
                "challenge_id": challenge.challenge_id,
                "expires_in_seconds": settings.OTP_EXPIRY_MINUTES * 60,
                "email_hint": inv.email[:2] + "***@" + inv.email.split("@")[-1],
            },
        )


class InvitationAcceptView(APIView):
    """POST /api/auth/invitation/accept/ — Verifies email OTP, sets password, and activates account."""

    permission_classes = [AllowAny]
    throttle_classes = [OTPRateThrottle]

    def post(self, request):
        serializer = AcceptInvitationSerializer(data=request.data)
        if not serializer.is_valid():
            return error_response("Invitation activation validation failed.", serializer.errors, status.HTTP_400_BAD_REQUEST)

        raw_token = serializer.validated_data["token"]
        inv, err_msg = AuthService.validate_invitation_token(raw_token)
        if err_msg:
            return error_response(err_msg, status_code=status.HTTP_400_BAD_REQUEST)

        challenge, otp_err = AuthService.verify_otp_challenge(
            serializer.validated_data["challenge_id"],
            serializer.validated_data["otp"],
            purpose="invitation",
            user=inv.user,
        )
        if otp_err:
            AuditService.log(
                "Invitation OTP Verification Failed",
                "Authentication",
                inv.user.user_code,
                user=inv.user,
                request=request,
                status="Failed",
            )
            return error_response(otp_err, status_code=status.HTTP_400_BAD_REQUEST)

        with transaction.atomic():
            user = inv.user
            user.set_password(serializer.validated_data["password"])
            user.account_status = "Active"
            user.email_verified = True
            user.failed_login_attempts = 0
            user.locked_until = None
            user.save()

            inv.status = "Accepted"
            inv.is_used = True
            inv.accepted_at = timezone.now()
            inv.save(update_fields=["status", "is_used", "accepted_at"])

            # Invalidate any older pending invitations for same user
            UserInvitation.objects.filter(user=user, is_used=False).exclude(pk=inv.pk).update(
                status="Revoked", is_used=True
            )

        AuditService.log(
            "Invitation Accepted & Account Activated",
            "User Management",
            user.user_code,
            user=user,
            request=request,
            details={"role": user.role, "invitation_code": inv.invitation_code},
        )
        return success_response(
            "Email verified and account activated successfully. You may now sign in.",
            {"user": UserSerializer(user).data},
            status.HTTP_200_OK,
        )


class LoginView(APIView):
    permission_classes = [AllowAny]
    throttle_classes = [LoginRateThrottle]

    def post(self, request):
        serializer = LoginSerializer(data=request.data)
        if not serializer.is_valid():
            return error_response("Invalid login payload", serializer.errors, status.HTTP_400_BAD_REQUEST)

        ident = serializer.validated_data["identifier"]
        password = serializer.validated_data["password"]
        ip = AuditService.get_client_ip(request) or "127.0.0.1"

        user = User.objects.select_related("role_ref").filter(Q(email__iexact=ident) | Q(username__iexact=ident)).first()
        if user and user.locked_until and timezone.now() < user.locked_until:
            remaining = int((user.locked_until - timezone.now()).total_seconds())
            SecurityTelemetryService.record_auth_event(
                user_obj=user,
                user_code=user.user_code,
                ip_address=ip,
                event_type="Multiple Failed Logins",
                failed_attempts=user.failed_login_attempts,
                description=f"Login blocked while account {user.user_code} is in security cooldown.",
                create_alert=True,
                severity="Critical",
            )
            return error_response(
                f"Account temporarily locked due to repeated failed attempts. Try again in {remaining}s.",
                {"lockout_seconds": remaining},
                status.HTTP_423_LOCKED,
            )

        if not user or not user.check_password(password):
            if user:
                user.failed_login_attempts += 1
                is_lockout = user.failed_login_attempts >= settings.MAX_FAILED_LOGIN_ATTEMPTS
                if is_lockout:
                    user.locked_until = timezone.now() + timedelta(minutes=settings.LOGIN_LOCKOUT_MINUTES)
                user.save(update_fields=["failed_login_attempts", "locked_until", "updated_at"])

                SecurityTelemetryService.record_auth_event(
                    user_obj=user,
                    user_code=user.user_code,
                    ip_address=ip,
                    event_type="Multiple Failed Logins" if is_lockout else "Failed Login",
                    failed_attempts=user.failed_login_attempts,
                    description=(
                        f"Account locked after {user.failed_login_attempts} failed logins."
                        if is_lockout
                        else f"Failed password attempt ({user.failed_login_attempts}/{settings.MAX_FAILED_LOGIN_ATTEMPTS})."
                    ),
                    create_alert=is_lockout,
                    severity="Critical" if is_lockout else "Warning",
                )
            else:
                SecurityTelemetryService.record_auth_event(
                    user_obj=None,
                    user_code=ident[:24].upper(),
                    ip_address=ip,
                    event_type="Failed Login",
                    failed_attempts=1,
                    description=f"Unauthorized or unknown email login attempt '{ident[:48]}'.",
                    create_alert=False,
                )
            AuditService.log("Login Failed", "Authentication", ident, request=request, status="Failed")
            return error_response("Invalid email or password.", status_code=status.HTTP_401_UNAUTHORIZED)

        if user.account_status == "Pending":
            AuditService.log("Pending Account Login Blocked", "Authentication", user.user_code, user=user, request=request, status="Blocked")
            return error_response(
                "Account is pending invitation verification. Complete email verification using your invitation link.",
                status_code=status.HTTP_403_FORBIDDEN,
            )

        if not user.is_active or user.account_status != "Active":
            AuditService.log("Deactivated Account Login Blocked", "Authentication", user.user_code, user=user, request=request, status="Blocked")
            return error_response(
                "Account is deactivated. Contact your system administrator.",
                status_code=status.HTTP_403_FORBIDDEN,
            )

        user.failed_login_attempts = 0
        user.locked_until = None
        user.save(update_fields=["failed_login_attempts", "locked_until", "updated_at"])

        # Mandatory real email OTP step for every authenticated login
        challenge, _ = AuthService.create_and_send_otp(user, purpose="login", request=request)
        AuditService.log("Login Step 1 Verified (OTP Sent via Email)", "Authentication", user.user_code, user=user, request=request)
        payload = {
            "requires_otp": True,
            "challenge_id": challenge.challenge_id,
            "expires_in_seconds": settings.OTP_EXPIRY_MINUTES * 60,
            "email_hint": user.email[:2] + "***@" + user.email.split("@")[-1],
        }
        return success_response("Credentials verified. A 6-digit OTP has been sent to your registered email.", payload)


class VerifyOTPView(APIView):
    permission_classes = [AllowAny]
    throttle_classes = [OTPRateThrottle]

    def post(self, request):
        serializer = VerifyOTPSerializer(data=request.data)
        if not serializer.is_valid():
            return error_response("Invalid OTP verification payload.", serializer.errors, status.HTTP_400_BAD_REQUEST)

        challenge, err_msg = AuthService.verify_otp_challenge(
            serializer.validated_data["challenge_id"],
            serializer.validated_data["otp"],
            purpose="login",
        )
        ip = AuditService.get_client_ip(request) or "127.0.0.1"
        if err_msg:
            SecurityTelemetryService.record_auth_event(
                user_obj=None,
                user_code="OTP-VERIFY",
                ip_address=ip,
                event_type="Unauthorized Access",
                failed_attempts=1,
                description=f"OTP verification failed: {err_msg}",
                create_alert=False,
            )
            return error_response(err_msg, status_code=status.HTTP_400_BAD_REQUEST)

        user = challenge.user
        if not user.is_active or user.account_status != "Active":
            return error_response("Account is deactivated. Contact your system administrator.", status_code=status.HTTP_403_FORBIDDEN)

        tokens = AuthService.issue_jwt_session(user, request=request, auth_method="Password + Email OTP")
        csrf_token = get_token(request)
        SecurityTelemetryService.record_auth_event(
            user_obj=user,
            user_code=user.user_code,
            ip_address=ip,
            event_type="Successful Login",
            failed_attempts=0,
            description=f"OTP-verified login for {user.user_code} ({user.role}).",
            create_alert=False,
        )
        AuditService.log("User Logged In (OTP Verified)", "Authentication", user.user_code, user=user, request=request)
        resp = success_response(
            "OTP verified successfully.",
            {
                "user": UserSerializer(user).data,
                "role_redirect": AuthService.get_role_redirect(user.role),
                "csrf_token": csrf_token,
            },
        )
        return AuthService.attach_auth_cookies(resp, tokens)


class ResendOTPView(APIView):
    permission_classes = [AllowAny]
    throttle_classes = [OTPRateThrottle]

    def post(self, request):
        serializer = ResendOTPSerializer(data=request.data)
        if not serializer.is_valid():
            return error_response("Challenge ID is required.", serializer.errors)

        prev = OTPVerification.objects.select_related("user").filter(
            challenge_id=serializer.validated_data["challenge_id"]
        ).first()
        if not prev:
            return error_response("Verification challenge not found.", status_code=status.HTTP_404_NOT_FOUND)

        if prev.user.account_status == "Inactive":
            return error_response("Account is deactivated.", status_code=status.HTTP_403_FORBIDDEN)

        elapsed = (timezone.now() - prev.last_sent_at).total_seconds()
        if elapsed < settings.OTP_RESEND_COOLDOWN_SECONDS:
            wait = int(settings.OTP_RESEND_COOLDOWN_SECONDS - elapsed)
            return error_response(
                f"Please wait {wait}s before requesting another OTP.",
                {"retry_after_seconds": wait},
                status.HTTP_429_TOO_MANY_REQUESTS,
            )

        challenge, _ = AuthService.create_and_send_otp(prev.user, purpose=prev.purpose, request=request)
        payload = {
            "challenge_id": challenge.challenge_id,
            "expires_in_seconds": settings.OTP_EXPIRY_MINUTES * 60,
        }
        return success_response("A new 6-digit OTP has been sent to your email.", payload)


class RefreshTokenView(APIView):
    permission_classes = [AllowAny]

    def post(self, request):
        refresh_token = request.COOKIES.get(settings.REFRESH_COOKIE_NAME) or request.data.get("refresh")
        if not refresh_token:
            return error_response("Refresh token is required.", status_code=status.HTTP_401_UNAUTHORIZED)
        try:
            token = RefreshToken(refresh_token)
            user_id = token.get("user_id")
            user = User.objects.select_related("role_ref").filter(pk=user_id).first()
            if not user or not user.is_active or user.account_status != "Active":
                return error_response("Account deactivated or inactive.", status_code=status.HTTP_401_UNAUTHORIZED)

            session_jti = token.get("session_jti") or token.get("jti")
            if session_jti:
                session_hash = AuthService.hash_session_identifier(session_jti)
                sess = UserSession.objects.filter(session_identifier_hash=session_hash, user=user).first()
                if not sess or sess.session_status != "Active":
                    return error_response("Session has been revoked.", status_code=status.HTTP_401_UNAUTHORIZED)

            tokens = {"access": str(token.access_token), "refresh": str(token)}
            resp = success_response("Token refreshed.")
            return AuthService.attach_auth_cookies(resp, tokens)
        except TokenError as exc:
            return error_response("Invalid or expired refresh token.", {"detail": str(exc)}, status.HTTP_401_UNAUTHORIZED)


class LogoutView(APIView):
    permission_classes = [IsAuthenticated]

    def post(self, request):
        refresh_token = request.COOKIES.get(settings.REFRESH_COOKIE_NAME) or request.data.get("refresh")
        if refresh_token:
            try:
                token = RefreshToken(refresh_token)
                session_key = str(token.get("session_jti") or token.get("jti") or "")
                if session_key:
                    UserSession.objects.filter(
                        session_identifier_hash=AuthService.hash_session_identifier(session_key)
                    ).update(session_status="Closed", logout_time=timezone.now())
                token.blacklist()
            except TokenError:
                pass
        AuthService.revoke_user_sessions(request.user, reason_status="Closed")
        AuditService.log("User Logged Out", "Authentication", request.user.user_code, user=request.user, request=request)
        resp = success_response("Logged out successfully.")
        return AuthService.clear_auth_cookies(resp)


class ForgotPasswordView(APIView):
    permission_classes = [AllowAny]
    throttle_classes = [OTPRateThrottle]

    def post(self, request):
        serializer = ForgotPasswordSerializer(data=request.data)
        if not serializer.is_valid():
            return error_response("Valid email is required.", serializer.errors)

        email = serializer.validated_data["email"].strip().lower()
        user = User.objects.filter(email__iexact=email, account_status="Active", is_active=True).first()
        payload = {}
        if user:
            challenge, _ = AuthService.create_and_send_otp(user, purpose="password_reset", request=request)
            AuditService.log("Password Reset OTP Sent", "Authentication", user.user_code, user=user, request=request)
            payload["challenge_id"] = challenge.challenge_id
        return success_response("If that email is registered and active, a password reset OTP has been sent to your inbox.", payload)


class ResetPasswordView(APIView):
    permission_classes = [AllowAny]
    throttle_classes = [OTPRateThrottle]

    def post(self, request):
        serializer = ResetPasswordSerializer(data=request.data)
        if not serializer.is_valid():
            return error_response("Invalid password reset payload.", serializer.errors)

        challenge, err_msg = AuthService.verify_otp_challenge(
            serializer.validated_data["challenge_id"],
            serializer.validated_data["otp"],
            purpose="password_reset",
        )
        if err_msg:
            return error_response(err_msg, status_code=status.HTTP_400_BAD_REQUEST)

        user = challenge.user
        if not user.is_active or user.account_status != "Active":
            return error_response("Account is deactivated.", status_code=status.HTTP_403_FORBIDDEN)

        user.set_password(serializer.validated_data["new_password"])
        user.failed_login_attempts = 0
        user.locked_until = None
        user.save(update_fields=["password", "failed_login_attempts", "locked_until", "updated_at"])
        AuthService.revoke_user_sessions(user, reason_status="Revoked")
        AuditService.log("Password Reset Completed", "Authentication", user.user_code, user=user, request=request)
        return success_response("Password reset successful. Please sign in with your new password.")


class ProfileView(APIView):
    permission_classes = [IsAuthenticated]

    def get(self, request):
        return success_response(
            "Profile fetched.",
            {
                **UserSerializer(request.user).data,
                "role_redirect": AuthService.get_role_redirect(request.user.role),
            },
        )


class ProfileUpdateView(APIView):
    permission_classes = [IsAuthenticated]

    def put(self, request):
        serializer = ProfileUpdateSerializer(request.user, data=request.data, partial=True)
        if not serializer.is_valid():
            return error_response("Invalid profile details.", serializer.errors)
        serializer.save()
        AuditService.log("Profile Updated", "User Management", request.user.user_code, user=request.user, request=request)
        return success_response("Profile updated successfully.", UserSerializer(request.user).data)


class ChangePasswordView(APIView):
    permission_classes = [IsAuthenticated]

    def post(self, request):
        serializer = ChangePasswordSerializer(data=request.data)
        if not serializer.is_valid():
            return error_response("Invalid password change payload.", serializer.errors)
        if not request.user.check_password(serializer.validated_data["current_password"]):
            return error_response("Current password is incorrect.", status_code=status.HTTP_400_BAD_REQUEST)
        with transaction.atomic():
            request.user.set_password(serializer.validated_data["new_password"])
            request.user.save(update_fields=["password", "updated_at"])
            AuthService.revoke_user_sessions(request.user, reason_status="Revoked")
            tokens = AuthService.issue_jwt_session(
                request.user,
                request=request,
                auth_method="Password Changed",
            )
        AuditService.log("Password Changed", "Authentication", request.user.user_code, user=request.user, request=request)
        response = success_response("Password updated successfully. Other active sessions were revoked.")
        return AuthService.attach_auth_cookies(response, tokens)


class UserSessionsView(generics.ListAPIView):
    serializer_class = UserSessionSerializer
    permission_classes = [IsAuthenticated]

    def get_queryset(self):
        return UserSession.objects.filter(user=self.request.user)


class RoleListView(generics.ListAPIView):
    queryset = Role.objects.prefetch_related("role_permissions__permission").all()
    serializer_class = RoleSerializer
    permission_classes = [IsAdministrator]


class UserManagementViewSet(viewsets.ModelViewSet):
    """Administrator-only User Management & Invitation API (/api/users/)."""

    queryset = User.objects.select_related("role_ref").prefetch_related("invitations").all()
    permission_classes = [IsAdministrator]
    filterset_fields = ["account_status", "is_active"]
    search_fields = ["user_code", "username", "full_name", "email", "department", "role_ref__role_name"]
    ordering_fields = ["created_at", "last_login", "full_name"]

    def get_queryset(self):
        qs = super().get_queryset()
        role_param = (self.request.query_params.get("role") or "").strip()
        if role_param and role_param.lower() != "all":
            qs = qs.filter(role_ref__role_name=role_param)
        status_param = (self.request.query_params.get("status") or "").strip()
        if status_param and status_param.lower() != "all":
            qs = qs.filter(account_status__iexact=status_param)
        return qs

    def get_serializer_class(self):
        if self.action == "create":
            return InviteUserSerializer
        if self.action in ("update", "partial_update"):
            return UserUpdateSerializer
        return UserSerializer

    def create(self, request, *args, **kwargs):
        serializer = InviteUserSerializer(data=request.data)
        if not serializer.is_valid():
            return error_response("Invalid user invitation payload.", serializer.errors, status.HTTP_400_BAD_REQUEST)

        data = serializer.validated_data
        user, invitation, _ = AuthService.create_user_invitation(
            full_name=data["full_name"],
            email=data["email"],
            role_name=data["role"],
            department=data.get("department", "General Hospital Operations"),
            invited_by=request.user,
            request=request,
        )
        AuditService.log(
            "User Invited",
            "User Management",
            user.user_code,
            user=request.user,
            request=request,
            details={"invited_email": user.email, "assigned_role": user.role, "invitation_code": invitation.invitation_code},
        )
        return success_response(
            f"Invitation sent to {user.email}. Account stays Pending until email OTP verification.",
            {
                "user": UserSerializer(user).data,
                "invitation": UserInvitationSerializer(invitation).data,
            },
            status.HTTP_201_CREATED,
        )

    def retrieve(self, request, *args, **kwargs):
        return success_response("User retrieved.", UserSerializer(self.get_object()).data)

    def update(self, request, *args, **kwargs):
        instance = self.get_object()
        old_role = instance.role
        requested_role = request.data.get("role")

        if instance.id == request.user.id and requested_role and requested_role != old_role:
            return error_response("Administrators cannot change their own active role.", status_code=status.HTTP_400_BAD_REQUEST)

        if old_role == "Administrator" and requested_role and requested_role != "Administrator":
            other_admins = User.objects.filter(role_ref__role_name="Administrator", account_status="Active").exclude(pk=instance.pk).count()
            if other_admins == 0:
                return error_response("Cannot demote the last active Administrator.", status_code=status.HTTP_400_BAD_REQUEST)

        serializer = self.get_serializer(instance, data=request.data, partial=kwargs.get("partial", False))
        if not serializer.is_valid():
            return error_response("Invalid user update.", serializer.errors)
        user = serializer.save()

        action_name = "User Role Changed" if requested_role and requested_role != old_role else "User Profile Updated"
        AuditService.log(
            action_name,
            "User Management",
            user.user_code,
            user=request.user,
            request=request,
            details={"previous_role": old_role, "new_role": user.role},
        )
        return success_response("User updated successfully.", UserSerializer(user).data)

    def destroy(self, request, *args, **kwargs):
        instance = self.get_object()
        if instance.id == request.user.id:
            return error_response("Administrators cannot deactivate their own active account.", status_code=status.HTTP_400_BAD_REQUEST)

        if instance.role == "Administrator" and instance.account_status == "Active":
            other_admins = User.objects.filter(role_ref__role_name="Administrator", account_status="Active").exclude(pk=instance.pk).count()
            if other_admins == 0:
                return error_response("Cannot deactivate the last active Administrator.", status_code=status.HTTP_400_BAD_REQUEST)

        instance.account_status = "Inactive"
        instance.deactivated_at = timezone.now()
        instance.deactivated_by = request.user
        instance.save()
        revoked_count = AuthService.revoke_user_sessions(instance, reason_status="Revoked")
        UserInvitation.objects.filter(user=instance, is_used=False).update(status="Revoked", is_used=True)
        OTPVerification.objects.filter(user=instance, is_used=False).update(is_used=True)

        AuditService.log(
            "User Account Deactivated",
            "User Management",
            instance.user_code,
            user=request.user,
            request=request,
            details={"revoked_sessions": revoked_count, "target_email": instance.email},
        )
        return success_response("User account deactivated and active sessions revoked.", UserSerializer(instance).data)

    @action(detail=True, methods=["patch"], url_path="status")
    def toggle_status(self, request, pk=None):
        user = self.get_object()
        if user.id == request.user.id:
            return error_response("Cannot deactivate your own active session account.", status_code=status.HTTP_400_BAD_REQUEST)

        desired = request.data.get("account_status")
        desired_bool = request.data.get("is_active")
        if desired in ("Active", "Inactive"):
            next_status = desired
        elif desired_bool is not None:
            next_status = "Active" if bool(desired_bool) else "Inactive"
        else:
            next_status = "Inactive" if user.account_status == "Active" else "Active"

        if next_status == "Active" and not user.email_verified:
            return error_response("Cannot manually activate an account before invited email OTP verification is completed.", status_code=status.HTTP_400_BAD_REQUEST)

        if user.role == "Administrator" and next_status == "Inactive":
            other_admins = User.objects.filter(role_ref__role_name="Administrator", account_status="Active").exclude(pk=user.pk).count()
            if other_admins == 0:
                return error_response("Cannot deactivate the last active Administrator.", status_code=status.HTTP_400_BAD_REQUEST)

        user.account_status = next_status
        if next_status == "Inactive":
            user.deactivated_at = timezone.now()
            user.deactivated_by = request.user
            revoked_count = AuthService.revoke_user_sessions(user, reason_status="Revoked")
            UserInvitation.objects.filter(user=user, is_used=False).update(status="Revoked", is_used=True)
            OTPVerification.objects.filter(user=user, is_used=False).update(is_used=True)
        else:
            user.deactivated_at = None
            user.deactivated_by = None
            revoked_count = 0

        user.save()
        AuditService.log(
            "User Account Deactivated" if next_status == "Inactive" else "User Account Activated",
            "User Management",
            user.user_code,
            user=request.user,
            request=request,
            details={"account_status": next_status, "revoked_sessions": revoked_count, "target_email": user.email},
        )
        return success_response("User account status updated.", UserSerializer(user).data)

    @action(detail=True, methods=["post"], url_path="resend-invitation")
    def resend_invitation(self, request, pk=None):
        user = self.get_object()
        if user.account_status != "Pending":
            return error_response("Only pending unverified accounts can receive a new invitation link.", status_code=status.HTTP_400_BAD_REQUEST)
        role_obj = user.role_ref or Role.objects.get(role_name="Doctor")
        invitation, raw_token = AuthService.issue_invitation_token(user=user, role_obj=role_obj, invited_by=request.user, resend=True)
        AuthService.send_invitation_email(user=user, invitation=invitation, raw_token=raw_token)
        AuditService.log(
            "Invitation Resent",
            "User Management",
            user.user_code,
            user=request.user,
            request=request,
            details={"invited_email": user.email, "invitation_code": invitation.invitation_code},
        )
        return success_response("Invitation resent to " + user.email, UserInvitationSerializer(invitation).data)

    @action(detail=True, methods=["get"], url_path="activity")
    def activity(self, request, pk=None):
        user = self.get_object()
        sessions = UserSession.objects.filter(user=user)[:20]
        invitations = UserInvitation.objects.filter(user=user)[:10]
        audits = AuditLog.objects.filter(Q(user=user) | Q(record_id=user.user_code))[:30]
        return success_response(
            "User activity and audit history retrieved.",
            {
                "user": UserSerializer(user).data,
                "sessions": UserSessionSerializer(sessions, many=True).data,
                "invitations": UserInvitationSerializer(invitations, many=True).data,
                "audit_logs": AuditLogSerializer(audits, many=True).data,
            },
        )
