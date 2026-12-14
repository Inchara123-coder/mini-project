"""Audit logging service that strips secrets and writes to `audit_logs`."""
import uuid
from .models import AuditLog

SENSITIVE_KEYS = ("password", "token", "otp", "secret", "authorization", "jwt", "session_identifier")


class AuditService:
    @staticmethod
    def sanitize_details(details):
        if not isinstance(details, dict):
            return {}
        clean = {}
        for k, v in details.items():
            if any(s in str(k).lower() for s in SENSITIVE_KEYS):
                clean[k] = "[REDACTED]"
            elif isinstance(v, dict):
                clean[k] = AuditService.sanitize_details(v)
            else:
                clean[k] = v
        return clean

    @staticmethod
    def get_client_ip(request):
        if not request:
            return None
        xff = request.META.get("HTTP_X_FORWARDED_FOR")
        if xff:
            return xff.split(",")[0].strip()
        return request.META.get("REMOTE_ADDR")

    @classmethod
    def log(
        cls,
        action,
        module_name,
        record_id="",
        user=None,
        actor_identifier="",
        request=None,
        status="Success",
        description="",
        details=None,
    ):
        actor = actor_identifier or (
            f"{user.full_name} ({user.role})" if user and getattr(user, "is_authenticated", False) else "System"
        )
        return AuditLog.objects.create(
            log_id=f"AUD-{uuid.uuid4().hex[:8].upper()}",
            user=user if user and getattr(user, "is_authenticated", False) else None,
            actor_identifier=actor[:120],
            action=action[:120],
            module_name=module_name[:64],
            record_id=str(record_id)[:64],
            ip_address=cls.get_client_ip(request),
            description=description or f"{action} on {module_name} ({record_id})".strip(),
            status=status[:32],
            details=cls.sanitize_details(details),
        )
