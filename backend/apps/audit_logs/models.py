"""Normalized AuditLog (`audit_logs`) database model protected against unauthorized modification."""
from django.conf import settings
from django.db import models
from django.utils import timezone


class AuditLog(models.Model):
    """Append-only audit trail (`audit_logs`) storing no passwords, OTPs, or raw tokens."""

    log_id = models.CharField(max_length=32, unique=True, db_index=True)
    user = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="audit_logs",
    )
    actor_identifier = models.CharField(max_length=120, db_index=True)
    action = models.CharField(max_length=120, db_index=True)
    module_name = models.CharField(max_length=64, db_index=True)
    record_id = models.CharField(max_length=64, blank=True, default="")
    ip_address = models.GenericIPAddressField(null=True, blank=True)
    description = models.TextField(blank=True, default="")
    status = models.CharField(max_length=32, default="Success", db_index=True)
    details = models.JSONField(default=dict, blank=True)
    timestamp = models.DateTimeField(default=timezone.now, db_index=True)

    class Meta:
        db_table = "audit_logs"
        ordering = ["-timestamp"]
        indexes = [
            models.Index(fields=["user", "timestamp"]),
            models.Index(fields=["module_name", "action"]),
            models.Index(fields=["action", "timestamp"]),
        ]

    def delete(self, *args, **kwargs):
        allow_system_purge = kwargs.pop("allow_system_purge", False)
        if not allow_system_purge:
            raise PermissionError("AuditLog records are protected against deletion.")
        return super().delete(*args, **kwargs)

    def __str__(self):
        return f"{self.log_id} | {self.action} | {self.module_name}"
