"""Normalized HealthReading (`health_readings`) and HealthAnalysis (`health_analysis`) models."""
from django.conf import settings
from django.core.validators import MaxValueValidator, MinValueValidator
from django.db import models
from django.utils import timezone

from apps.patients.models import Patient


class HealthReading(models.Model):
    """Stores raw physiological vital sign readings (`health_readings`) separate from analysis."""

    reading_code = models.CharField(max_length=24, unique=True, db_index=True)
    patient = models.ForeignKey(Patient, on_delete=models.CASCADE, related_name="health_readings")
    heart_rate = models.PositiveIntegerField(validators=[MinValueValidator(20), MaxValueValidator(250)])
    body_temperature = models.FloatField(validators=[MinValueValidator(30.0), MaxValueValidator(45.0)])
    spo2_level = models.PositiveIntegerField(validators=[MinValueValidator(40), MaxValueValidator(100)])
    systolic_bp = models.PositiveIntegerField(validators=[MinValueValidator(50), MaxValueValidator(280)])
    diastolic_bp = models.PositiveIntegerField(validators=[MinValueValidator(30), MaxValueValidator(180)])
    respiratory_rate = models.PositiveIntegerField(validators=[MinValueValidator(4), MaxValueValidator(70)])
    recorded_at = models.DateTimeField(default=timezone.now, db_index=True)
    recorded_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="recorded_health_readings",
    )
    created_at = models.DateTimeField(auto_now_add=True, db_index=True)

    class Meta:
        db_table = "health_readings"
        ordering = ["-recorded_at", "-created_at"]
        indexes = [
            models.Index(fields=["patient", "recorded_at"]),
            models.Index(fields=["recorded_at"]),
        ]

    @property
    def reading_id(self):
        return self.reading_code

    @property
    def spo2_percentage(self):
        return self.spo2_level

    @property
    def status(self):
        if hasattr(self, "analysis") and self.analysis:
            return self.analysis.overall_risk_level
        return "Normal"

    def __str__(self):
        return f"{self.reading_code} ({self.patient.patient_code})"


class HealthAnalysis(models.Model):
    """Normalized `health_analysis` table storing parameter-level screening and ML output."""

    RISK_CHOICES = [("Normal", "Normal"), ("Warning", "Warning"), ("Critical", "Critical")]

    reading = models.OneToOneField(HealthReading, on_delete=models.CASCADE, related_name="analysis")
    heart_rate_status = models.CharField(max_length=20, choices=RISK_CHOICES, default="Normal")
    temperature_status = models.CharField(max_length=20, choices=RISK_CHOICES, default="Normal")
    spo2_status = models.CharField(max_length=20, choices=RISK_CHOICES, default="Normal")
    blood_pressure_status = models.CharField(max_length=20, choices=RISK_CHOICES, default="Normal")
    respiratory_rate_status = models.CharField(max_length=20, choices=RISK_CHOICES, default="Normal")
    overall_risk_level = models.CharField(max_length=20, choices=RISK_CHOICES, default="Normal", db_index=True)
    detected_anomalies = models.JSONField(default=list, blank=True)
    analysis_method = models.CharField(max_length=120, default="Rule Screening + ML Classifier")
    ml_probabilities = models.JSONField(null=True, blank=True)
    recommended_action = models.TextField(blank=True, default="")
    analyzed_at = models.DateTimeField(default=timezone.now, db_index=True)

    class Meta:
        db_table = "health_analysis"
        ordering = ["-analyzed_at"]
        indexes = [
            models.Index(fields=["overall_risk_level", "analyzed_at"]),
        ]

    def __str__(self):
        return f"Analysis for {self.reading.reading_code}: {self.overall_risk_level}"
