"""Normalized Patient (`patients`) database model with soft-deletion / archival support."""
from django.conf import settings
from django.core.validators import MaxValueValidator, MinValueValidator
from django.db import models
from django.utils import timezone

from apps.core.models import TimeStampedModel


class Patient(TimeStampedModel):
    """Normalized `patients` table with soft archival (`is_archived`) instead of destructive deletion."""

    GENDER_CHOICES = [("Male", "Male"), ("Female", "Female"), ("Other", "Other")]
    STATUS_CHOICES = [("Normal", "Normal"), ("Warning", "Warning"), ("Critical", "Critical")]

    patient_code = models.CharField(max_length=24, unique=True, db_index=True)
    patient_name = models.CharField(max_length=150, db_index=True)
    age = models.PositiveIntegerField(validators=[MinValueValidator(1), MaxValueValidator(120)])
    gender = models.CharField(max_length=16, choices=GENDER_CHOICES, default="Male")
    contact_number = models.CharField(max_length=32, blank=True, default="")
    email = models.EmailField(blank=True, default="")
    address = models.TextField(blank=True, default="")
    ward = models.CharField(max_length=120, blank=True, default="General Ward")
    attending_physician = models.CharField(max_length=120, blank=True, default="Dr. Rohan Kulkarni")
    registration_date = models.DateField(default=timezone.localdate, db_index=True)
    health_status = models.CharField(max_length=20, choices=STATUS_CHOICES, default="Normal", db_index=True)
    last_monitored_at = models.DateTimeField(null=True, blank=True, db_index=True)
    is_archived = models.BooleanField(default=False, db_index=True)
    archived_at = models.DateTimeField(null=True, blank=True)
    created_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="created_patients",
    )

    class Meta:
        db_table = "patients"
        ordering = ["-last_monitored_at", "-created_at"]
        indexes = [
            models.Index(fields=["health_status", "is_archived"]),
            models.Index(fields=["created_at"]),
        ]

    # Compatibility aliases for existing serializers/views
    @property
    def patient_id(self):
        return self.patient_code

    @property
    def full_name(self):
        return self.patient_name

    def archive(self):
        self.is_archived = True
        self.archived_at = timezone.now()
        self.save(update_fields=["is_archived", "archived_at", "updated_at"])

    def __str__(self):
        return f"{self.patient_code} - {self.patient_name}"
