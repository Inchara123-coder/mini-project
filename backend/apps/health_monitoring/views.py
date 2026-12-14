"""Health Monitoring Views using normalized `health_readings` and `health_analysis`."""
from django.db.models import Avg, Count
from django.shortcuts import get_object_or_404
from rest_framework import status, viewsets
from rest_framework.views import APIView

from apps.alerts.models import HealthAlert
from apps.alerts.serializers import HealthAlertSerializer
from apps.audit_logs.services import AuditService
from apps.core.permissions import HealthMonitoringPermission
from apps.core.responses import error_response, success_response
from apps.patients.models import Patient
from apps.patients.serializers import PatientSerializer
from .models import HealthAnalysis, HealthReading
from .serializers import HealthAnalysisSerializer, HealthReadingCreateSerializer, HealthReadingSerializer
from .services import HealthAnalysisService


class HealthReadingViewSet(viewsets.ModelViewSet):
    queryset = HealthReading.objects.select_related("patient", "recorded_by", "analysis").all()
    serializer_class = HealthReadingSerializer
    permission_classes = [HealthMonitoringPermission]
    filterset_fields = ["analysis__overall_risk_level", "patient__patient_code"]
    search_fields = ["reading_code", "patient__patient_code", "patient__patient_name"]
    ordering_fields = ["recorded_at", "heart_rate", "spo2_level", "body_temperature"]

    def get_object(self):
        lookup = self.kwargs.get("pk")
        qs = self.get_queryset()
        if lookup and str(lookup).isdigit():
            obj = qs.filter(pk=int(lookup)).first()
            if obj:
                return obj
        return get_object_or_404(qs, reading_code__iexact=str(lookup))

    def create(self, request, *args, **kwargs):
        serializer = HealthReadingCreateSerializer(data=request.data)
        if not serializer.is_valid():
            return error_response("Invalid health reading parameters", serializer.errors)

        data = serializer.validated_data
        patient = data["patient"]
        reading_payload = {
            "heart_rate": data["heart_rate"],
            "body_temperature": data["body_temperature"],
            "spo2_level": data["spo2_level"],
            "systolic_bp": data["systolic_bp"],
            "diastolic_bp": data["diastolic_bp"],
            "respiratory_rate": data["respiratory_rate"],
        }

        reading, analysis_obj, analysis_detail, alert = HealthAnalysisService.process_and_persist_reading(
            patient=patient,
            reading_data=reading_payload,
            recorded_by=request.user,
        )

        AuditService.log(
            "Health Reading Submitted",
            "Health Monitoring",
            reading.reading_code,
            user=request.user,
            request=request,
            details={"patient_code": patient.patient_code, "risk_level": analysis_obj.overall_risk_level},
        )

        return success_response(
            "Health reading saved and analyzed successfully",
            {
                "patient": PatientSerializer(patient).data,
                "reading": HealthReadingSerializer(reading).data,
                "analysis": HealthAnalysisSerializer(analysis_obj).data,
                "parameter_status": analysis_detail["parameter_status"],
                "unusual_values": analysis_detail["anomalies"],
                "recommended_action": analysis_detail["recommended_action"],
                "disclaimer": analysis_detail["disclaimer"],
                "generated_alert": HealthAlertSerializer(alert).data if alert else None,
            },
            status.HTTP_201_CREATED,
        )

    def retrieve(self, request, *args, **kwargs):
        return success_response("Health reading retrieved", HealthReadingSerializer(self.get_object()).data)

    def update(self, request, *args, **kwargs):
        instance = self.get_object()
        serializer = HealthReadingCreateSerializer(
            data={**request.data, "patient_code": request.data.get("patient_code", instance.patient.patient_code)}
        )
        if not serializer.is_valid():
            return error_response("Invalid health reading update", serializer.errors)
        data = serializer.validated_data
        analysis = HealthAnalysisService.evaluate_with_ml(data, patient_age=instance.patient.age)
        for field in ("heart_rate", "body_temperature", "spo2_level", "systolic_bp", "diastolic_bp", "respiratory_rate"):
            setattr(instance, field, data[field])
        instance.save()

        HealthAnalysis.objects.update_or_create(
            reading=instance,
            defaults={
                "heart_rate_status": analysis["heart_rate_status"],
                "temperature_status": analysis["temperature_status"],
                "spo2_status": analysis["spo2_status"],
                "blood_pressure_status": analysis["blood_pressure_status"],
                "respiratory_rate_status": analysis["respiratory_rate_status"],
                "overall_risk_level": analysis["status"],
                "detected_anomalies": analysis["anomalies"],
                "analysis_method": analysis["analysis_method"],
                "ml_probabilities": analysis.get("ml_probabilities"),
                "recommended_action": analysis["recommended_action"],
            },
        )
        AuditService.log("Health Reading Updated", "Health Monitoring", instance.reading_code, user=request.user, request=request)
        return success_response("Health reading updated", HealthReadingSerializer(instance).data)

    def destroy(self, request, *args, **kwargs):
        instance = self.get_object()
        rid = instance.reading_code
        instance.delete()
        AuditService.log("Health Reading Deleted", "Health Monitoring", rid, user=request.user, request=request)
        return success_response("Health reading deleted")


class PatientHealthReadingsView(APIView):
    permission_classes = [HealthMonitoringPermission]

    def get(self, request, patient_id):
        patient = get_object_or_404(Patient, patient_code__iexact=patient_id, is_archived=False)
        readings = HealthReading.objects.select_related("patient", "recorded_by", "analysis").filter(patient=patient)
        return success_response(
            "Patient health readings retrieved",
            {
                "patient": PatientSerializer(patient).data,
                "readings": HealthReadingSerializer(readings, many=True).data,
            },
        )


class HealthTrendsView(APIView):
    permission_classes = [HealthMonitoringPermission]

    def get(self, request):
        readings = list(HealthReading.objects.select_related("patient").order_by("-recorded_at")[:20])
        readings.reverse()
        return success_response(
            "Health trends retrieved",
            {
                "labels": [f"{r.patient.patient_code} ({r.reading_code})" for r in readings],
                "heart_rate": [r.heart_rate for r in readings],
                "spo2_level": [r.spo2_level for r in readings],
                "body_temperature": [r.body_temperature for r in readings],
                "systolic_bp": [r.systolic_bp for r in readings],
                "diastolic_bp": [r.diastolic_bp for r in readings],
            },
        )


class HealthStatisticsView(APIView):
    permission_classes = [HealthMonitoringPermission]

    def get(self, request):
        total_readings = HealthReading.objects.count()
        normal_readings = HealthAnalysis.objects.filter(overall_risk_level="Normal").count()
        abnormal_readings = HealthAnalysis.objects.exclude(overall_risk_level="Normal").count()
        pending_alerts = HealthAlert.objects.exclude(alert_status="Resolved").count()
        averages = HealthReading.objects.aggregate(
            avg_heart_rate=Avg("heart_rate"),
            avg_spo2=Avg("spo2_level"),
            avg_temperature=Avg("body_temperature"),
        )
        by_status = list(HealthAnalysis.objects.values("overall_risk_level").annotate(count=Count("id")))

        return success_response(
            "Health monitoring statistics retrieved",
            {
                "total_patients_monitored": Patient.objects.filter(is_archived=False).count(),
                "total_readings": total_readings,
                "normal_readings": normal_readings,
                "abnormal_readings": abnormal_readings,
                "pending_health_alerts": pending_alerts,
                "averages": {k: round(v, 2) if v is not None else 0 for k, v in averages.items()},
                "status_distribution": by_status,
            },
        )
