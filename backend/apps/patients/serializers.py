"""Patient serializers matching normalized `patients` schema."""
from rest_framework import serializers
from .models import Patient


class PatientSerializer(serializers.ModelSerializer):
    patient_id = serializers.CharField(source="patient_code", read_only=True)
    full_name = serializers.CharField(source="patient_name", read_only=True)
    latest_health_status = serializers.CharField(source="health_status", read_only=True)
    created_by_name = serializers.CharField(source="created_by.full_name", read_only=True, default=None)

    class Meta:
        model = Patient
        fields = [
            "id",
            "patient_code",
            "patient_id",
            "patient_name",
            "full_name",
            "age",
            "gender",
            "contact_number",
            "email",
            "address",
            "ward",
            "attending_physician",
            "registration_date",
            "health_status",
            "latest_health_status",
            "last_monitored_at",
            "is_archived",
            "created_by_name",
            "created_at",
            "updated_at",
        ]
        read_only_fields = ["id", "is_archived", "created_at", "updated_at"]

    def validate_patient_code(self, value):
        cleaned = value.strip().upper()
        if not cleaned:
            raise serializers.ValidationError("Patient code cannot be blank.")
        return cleaned

    def validate_patient_name(self, value):
        cleaned = value.strip()
        if len(cleaned) < 2:
            raise serializers.ValidationError("Patient name must be at least 2 characters.")
        return cleaned
