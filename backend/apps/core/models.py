"""Core abstract models and normalized SystemSettings (`system_settings`) table."""
from django.conf import settings
from django.db import models


class TimeStampedModel(models.Model):
    """Abstract base model providing created_at and updated_at timestamps."""

    created_at = models.DateTimeField(auto_now_add=True, db_index=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        abstract = True


class SystemSetting(TimeStampedModel):
    """Normalized `system_settings` table storing configurable thresholds and retention rules."""

    CATEGORY_CHOICES = [
        ("Health Thresholds", "Health Thresholds"),
        ("Security Policy", "Security Policy"),
        ("Notifications", "Notifications"),
        ("Retention", "Retention"),
        ("ML Configuration", "ML Configuration"),
    ]

    setting_key = models.CharField(max_length=100, unique=True, db_index=True)
    setting_value = models.JSONField(default=dict)
    category = models.CharField(max_length=40, choices=CATEGORY_CHOICES, default="Security Policy", db_index=True)
    description = models.TextField(blank=True, default="")
    is_sensitive = models.BooleanField(default=False)
    updated_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="updated_settings",
    )

    class Meta:
        db_table = "system_settings"
        ordering = ["category", "setting_key"]

    def __str__(self):
        return f"{self.category}: {self.setting_key}"
