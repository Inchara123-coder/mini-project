"""Cybersecurity Analysis, CSV Dataset Upload/Analysis, and Security Logs Views."""
import csv
import uuid

from django.db.models import Count, Q
from django.http import HttpResponse
from django.shortcuts import get_object_or_404
from django.utils import timezone
from rest_framework import generics, status, viewsets
from rest_framework.views import APIView

from apps.alerts.models import SecurityAlert
from apps.audit_logs.services import AuditService
from apps.core.permissions import IsSecurityOrAdmin
from apps.core.responses import error_response, success_response
from apps.notifications.services import NotificationService
from .models import SecurityAnalysis, SecurityEvent
from .serializers import DatasetUploadSerializer, SecurityEventCreateSerializer, SecurityEventSerializer
from .services import SecurityDetectionService, sanitize_csv_cell


class SecurityEventViewSet(viewsets.ModelViewSet):
    queryset = SecurityEvent.objects.select_related("user", "analysis").all()
    serializer_class = SecurityEventSerializer
    permission_classes = [IsSecurityOrAdmin]
    http_method_names = ["get", "post", "head", "options"]
    filterset_fields = ["activity_status", "analysis__risk_level", "event_type"]
    search_fields = ["event_code", "actor_identifier", "ip_address", "activity_description", "access_type"]
    ordering_fields = ["login_timestamp", "failed_attempts", "request_frequency", "analysis__risk_score"]

    def get_object(self):
        lookup = self.kwargs.get("pk")
        qs = self.get_queryset()
        if lookup and str(lookup).isdigit():
            obj = qs.filter(pk=int(lookup)).first()
            if obj:
                return obj
        return get_object_or_404(qs, event_code__iexact=str(lookup))

    def create(self, request, *args, **kwargs):
        serializer = SecurityEventCreateSerializer(data=request.data)
        if not serializer.is_valid():
            return error_response("Invalid security event payload", serializer.errors)

        ev, sec_analysis, analysis = SecurityDetectionService.persist_analyzed_event(serializer.validated_data)

        if ev.activity_status == "Suspicious":
            sev = sec_analysis.risk_level
            SecurityAlert.objects.create(
                alert_code=f"ALT-S{uuid.uuid4().hex[:6].upper()}",
                event=ev,
                user=ev.user,
                ip_address=ev.ip_address,
                alert_type=ev.event_type,
                severity=sev,
                description=sec_analysis.detected_behaviour,
                recommended_action=sec_analysis.recommended_action,
                alert_status="New",
            )

        return success_response(
            "Security event recorded and analyzed",
            {"event": SecurityEventSerializer(ev).data, "analysis": analysis},
            status.HTTP_201_CREATED,
        )

    def retrieve(self, request, *args, **kwargs):
        return success_response("Security event retrieved", SecurityEventSerializer(self.get_object()).data)


class SecurityAnalyseSingleView(APIView):
    permission_classes = [IsSecurityOrAdmin]

    def post(self, request):
        events = request.data.get("events")
        if isinstance(events, list):
            results = []
            for item in events:
                ser = SecurityEventCreateSerializer(data=item)
                if not ser.is_valid():
                    return error_response("Invalid event item in batch", ser.errors)
                results.append(SecurityDetectionService.analyze_event_dict(ser.validated_data))
            normal_count = sum(1 for r in results if r["activity_status"] == "Normal")
            return success_response(
                "Security events analyzed successfully",
                {"total": len(results), "normal": normal_count, "suspicious": len(results) - normal_count, "results": results},
            )

        serializer = SecurityEventCreateSerializer(data=request.data)
        if not serializer.is_valid():
            return error_response("Invalid security event payload", serializer.errors)
        return success_response(
            "Security event analyzed successfully",
            SecurityDetectionService.analyze_event_dict(serializer.validated_data),
        )


class SecurityUploadCSVView(APIView):
    permission_classes = [IsSecurityOrAdmin]

    def post(self, request):
        uploaded = request.FILES.get("file")
        try:
            records, upload_rec = SecurityDetectionService.parse_and_store_csv(uploaded, uploaded_by=request.user)
        except ValueError as exc:
            return error_response(str(exc), status_code=status.HTTP_400_BAD_REQUEST)

        AuditService.log(
            "Security CSV Uploaded",
            "Dataset Upload",
            str(upload_rec.id),
            user=request.user,
            request=request,
            details={"file_name": upload_rec.file_name, "valid_records": upload_rec.valid_records},
        )
        return success_response(
            f"CSV validated successfully ({len(records)} records ready for analysis).",
            {
                "upload": DatasetUploadSerializer(upload_rec).data,
                "record_count": len(records),
                "preview": records,
            },
        )


