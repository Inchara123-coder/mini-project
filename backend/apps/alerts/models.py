"""Normalized HealthAlert (`health_alerts`) and SecurityAlert (`security_alerts`) models."""
from django.conf import settings
from django.db import models

from apps.cybersecurity.models import SecurityEvent
from apps.health_monitoring.models import HealthReading
from apps.patients.models import Patient


class HealthAlert(models.Model):
    """Clinical alerts (`health_alerts`) generated from abnormal HealthReadings."""

    SEVERITY_CHOICES = [("Normal", "Normal"), ("Warning", "Warning"), ("Critical", "Critical")]
    STATUS_CHOICES = [("New", "New"), ("Acknowledged", "Acknowledged"), ("Resolved", "Resolved")]
    alert_type = "Health Alert"

    alert_code = models.CharField(max_length=32, unique=True, db_index=True)
    patient = models.ForeignKey(Patient, on_delete=models.CASCADE, related_name="health_alerts")
    reading = models.ForeignKey(
        HealthReading,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="health_alerts",
    )
    parameter_name = models.CharField(max_length=140)
    recorded_value = models.CharField(max_length=160, blank=True, default="")
    severity = models.CharField(max_length=20, choices=SEVERITY_CHOICES, default="Warning", db_index=True)
    alert_description = models.TextField()
    recommended_action = models.TextField(blank=True, default="")
    alert_status = models.CharField(max_length=24, choices=STATUS_CHOICES, default="New", db_index=True)
    acknowledged_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="acknowledged_health_alerts",
    )
    resolved_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="resolved_health_alerts",
    )
    resolution_notes = models.TextField(blank=True, default="")
    is_read = models.BooleanField(default=False, db_index=True)
    created_at = models.DateTimeField(auto_now_add=True, db_index=True)
    acknowledged_at = models.DateTimeField(null=True, blank=True)
    resolved_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        db_table = "health_alerts"
        ordering = ["-created_at"]
        indexes = [
            models.Index(fields=["alert_status", "severity", "created_at"]),
            models.Index(fields=["patient", "alert_status"]),
        ]

    @property
    def alert_id(self):
        return self.alert_code

    @property
    def status(self):
        return self.alert_status

    @property
    def description(self):
        return self.alert_description

    def __str__(self):
        return f"{self.alert_code} ({self.severity} - {self.alert_status})"


class SecurityAlert(models.Model):
    """Cybersecurity alerts (`security_alerts`) generated from suspicious SecurityEvents."""

    SEVERITY_CHOICES = [("Low", "Low"), ("Medium", "Medium"), ("High", "High"), ("Critical", "Critical"), ("Warning", "Warning")]
    STATUS_CHOICES = [("New", "New"), ("Acknowledged", "Acknowledged"), ("Resolved", "Resolved")]
    alert_type_label = "Security Alert"

    alert_code = models.CharField(max_length=32, unique=True, db_index=True)
    event = models.ForeignKey(SecurityEvent, on_delete=models.CASCADE, related_name="security_alerts")
    user = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="security_alerts",
    )
    ip_address = models.GenericIPAddressField(null=True, blank=True, db_index=True)
    alert_type = models.CharField(max_length=140)
    severity = models.CharField(max_length=20, choices=SEVERITY_CHOICES, default="Warning", db_index=True)
    description = models.TextField()
    recommended_action = models.TextField(blank=True, default="")
    alert_status = models.CharField(max_length=24, choices=STATUS_CHOICES, default="New", db_index=True)
    acknowledged_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="acknowledged_security_alerts",
    )
    resolved_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="resolved_security_alerts",
    )
    resolution_notes = models.TextField(blank=True, default="")
    is_read = models.BooleanField(default=False, db_index=True)
    created_at = models.DateTimeField(auto_now_add=True, db_index=True)
    acknowledged_at = models.DateTimeField(null=True, blank=True)
    resolved_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        db_table = "security_alerts"
        ordering = ["-created_at"]
        indexes = [
            models.Index(fields=["alert_status", "severity", "created_at"]),
            models.Index(fields=["ip_address", "alert_status"]),
        ]

    @property
    def alert_id(self):
        return self.alert_code

    @property
    def status(self):
        return self.alert_status

    def __str__(self):
        return f"{self.alert_code} ({self.severity} - {self.alert_status})"
