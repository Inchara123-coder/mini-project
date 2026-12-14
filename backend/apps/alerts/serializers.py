"""Serializers for normalized `health_alerts` and `security_alerts`."""
from rest_framework import serializers
from .models import HealthAlert, SecurityAlert


class HealthAlertSerializer(serializers.ModelSerializer):
    alert_id = serializers.CharField(source="alert_code", read_only=True)
    alert_type = serializers.SerializerMethodField()
    source_id = serializers.CharField(source="patient.patient_code", read_only=True)
    source_label = serializers.CharField(source="patient.patient_name", read_only=True)
    parameter = serializers.CharField(source="parameter_name", read_only=True)
    description = serializers.CharField(source="alert_description", read_only=True)
    status = serializers.CharField(source="alert_status", read_only=True)
    acknowledged_by_name = serializers.CharField(source="acknowledged_by.full_name", read_only=True, default=None)
    resolved_by_name = serializers.CharField(source="resolved_by.full_name", read_only=True, default=None)

    class Meta:
        model = HealthAlert
        fields = [
            "id",
            "alert_code",
            "alert_id",
            "alert_type",
            "severity",
            "source_id",
            "source_label",
            "parameter",
            "recorded_value",
            "description",
            "recommended_action",
            "alert_status",
            "status",
            "is_read",
            "acknowledged_by_name",
            "resolved_by_name",
            "resolution_notes",
            "created_at",
            "acknowledged_at",
            "resolved_at",
        ]

    def get_alert_type(self, obj):
        return "Health Alert"


class SecurityAlertSerializer(serializers.ModelSerializer):
    alert_id = serializers.CharField(source="alert_code", read_only=True)
    alert_type = serializers.SerializerMethodField()
    source_id = serializers.CharField(source="event.event_code", read_only=True)
    source_label = serializers.SerializerMethodField()
    parameter = serializers.CharField(source="alert_type", read_only=True)
    recorded_value = serializers.SerializerMethodField()
    status = serializers.CharField(source="alert_status", read_only=True)
    acknowledged_by_name = serializers.CharField(source="acknowledged_by.full_name", read_only=True, default=None)
    resolved_by_name = serializers.CharField(source="resolved_by.full_name", read_only=True, default=None)

    class Meta:
        model = SecurityAlert
        fields = [
            "id",
            "alert_code",
            "alert_id",
            "alert_type",
            "severity",
            "source_id",
            "source_label",
            "ip_address",
            "parameter",
            "recorded_value",
            "description",
            "recommended_action",
            "alert_status",
            "status",
            "is_read",
            "acknowledged_by_name",
            "resolved_by_name",
            "resolution_notes",
            "created_at",
            "acknowledged_at",
            "resolved_at",
        ]

    def get_alert_type(self, obj):
        return "Security Alert"

    def get_source_label(self, obj):
        return f"{obj.event.user_identifier} ({obj.ip_address or obj.event.ip_address})"

    def get_recorded_value(self, obj):
        return f"{obj.event.request_frequency} req/min | {obj.event.failed_attempts} fails"