class SecurityAnalyseCSVView(APIView):
    permission_classes = [IsSecurityOrAdmin]

    def post(self, request):
        uploaded = request.FILES.get("file")
        upload_rec = None
        if uploaded:
            try:
                records, upload_rec = SecurityDetectionService.parse_and_store_csv(uploaded, uploaded_by=request.user)
            except ValueError as exc:
                return error_response(str(exc), status_code=status.HTTP_400_BAD_REQUEST)
        else:
            records = request.data.get("records")
            if not isinstance(records, list) or not records:
                return error_response("Provide either a CSV 'file' upload or a non-empty 'records' list.")

        persist = str(request.data.get("persist", "true")).lower() in ("true", "1", "yes")
        analyzed_results = []
        alerts_created = 0

        for item in records:
            ser = SecurityEventCreateSerializer(data=item)
            if not ser.is_valid():
                return error_response("Malformed record in CSV dataset", ser.errors)

            if persist:
                ev, sec_analysis, analysis = SecurityDetectionService.persist_analyzed_event(ser.validated_data)
                if ev.activity_status == "Suspicious":
                    alerts_created += 1
                    alert_code = f"ALT-S{uuid.uuid4().hex[:6].upper()}"
                    SecurityAlert.objects.create(
                        alert_code=alert_code,
                        event=ev,
                        user=ev.user,
                        ip_address=ev.ip_address,
                        alert_type=ev.event_type,
                        severity=sec_analysis.risk_level,
                        description=sec_analysis.detected_behaviour,
                        recommended_action=sec_analysis.recommended_action,
                        alert_status="New",
                    )
                    NotificationService.create_for_role_group(
                        roles=("Administrator", "Security Personnel"),
                        title=f"{sec_analysis.risk_level} Security Alert ({ev.user_identifier})",
                        message=sec_analysis.detected_behaviour,
                        notification_type="Critical Events" if sec_analysis.risk_level == "Critical" else "Security Alerts",
                        alert_id=alert_code,
                    )
            else:
                analysis = SecurityDetectionService.analyze_event_dict(ser.validated_data)

            analyzed_results.append(analysis)

        if upload_rec:
            upload_rec.processing_status = "Analyzed"
            upload_rec.save(update_fields=["processing_status"])

        normal_count = sum(1 for r in analyzed_results if r["activity_status"] == "Normal")
        suspicious_count = len(analyzed_results) - normal_count

        AuditService.log(
            "Security CSV Analyzed",
            "Cybersecurity Analysis",
            f"batch-{len(analyzed_results)}",
            user=request.user,
            request=request,
            details={"normal": normal_count, "suspicious": suspicious_count, "alerts_created": alerts_created},
        )

        return success_response(
            "CSV security events analyzed successfully",
            {
                "summary": {
                    "total_events": len(analyzed_results),
                    "normal_activities": normal_count,
                    "suspicious_activities": suspicious_count,
                    "alerts_generated": alerts_created,
                },
                "results": analyzed_results,
            },
        )


class SampleSecurityDatasetView(APIView):
    permission_classes = [IsSecurityOrAdmin]

    def get(self, request):
        response = HttpResponse(content_type="text/csv")
        response["Content-Disposition"] = 'attachment; filename="medshield_security_events_template.csv"'
        writer = csv.writer(response)
        writer.writerow(["Event ID", "User ID", "IP Address", "Login Time", "Failed Login Attempts", "Access Type", "Request Frequency"])
        writer.writerows([
            ["EVT-5001", "USR-002", "10.24.12.18", "2026-11-30 09:15", 0, "Web Portal", 12],
            ["EVT-5002", "USR-011", "185.220.101.92", "2026-11-30 02:40", 7, "Patient EHR Export API", 96],
            ["EVT-5003", "USR-003", "10.24.14.22", "2026-11-30 14:20", 0, "Ward Tablet", 10],
            ["EVT-5004", "USR-006", "192.168.18.77", "2026-11-30 16:45", 0, "Telemetry API", 138],
            ["EVT-5005", "USR-008", "45.141.84.19", "2026-11-30 03:10", 3, "Admin Console", 28],
        ])
        return response


class SecurityStatisticsView(APIView):
    permission_classes = [IsSecurityOrAdmin]

    def get(self, request):
        total = SecurityEvent.objects.count()
        successful = SecurityEvent.objects.filter(event_type="Successful Login").count()
        failed = SecurityEvent.objects.filter(failed_attempts__gt=0).count()
        suspicious = SecurityEvent.objects.filter(activity_status="Suspicious").count()
        high_risk = SecurityAnalysis.objects.filter(risk_level__in=["High", "Critical"]).count()
        critical_open = SecurityAlert.objects.filter(severity="Critical").exclude(alert_status="Resolved").count()

        overall_risk = "Low"
        if critical_open >= 2 or high_risk >= 4:
            overall_risk = "High"
        elif suspicious >= 3:
            overall_risk = "Moderate"

        return success_response(
            "Security statistics retrieved",
            {
                "total_login_attempts": total,
                "successful_logins": successful,
                "failed_login_attempts": failed,
                "suspicious_activities": suspicious,
                "high_risk_events": high_risk,
                "current_security_risk_level": overall_risk,
            },
        )


