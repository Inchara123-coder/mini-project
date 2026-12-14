"""Normalized SecurityEvent (`security_events`), SecurityAnalysis (`security_analysis`), and DatasetUpload (`dataset_uploads`) models."""
from django.conf import settings
from django.db import models
from django.utils import timezone


class SecurityEvent(models.Model):
    """Stores raw authentication & API security telemetry events (`security_events`)."""

    EVENT_TYPE_CHOICES = [
        ("Successful Login", "Successful Login"),
        ("Failed Login", "Failed Login"),
        ("Multiple Failed Logins", "Multiple Failed Logins"),
        ("Unusual Login Time", "Unusual Login Time"),
        ("Unauthorized Access", "Unauthorized Access"),
        ("Unusual Request Frequency", "Unusual Request Frequency"),
    ]
    ACTIVITY_STATUS_CHOICES = [("Normal", "Normal"), ("Suspicious", "Suspicious")]

    event_code = models.CharField(max_length=32, unique=True, db_index=True)
    user = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="security_events",
    )
    actor_identifier = models.CharField(max_length=64, blank=True, default="", db_index=True)
    ip_address = models.GenericIPAddressField(db_index=True)
    event_type = models.CharField(max_length=80, choices=EVENT_TYPE_CHOICES, default="Successful Login", db_index=True)
    login_timestamp = models.DateTimeField(default=timezone.now, db_index=True)
    failed_attempts = models.PositiveIntegerField(default=0)
    access_type = models.CharField(max_length=120, default="Web Portal")
    request_frequency = models.PositiveIntegerField(default=10)
    activity_description = models.TextField(blank=True, default="")
    activity_status = models.CharField(max_length=20, choices=ACTIVITY_STATUS_CHOICES, default="Normal", db_index=True)
    created_at = models.DateTimeField(auto_now_add=True, db_index=True)

    class Meta:
        db_table = "security_events"
        ordering = ["-login_timestamp", "-created_at"]
        indexes = [
            models.Index(fields=["user", "login_timestamp"]),
            models.Index(fields=["event_type", "activity_status"]),
            models.Index(fields=["login_timestamp"]),
        ]

    @property
    def event_id(self):
        return self.event_code

    @property
    def user_identifier(self):
        return self.user.user_code if self.user else (self.actor_identifier or "UNKNOWN")

    def __str__(self):
        return f"{self.event_code} | {self.event_type} | {self.ip_address}"


class SecurityAnalysis(models.Model):
    """Normalized `security_analysis` table separate from raw security events."""

    RISK_LEVEL_CHOICES = [
        ("Low", "Low"),
        ("Medium", "Medium"),
        ("High", "High"),
        ("Critical", "Critical"),
    ]

    event = models.OneToOneField(SecurityEvent, on_delete=models.CASCADE, related_name="analysis")
    risk_score = models.PositiveIntegerField(default=0)
    risk_level = models.CharField(max_length=20, choices=RISK_LEVEL_CHOICES, default="Low", db_index=True)
    detected_behaviour = models.CharField(max_length=255, blank=True, default="")
    detection_reason = models.TextField(blank=True, default="")
    analysis_method = models.CharField(max_length=120, default="Heuristic Rules + ML Classifier")
    ml_probabilities = models.JSONField(null=True, blank=True)
    recommended_action = models.TextField(blank=True, default="")
    analyzed_at = models.DateTimeField(default=timezone.now, db_index=True)

    class Meta:
        db_table = "security_analysis"
        ordering = ["-analyzed_at"]
        indexes = [
            models.Index(fields=["risk_level", "analyzed_at"]),
        ]

    def __str__(self):
        return f"Analysis for {self.event.event_code}: {self.risk_level} ({self.risk_score})"


class DatasetUpload(models.Model):
    """Tracks CSV dataset uploads and validation stats (`dataset_uploads`) outside public directories."""

    PROCESSING_STATUS_CHOICES = [
        ("Uploaded", "Uploaded"),
        ("Validated", "Validated"),
        ("Analyzed", "Analyzed"),
        ("Rejected", "Rejected"),
    ]

    uploaded_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="dataset_uploads",
    )
    file_name = models.CharField(max_length=255)
    file_path = models.CharField(max_length=500, blank=True, default="")
    total_records = models.PositiveIntegerField(default=0)
    valid_records = models.PositiveIntegerField(default=0)
    rejected_records = models.PositiveIntegerField(default=0)
    processing_status = models.CharField(max_length=24, choices=PROCESSING_STATUS_CHOICES, default="Uploaded", db_index=True)
    uploaded_at = models.DateTimeField(auto_now_add=True, db_index=True)

    class Meta:
        db_table = "dataset_uploads"
        ordering = ["-uploaded_at"]

    def __str__(self):
        return f"{self.file_name} ({self.processing_status})"
