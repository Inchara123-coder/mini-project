"""Serializers for normalized `health_readings` and `health_analysis`."""
from rest_framework import serializers

from apps.patients.models import Patient
from .models import HealthAnalysis, HealthReading


class HealthAnalysisSerializer(serializers.ModelSerializer):
    class Meta:
        model = HealthAnalysis
        fields = [
            "id",
            "heart_rate_status",
            "temperature_status",
            "spo2_status",
            "blood_pressure_status",
            "respiratory_rate_status",
            "overall_risk_level",
            "detected_anomalies",
            "analysis_method",
            "ml_probabilities",
            "recommended_action",
            "analyzed_at",
        ]


class HealthReadingSerializer(serializers.ModelSerializer):
    reading_id = serializers.CharField(source="reading_code", read_only=True)
    patient_id = serializers.CharField(source="patient.patient_code", read_only=True)
    patient_name = serializers.CharField(source="patient.patient_name", read_only=True)
    spo2_percentage = serializers.IntegerField(source="spo2_level", read_only=True)
    status = serializers.CharField(read_only=True)
    recorded_by_name = serializers.CharField(source="recorded_by.full_name", read_only=True, default=None)
    analysis = HealthAnalysisSerializer(read_only=True)

    class Meta:
        model = HealthReading
        fields = [
            "id",
            "reading_code",
            "reading_id",
            "patient_id",
            "patient_name",
            "heart_rate",
            "body_temperature",
            "spo2_level",
            "spo2_percentage",
            "systolic_bp",
            "diastolic_bp",
            "respiratory_rate",
            "status",
            "recorded_at",
            "recorded_by_name",
            "created_at",
            "analysis",
        ]


class HealthReadingCreateSerializer(serializers.Serializer):
    patient_id = serializers.CharField(required=False)
    patient_code = serializers.CharField(required=False)
    heart_rate = serializers.IntegerField(min_value=20, max_value=250)
    body_temperature = serializers.FloatField(min_value=30.0, max_value=45.0)
    spo2_level = serializers.IntegerField(min_value=40, max_value=100, required=False)
    spo2_percentage = serializers.IntegerField(min_value=40, max_value=100, required=False)
    systolic_bp = serializers.IntegerField(min_value=50, max_value=280)
    diastolic_bp = serializers.IntegerField(min_value=30, max_value=180)
    respiratory_rate = serializers.IntegerField(min_value=4, max_value=70)

    def validate(self, attrs):
        code = (attrs.get("patient_code") or attrs.get("patient_id") or "").strip()
        if not code:
            raise serializers.ValidationError({"patient_id": "Patient code/ID is required."})
        patient = Patient.objects.filter(patient_code__iexact=code, is_archived=False).first()
        if not patient:
            raise serializers.ValidationError({"patient_id": f"Active patient '{code}' was not found."})
        attrs["patient"] = patient

        spo2 = attrs.get("spo2_level", attrs.get("spo2_percentage"))
        if spo2 is None:
            raise serializers.ValidationError({"spo2_level": "SpO2 level (%) is required."})
        attrs["spo2_level"] = spo2

        if attrs["diastolic_bp"] >= attrs["systolic_bp"]:
            raise serializers.ValidationError({"diastolic_bp": "Diastolic BP must be lower than Systolic BP."})
        return attrs
