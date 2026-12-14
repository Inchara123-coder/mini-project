"""Normalized Report (`reports`) and MLModelRegistry (`ml_model_registry`) models."""
from django.conf import settings
from django.db import models
from django.utils import timezone


class Report(models.Model):
    """Generated analytics reports (`reports`) computed from live DB records."""

    TYPE_CHOICES = [
        ("Health Report", "Health Report"),
        ("Patient Monitoring Report", "Patient Monitoring Report"),
        ("Security Report", "Security Report"),
        ("Suspicious Activity Report", "Suspicious Activity Report"),
        ("Machine Learning Evaluation Report", "Machine Learning Evaluation Report"),
    ]
    FORMAT_CHOICES = [("JSON", "JSON"), ("CSV", "CSV"), ("PDF", "PDF")]
    STATUS_CHOICES = [("Completed", "Completed"), ("Processing", "Processing"), ("Failed", "Failed")]

    report_code = models.CharField(max_length=32, unique=True, db_index=True)
    report_name = models.CharField(max_length=180)
    report_type = models.CharField(max_length=64, choices=TYPE_CHOICES, default="Health Report", db_index=True)
    generated_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="generated_reports",
    )
    start_date = models.DateField(null=True, blank=True)
    end_date = models.DateField(null=True, blank=True)
    report_format = models.CharField(max_length=16, choices=FORMAT_CHOICES, default="JSON")
    report_status = models.CharField(max_length=24, choices=STATUS_CHOICES, default="Completed", db_index=True)
    file_path = models.CharField(max_length=500, null=True, blank=True)
    summary_data = models.JSONField(default=dict, blank=True)
    generated_at = models.DateTimeField(default=timezone.now, db_index=True)

    class Meta:
        db_table = "reports"
        ordering = ["-generated_at"]
        indexes = [
            models.Index(fields=["report_type", "generated_at"]),
        ]

    def __str__(self):
        return f"{self.report_code} - {self.report_name}"


class MLModelRegistry(models.Model):
    """Tracks trained Health & Cybersecurity ML models (`ml_model_registry`). Metrics stay NULL until evaluated."""

    MODEL_TYPE_CHOICES = [
        ("Health Analysis", "Health Analysis"),
        ("Security Detection", "Security Detection"),
    ]
    STATUS_CHOICES = [
        ("Registered", "Registered"),
        ("Trained", "Trained"),
        ("Active", "Active"),
        ("Archived", "Archived"),
    ]

    model_name = models.CharField(max_length=120, db_index=True)
    model_type = models.CharField(max_length=40, choices=MODEL_TYPE_CHOICES, db_index=True)
    model_version = models.CharField(max_length=32, default="1.0.0")
    model_file_path = models.CharField(max_length=500, blank=True, default="")
    algorithm_name = models.CharField(max_length=120)
    training_date = models.DateTimeField(null=True, blank=True)
    accuracy = models.FloatField(null=True, blank=True)
    precision = models.FloatField(null=True, blank=True)
    recall = models.FloatField(null=True, blank=True)
    f1_score = models.FloatField(null=True, blank=True)
    confusion_matrix = models.JSONField(null=True, blank=True)
    model_status = models.CharField(max_length=24, choices=STATUS_CHOICES, default="Registered", db_index=True)
    created_at = models.DateTimeField(auto_now_add=True, db_index=True)

    class Meta:
        db_table = "ml_model_registry"
        ordering = ["-created_at"]
        constraints = [
            models.UniqueConstraint(fields=["model_name", "model_version"], name="uq_model_name_version"),
        ]

    def __str__(self):
        return f"{self.model_name} v{self.model_version} ({self.model_status})"