class SecurityTrendsView(APIView):
    permission_classes = [IsSecurityOrAdmin]

    def get(self, request):
        events = list(SecurityEvent.objects.select_related("analysis").order_by("-login_timestamp")[:15])
        events.reverse()
        return success_response(
            "Security trends retrieved",
            {
                "labels": [timezone.localtime(e.login_timestamp).strftime("%m-%d %H:%M") for e in events],
                "request_frequency": [e.request_frequency for e in events],
                "failed_attempts": [e.failed_attempts for e in events],
                "risk_scores": [e.analysis.risk_score if hasattr(e, "analysis") else 0 for e in events],
            },
        )


class SecurityRiskDistributionView(APIView):
    permission_classes = [IsSecurityOrAdmin]

    def get(self, request):
        dist = list(SecurityAnalysis.objects.values("risk_level").annotate(count=Count("id")))
        return success_response("Risk distribution retrieved", {"distribution": dist})


def _filter_security_logs(request):
    qs = SecurityEvent.objects.select_related("user", "analysis").all()
    user_q = (request.query_params.get("user_id") or "").strip()
    ip_q = (request.query_params.get("ip_address") or "").strip()
    search_q = (request.query_params.get("search") or "").strip()
    event_type = (request.query_params.get("event_type") or "").strip()
    risk_level = (request.query_params.get("risk_level") or "").strip()
    date_from = (request.query_params.get("date_from") or "").strip()
    date_to = (request.query_params.get("date_to") or "").strip()

    if user_q:
        qs = qs.filter(Q(actor_identifier__icontains=user_q) | Q(user__user_code__icontains=user_q))
    if ip_q:
        qs = qs.filter(ip_address__icontains=ip_q)
    if search_q:
        qs = qs.filter(
            Q(event_code__icontains=search_q)
            | Q(actor_identifier__icontains=search_q)
            | Q(ip_address__icontains=search_q)
            | Q(activity_description__icontains=search_q)
        )
    if event_type and event_type.lower() != "all":
        qs = qs.filter(event_type__iexact=event_type)
    if risk_level and risk_level.lower() != "all":
        cleaned_risk = risk_level.replace(" Risk", "").strip()
        qs = qs.filter(analysis__risk_level__iexact=cleaned_risk)
    if date_from:
        qs = qs.filter(login_timestamp__date__gte=date_from)
    if date_to:
        qs = qs.filter(login_timestamp__date__lte=date_to)

    ordering = request.query_params.get("ordering") or "-login_timestamp"
    allowed = {"login_timestamp", "-login_timestamp", "actor_identifier", "-actor_identifier", "analysis__risk_score", "-analysis__risk_score"}
    if ordering in allowed:
        qs = qs.order_by(ordering)
    return qs


class SecurityLogsListView(generics.ListAPIView):
    serializer_class = SecurityEventSerializer
    permission_classes = [IsSecurityOrAdmin]

    def get_queryset(self):
        return _filter_security_logs(self.request)


class SecurityLogDetailView(APIView):
    permission_classes = [IsSecurityOrAdmin]

    def get(self, request, pk):
        qs = SecurityEvent.objects.select_related("user", "analysis")
        ev = qs.filter(pk=pk).first() if str(pk).isdigit() else qs.filter(event_code__iexact=pk).first()
        if not ev:
            return error_response("Security log entry not found", status_code=status.HTTP_404_NOT_FOUND)
        return success_response("Security log details retrieved", SecurityEventSerializer(ev).data)


class SecurityLogsExportCSVView(APIView):
    permission_classes = [IsSecurityOrAdmin]

    def get(self, request):
        qs = _filter_security_logs(request)
        response = HttpResponse(content_type="text/csv")
        response["Content-Disposition"] = 'attachment; filename="medshield_security_logs.csv"'
        writer = csv.writer(response)
        writer.writerow(["Event Code", "User ID", "IP Address", "Event Type", "Timestamp", "Description", "Risk Level", "Activity Status"])
        for e in qs:
            risk = e.analysis.risk_level if hasattr(e, "analysis") else "Low"
            writer.writerow([
                sanitize_csv_cell(e.event_code),
                sanitize_csv_cell(e.user_identifier),
                sanitize_csv_cell(e.ip_address),
                sanitize_csv_cell(e.event_type),
                e.login_timestamp.isoformat(),
                sanitize_csv_cell(e.activity_description),
                sanitize_csv_cell(risk),
                sanitize_csv_cell(e.activity_status),
            ])
        return response
