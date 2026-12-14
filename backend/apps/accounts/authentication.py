"""Custom HTTP-Only Cookie + Bearer JWT Authentication enforcing active UserSession & account status."""
from django.conf import settings
from django.utils import timezone
from rest_framework.authentication import CSRFCheck
from rest_framework.exceptions import AuthenticationFailed
from rest_framework_simplejwt.authentication import JWTAuthentication

from .models import UserSession
from .services import AuthService


def enforce_csrf(request):
    """Run Django CSRF validation for cookie-authenticated unsafe requests."""
    check = CSRFCheck(lambda req: None)
    check.process_request(request)
    reason = check.process_view(request, None, (), {})
    if reason:
        raise AuthenticationFailed(f"CSRF Failed: {reason}")


class CookieAndSessionJWTAuthentication(JWTAuthentication):
    """Authenticates from Authorization header or HttpOnly cookie and enforces non-revoked UserSession."""

    def authenticate(self, request):
        header = self.get_header(request)
        raw_token = None
        used_cookie = False

        if header is not None:
            raw_token = self.get_raw_token(header)
        else:
            raw_token = request.COOKIES.get(settings.AUTH_COOKIE_NAME)
            used_cookie = raw_token is not None

        if raw_token is None:
            return None

        validated_token = self.get_validated_token(raw_token)
        if used_cookie and request.method not in ("GET", "HEAD", "OPTIONS", "TRACE"):
            enforce_csrf(request)

        user = self.get_user(validated_token)
        if not user.is_active or user.account_status != "Active":
            raise AuthenticationFailed("User account is deactivated or pending verification.")

        session_key = validated_token.get("session_jti") or validated_token.get("jti")
        if session_key:
            session_hash = AuthService.hash_session_identifier(session_key)
            session = UserSession.objects.filter(session_identifier_hash=session_hash, user=user).first()
            if not session or session.session_status != "Active":
                raise AuthenticationFailed("Session has been revoked or closed. Please sign in again.")
            if session.expires_at and timezone.now() > session.expires_at:
                session.session_status = "Expired"
                session.save(update_fields=["session_status"])
                raise AuthenticationFailed("Session has expired. Please sign in again.")

        return user, validated_token
