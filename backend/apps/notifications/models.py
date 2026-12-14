"""Normalized Notification (`notifications`) model."""
from django.conf import settings
from django.db import models


class Notification(models.Model):
    """Per-user notifications (`notifications`) for Health, Security, Critical, and System events."""

    TYPE_CHOICES = [
        ("Health Alerts", "Health Alerts"),
        ("Security Alerts", "Security Alerts"),
        ("Critical Events", "Critical Events"),
        ("System Notifications", "System Notifications"),
    ]

    user = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.CASCADE,
        related_name="notifications",
    )
    alert_id = models.CharField(max_length=40, null=True, blank=True, db_index=True)
    notification_type = models.CharField(max_length=40, choices=TYPE_CHOICES, default="System Notifications", db_index=True)
    title = models.CharField(max_length=160)
    message = models.TextField()
    is_read = models.BooleanField(default=False, db_index=True)
    created_at = models.DateTimeField(auto_now_add=True, db_index=True)
    read_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        db_table = "notifications"
        ordering = ["-created_at"]
        indexes = [
            models.Index(fields=["user", "is_read", "created_at"]),
        ]

    def __str__(self):
        return f"{self.notification_type}: {self.title} -> {self.user.username}"
