"""Serializers for normalized `security_events`, `security_analysis`, and `dataset_uploads`."""
from rest_framework import serializers
from .models import DatasetUpload, SecurityAnalysis, SecurityEvent


class SecurityAnalysisSerializer(serializers.ModelSerializer):
    class Meta:
        model = SecurityAnalysis
        fields = [
            "id",
            "risk_score",
            "risk_level",
            "detected_behaviour",
            "detection_reason",
            "analysis_method",
            "ml_probabilities",
            "recommended_action",
            "analyzed_at",
        ]


class SecurityEventSerializer(serializers.ModelSerializer):
    event_id = serializers.CharField(source="event_code", read_only=True)
    user_identifier = serializers.CharField(read_only=True)
    risk_level = serializers.CharField(source="analysis.risk_level", read_only=True, default="Low")
    risk_score = serializers.IntegerField(source="analysis.risk_score", read_only=True, default=0)
    analysis = SecurityAnalysisSerializer(read_only=True)

    class Meta:
        model = SecurityEvent
        fields = [
            "id",
            "event_code",
            "event_id",
            "user_id",
            "user_identifier",
            "ip_address",
            "event_type",
            "login_timestamp",
            "failed_attempts",
            "access_type",
            "request_frequency",
            "activity_description",
            "activity_status",
            "risk_level",
            "risk_score",
            "created_at",
            "analysis",
        ]


class SecurityEventCreateSerializer(serializers.Serializer):
    event_id = serializers.CharField(required=False, allow_blank=True)
    event_code = serializers.CharField(required=False, allow_blank=True)
    user_id = serializers.CharField(max_length=64)
    ip_address = serializers.IPAddressField()
    login_timestamp = serializers.DateTimeField(required=False)
    failed_attempts = serializers.IntegerField(min_value=0, required=False, default=0)
    failed_login_attempts = serializers.IntegerField(min_value=0, required=False, default=0)
    access_type = serializers.CharField(max_length=120, default="Web Portal")
    request_frequency = serializers.IntegerField(min_value=0, default=10)
    event_type = serializers.CharField(max_length=80, required=False, allow_blank=True)
    activity_description = serializers.CharField(required=False, allow_blank=True)

    def validate(self, attrs):
        attrs["failed_attempts"] = attrs.get("failed_attempts") or attrs.get("failed_login_attempts") or 0
        attrs["event_code"] = (attrs.get("event_code") or attrs.get("event_id") or "").strip()
        return attrs


class DatasetUploadSerializer(serializers.ModelSerializer):
    class Meta:
        model = DatasetUpload
        fields = [
            "id",
            "file_name",
            "total_records",
            "valid_records",
            "rejected_records",
            "processing_status",
            "uploaded_at",
        ]
