"""Patient Management ViewSet with Search, History, and Soft Archival."""
from django.db.models import Q
from django.shortcuts import get_object_or_404
from rest_framework import status, viewsets
from rest_framework.decorators import action

from apps.audit_logs.services import AuditService
from apps.core.permissions import PatientAccessPermission
from apps.core.responses import error_response, success_response
from .models import Patient
from .serializers import PatientSerializer


class PatientViewSet(viewsets.ModelViewSet):
    queryset = Patient.objects.filter(is_archived=False).select_related("created_by")
    serializer_class = PatientSerializer
    permission_classes = [PatientAccessPermission]
    filterset_fields = ["health_status", "gender"]
    search_fields = ["patient_code", "patient_name", "ward", "attending_physician"]
    ordering_fields = ["patient_code", "patient_name", "age", "health_status", "last_monitored_at", "created_at"]

    def get_object(self):
        lookup = self.kwargs.get("pk")
        qs = self.get_queryset()
        if lookup and str(lookup).isdigit():
            obj = qs.filter(pk=int(lookup)).first()
            if obj:
                self.check_object_permissions(self.request, obj)
                return obj
        obj = get_object_or_404(qs, patient_code__iexact=str(lookup))
        self.check_object_permissions(self.request, obj)
        return obj

    def _normalize_payload(self, raw_data):
        data = raw_data.copy()
        if "patient_id" in data and "patient_code" not in data:
            data["patient_code"] = data["patient_id"]
        if "full_name" in data and "patient_name" not in data:
            data["patient_name"] = data["full_name"]
        if "latest_health_status" in data and "health_status" not in data:
            data["health_status"] = data["latest_health_status"]
        return data

    def create(self, request, *args, **kwargs):
        data = self._normalize_payload(request.data)
        if not data.get("patient_code"):
            next_num = 1001 + Patient.objects.count()
            candidate = f"PAT-{next_num}"
            while Patient.objects.filter(patient_code=candidate).exists():
                next_num += 1
                candidate = f"PAT-{next_num}"
            data["patient_code"] = candidate

        serializer = self.get_serializer(data=data)
        if not serializer.is_valid():
            return error_response("Invalid patient information", serializer.errors)
        patient = serializer.save(created_by=request.user)
        AuditService.log("Patient Registered", "Patient Management", patient.patient_code, user=request.user, request=request)
        return success_response("Patient registered successfully", PatientSerializer(patient).data, status.HTTP_201_CREATED)

    def retrieve(self, request, *args, **kwargs):
        patient = self.get_object()
        AuditService.log("Patient Record Viewed", "Patient Management", patient.patient_code, user=request.user, request=request)
        return success_response("Patient details retrieved", PatientSerializer(patient).data)

    def update(self, request, *args, **kwargs):
        partial = kwargs.pop("partial", False)
        instance = self.get_object()
        data = self._normalize_payload(request.data)
        serializer = self.get_serializer(instance, data=data, partial=partial)
        if not serializer.is_valid():
            return error_response("Invalid patient update payload", serializer.errors)
        patient = serializer.save()
        AuditService.log("Patient Record Modified", "Patient Management", patient.patient_code, user=request.user, request=request)
        return success_response("Patient updated successfully", PatientSerializer(patient).data)

    def destroy(self, request, *args, **kwargs):
        """Soft-archives healthcare records to preserve audit and clinical history integrity."""
        instance = self.get_object()
        pid = instance.patient_code
        instance.archive()
        AuditService.log("Patient Record Archived", "Patient Management", pid, user=request.user, request=request)
        return success_response("Patient record archived safely")

    @action(detail=False, methods=["get"], url_path="search")
    def search(self, request):
        q = (request.query_params.get("q") or "").strip()
        status_filter = (request.query_params.get("status") or "").strip()
        qs = self.get_queryset()
        if q:
            qs = qs.filter(
                Q(patient_code__icontains=q)
                | Q(patient_name__icontains=q)
                | Q(ward__icontains=q)
                | Q(attending_physician__icontains=q)
            )
        if status_filter and status_filter.lower() != "all":
            qs = qs.filter(health_status__iexact=status_filter)

        page = self.paginate_queryset(qs)
        if page is not None:
            return self.get_paginated_response(PatientSerializer(page, many=True).data)
        return success_response("Patient search results", PatientSerializer(qs, many=True).data)

    @action(detail=True, methods=["get"], url_path="history")
    def history(self, request, pk=None):
        patient = self.get_object()
        from apps.alerts.serializers import HealthAlertSerializer
        from apps.health_monitoring.serializers import HealthReadingSerializer

        readings = patient.health_readings.select_related("analysis", "recorded_by").all()[:30]
        alerts = patient.health_alerts.select_related("acknowledged_by", "resolved_by").all()[:20]

        timeline = []
        for r in readings:
            timeline.append(
                {
                    "timestamp": r.recorded_at,
                    "event_type": "Health Reading",
                    "reference_id": r.reading_code,
                    "status": r.status,
                    "summary": f"HR {r.heart_rate} BPM, SpO2 {r.spo2_level}%, Temp {r.body_temperature}°C, BP {r.systolic_bp}/{r.diastolic_bp}",
                }
            )
        for a in alerts:
            timeline.append(
                {
                    "timestamp": a.created_at,
                    "event_type": "Health Alert",
                    "reference_id": a.alert_code,
                    "status": a.alert_status,
                    "summary": a.alert_description,
                }
            )
        timeline.sort(key=lambda item: item["timestamp"], reverse=True)

        return success_response(
            "Patient monitoring history retrieved",
            {
                "patient": PatientSerializer(patient).data,
                "latest_reading": HealthReadingSerializer(readings[0]).data if readings else None,
                "readings": HealthReadingSerializer(readings, many=True).data,
                "alerts": HealthAlertSerializer(alerts, many=True).data,
                "timeline": timeline,
            },
        )
