"""Aggregated Dashboard APIs, Reports, CSV Export, and MLModelRegistry Views."""
import csv
import uuid

from django.db.models import Count
from django.http import HttpResponse
from django.shortcuts import get_object_or_404
from django.utils import timezone
from rest_framework import serializers, status
from rest_framework.permissions import IsAuthenticated
from rest_framework.views import APIView

from apps.alerts.models import HealthAlert, SecurityAlert
from apps.alerts.serializers import HealthAlertSerializer, SecurityAlertSerializer
from apps.audit_logs.models import AuditLog
from apps.audit_logs.services import AuditService
from apps.core.permissions import HasAllowedRole, IsClinicalStaff, IsSecurityOrAdmin, ROLE_ADMIN, ROLE_DOCTOR, ROLE_SECURITY, ROLE_STAFF
from apps.core.responses import error_response, success_response
from apps.cybersecurity.models import SecurityAnalysis, SecurityEvent
from apps.cybersecurity.services import sanitize_csv_cell
from apps.health_monitoring.models import HealthAnalysis, HealthReading
from apps.patients.models import Patient
from .models import MLModelRegistry, Report


class ReportSerializer(serializers.ModelSerializer):
    generated_by_name = serializers.CharField(source="generated_by.full_name", read_only=True, default=None)

    class Meta:
        model = Report
        fields = [
            "id",
            "report_code",
            "report_name",
            "report_type",
            "generated_by_name",
            "start_date",
            "end_date",
            "report_format",
            "report_status",
            "file_path",
            "summary_data",
            "generated_at",
        ]


class MLModelRegistrySerializer(serializers.ModelSerializer):
    class Meta:
        model = MLModelRegistry
        fields = [
            "id",
            "model_name",
            "model_type",
            "model_version",
            "model_file_path",
            "algorithm_name",
            "training_date",
            "accuracy",
            "precision",
            "recall",
            "f1_score",
            "confusion_matrix",
            "model_status",
            "created_at",
        ]


class DashboardOverviewView(APIView):
    permission_classes = [IsAuthenticated]

    def get(self, request):
        role = request.user.role
        can_clinical = request.user.is_superuser or role in (ROLE_ADMIN, ROLE_DOCTOR, ROLE_STAFF)
        can_security = request.user.is_superuser or role in (ROLE_ADMIN, ROLE_SECURITY)

        total_patients = Patient.objects.filter(is_archived=False).count() if can_clinical else None
        total_readings = HealthReading.objects.count() if can_clinical else None
        normal_readings = HealthAnalysis.objects.filter(overall_risk_level="Normal").count() if can_clinical else None
        abnormal_readings = HealthAnalysis.objects.exclude(overall_risk_level="Normal").count() if can_clinical else None
        health_alerts = HealthAlert.objects.exclude(alert_status="Resolved").count() if can_clinical else None

        security_alerts = SecurityAlert.objects.exclude(alert_status="Resolved").count() if can_security else None
        suspicious_activities = SecurityEvent.objects.filter(activity_status="Suspicious").count() if can_security else None
        critical_sec = SecurityAlert.objects.filter(severity="Critical").exclude(alert_status="Resolved").count() if can_security else 0

        overall_risk = "Low"
        if can_security:
            if critical_sec >= 2 or (security_alerts or 0) >= 5:
                overall_risk = "High"
            elif (suspicious_activities or 0) >= 3 or (security_alerts or 0) >= 2:
                overall_risk = "Moderate"
        else:
            overall_risk = "Restricted"

        return success_response(
            "Dashboard overview retrieved",
            {
                "total_registered_patients": total_patients,
                "total_health_readings": total_readings,
                "normal_health_readings": normal_readings,
                "abnormal_health_readings": abnormal_readings,
                "health_alerts": health_alerts,
                "security_alerts": security_alerts,
                "suspicious_activities": suspicious_activities,
                "overall_security_risk": overall_risk,
            },
        )


class DashboardHealthTrendsView(APIView):
    permission_classes = [IsClinicalStaff]

    def get(self, request):
        readings = list(HealthReading.objects.select_related("patient").order_by("-recorded_at")[:12])
        readings.reverse()
        return success_response(
            "Dashboard health trends retrieved",
            {
                "labels": [r.patient.patient_code for r in readings],
                "heart_rate": [r.heart_rate for r in readings],
                "spo2": [r.spo2_level for r in readings],
                "temperature": [r.body_temperature for r in readings],
            },
        )


class DashboardSecurityTrendsView(APIView):
    permission_classes = [IsSecurityOrAdmin]

    def get(self, request):
        events = list(SecurityEvent.objects.order_by("-login_timestamp")[:12])
        events.reverse()
        normal_count = SecurityEvent.objects.filter(activity_status="Normal").count()
        suspicious_count = SecurityEvent.objects.filter(activity_status="Suspicious").count()
        return success_response(
            "Dashboard security trends retrieved",
            {
                "labels": [timezone.localtime(e.login_timestamp).strftime("%H:%M") for e in events],
                "request_frequency": [e.request_frequency for e in events],
                "failed_attempts": [e.failed_attempts for e in events],
                "normal_vs_suspicious": {"normal": normal_count, "suspicious": suspicious_count},
            },
        )


class DashboardRecentActivitiesView(APIView):
    permission_classes = [IsAuthenticated]

    def get(self, request):
        role = request.user.role
        qs = AuditLog.objects.all()
        if not request.user.is_superuser and role != ROLE_ADMIN:
            if role == ROLE_SECURITY:
                qs = qs.filter(module_name__in=("Authentication", "Cybersecurity Analysis", "Security Alerts", "Dataset Upload"))
            else:
                qs = qs.filter(module_name__in=("Patient Management", "Health Monitoring", "Health Alerts"))
        logs = qs[:10]
        activities = [
            {
                "activity_id": l.log_id,
                "actor": l.actor_identifier,
                "activity_type": l.action,
                "resource": f"{l.module_name} {l.record_id}".strip(),
                "timestamp": l.timestamp,
                "status": l.status,
            }
            for l in logs
        ]
        return success_response("Recent activities retrieved", activities)


class DashboardRecentAlertsView(APIView):
    permission_classes = [IsAuthenticated]

    def get(self, request):
        role = request.user.role
        items = []
        if request.user.is_superuser or role in (ROLE_ADMIN, ROLE_DOCTOR, ROLE_STAFF):
            items.extend(HealthAlertSerializer(HealthAlert.objects.select_related("patient")[:10], many=True).data)
        if request.user.is_superuser or role in (ROLE_ADMIN, ROLE_SECURITY):
            items.extend(SecurityAlertSerializer(SecurityAlert.objects.select_related("event", "user")[:10], many=True).data)
        combined = sorted(items, key=lambda x: x["created_at"], reverse=True)[:15]
        return success_response("Recent alerts retrieved", combined)


class DashboardAlertDistributionView(APIView):
    permission_classes = [IsAuthenticated]

    def get(self, request):
        role = request.user.role
        health_by_sev = list(HealthAlert.objects.values("severity").annotate(count=Count("id"))) if (request.user.is_superuser or role in (ROLE_ADMIN, ROLE_DOCTOR, ROLE_STAFF)) else []
        sec_by_sev = list(SecurityAlert.objects.values("severity").annotate(count=Count("id"))) if (request.user.is_superuser or role in (ROLE_ADMIN, ROLE_SECURITY)) else []
        return success_response(
            "Alert distribution retrieved",
            {"health_alerts": health_by_sev, "security_alerts": sec_by_sev},
        )


def _build_health_summary(date_from=None, date_to=None):
    readings = HealthReading.objects.select_related("patient", "analysis").all()
    alerts = HealthAlert.objects.select_related("patient").all()
    if date_from:
        readings = readings.filter(recorded_at__date__gte=date_from)
        alerts = alerts.filter(created_at__date__gte=date_from)
    if date_to:
        readings = readings.filter(recorded_at__date__lte=date_to)
        alerts = alerts.filter(created_at__date__lte=date_to)

    return {
        "patients_total": Patient.objects.filter(is_archived=False).count(),
        "total_readings": readings.count(),
        "normal_readings": readings.filter(analysis__overall_risk_level="Normal").count(),
        "warning_readings": readings.filter(analysis__overall_risk_level="Warning").count(),
        "critical_readings": readings.filter(analysis__overall_risk_level="Critical").count(),
        "health_alerts_count": alerts.count(),
        "alert_history": HealthAlertSerializer(alerts[:25], many=True).data,
    }


def _build_security_summary(date_from=None, date_to=None):
    events = SecurityEvent.objects.select_related("analysis").all()
    alerts = SecurityAlert.objects.select_related("event", "user").all()
    if date_from:
        events = events.filter(login_timestamp__date__gte=date_from)
        alerts = alerts.filter(created_at__date__gte=date_from)
    if date_to:
        events = events.filter(login_timestamp__date__lte=date_to)
        alerts = alerts.filter(created_at__date__lte=date_to)

    return {
        "total_security_events": events.count(),
        "suspicious_activities": events.filter(activity_status="Suspicious").count(),
        "failed_login_events": events.filter(failed_attempts__gt=0).count(),
        "risk_distribution": list(SecurityAnalysis.objects.values("risk_level").annotate(count=Count("id"))),
        "security_incidents_count": alerts.count(),
        "incident_history": SecurityAlertSerializer(alerts[:25], many=True).data,
    }


class ReportListView(APIView):
    permission_classes = [HasAllowedRole]
    allowed_roles = (ROLE_ADMIN, ROLE_DOCTOR, ROLE_SECURITY)

    def get(self, request):
        reports = Report.objects.select_related("generated_by").all()
        if not request.user.is_superuser and request.user.role != ROLE_ADMIN:
            if request.user.role == ROLE_SECURITY:
                reports = reports.filter(report_type__in=("Security Report", "Suspicious Activity Report", "Machine Learning Evaluation Report"))
            elif request.user.role == ROLE_DOCTOR:
                reports = reports.filter(report_type__in=("Health Report", "Patient Monitoring Report", "Machine Learning Evaluation Report"))
        return success_response("Reports retrieved", ReportSerializer(reports, many=True).data)


class ReportGenerateView(APIView):
    permission_classes = [HasAllowedRole]
    allowed_roles = (ROLE_ADMIN, ROLE_DOCTOR, ROLE_SECURITY)

    def post(self, request):
        report_type = request.data.get("report_type", "Health Report")
        role = request.user.role
        if not request.user.is_superuser and role != ROLE_ADMIN:
            if role == ROLE_SECURITY and report_type in ("Health Report", "Patient Monitoring Report", "combined"):
                return error_response("Security Personnel cannot access patient health reports.", status_code=status.HTTP_403_FORBIDDEN)
            if role == ROLE_DOCTOR and report_type in ("Security Report", "Suspicious Activity Report", "combined"):
                return error_response("Clinical staff cannot generate cybersecurity incident reports.", status_code=status.HTTP_403_FORBIDDEN)

        start_date = request.data.get("start_date") or request.data.get("date_from") or None
        end_date = request.data.get("end_date") or request.data.get("date_to") or None
        report_name = request.data.get("report_name") or request.data.get("title") or f"{report_type} ({timezone.localdate()})"
        report_format = request.data.get("report_format", "JSON")

        summary = {}
        if report_type in ("Health Report", "Patient Monitoring Report", "combined"):
            summary["health"] = _build_health_summary(start_date, end_date)
        if report_type in ("Security Report", "Suspicious Activity Report", "combined"):
            summary["security"] = _build_security_summary(start_date, end_date)
        if report_type in ("Machine Learning Evaluation Report", "combined"):
            models_qs = MLModelRegistry.objects.all()
            summary["ml_evaluation"] = MLModelRegistrySerializer(models_qs, many=True).data

        report = Report.objects.create(
            report_code=f"RPT-{uuid.uuid4().hex[:8].upper()}",
            report_name=report_name[:180],
            report_type=report_type if report_type in dict(Report.TYPE_CHOICES) else "Health Report",
            generated_by=request.user,
            start_date=start_date,
            end_date=end_date,
            report_format=report_format,
            report_status="Completed",
            summary_data=summary,
        )
        AuditService.log("Report Generated", "Reports", report.report_code, user=request.user, request=request)
        return success_response("Report generated successfully", ReportSerializer(report).data, status.HTTP_201_CREATED)


class ReportDetailView(APIView):
    permission_classes = [HasAllowedRole]
    allowed_roles = (ROLE_ADMIN, ROLE_DOCTOR, ROLE_SECURITY)

    def get(self, request, report_id):
        report = get_object_or_404(Report, report_code__iexact=report_id)
        role = request.user.role
        if not request.user.is_superuser and role != ROLE_ADMIN:
            if role == ROLE_SECURITY and report.report_type in ("Health Report", "Patient Monitoring Report"):
                return error_response("Security Personnel cannot access patient health reports.", status_code=status.HTTP_403_FORBIDDEN)
            if role == ROLE_DOCTOR and report.report_type in ("Security Report", "Suspicious Activity Report"):
                return error_response("Clinical staff cannot access security reports.", status_code=status.HTTP_403_FORBIDDEN)
        return success_response("Report details retrieved", ReportSerializer(report).data)


class HealthReportView(APIView):
    permission_classes = [HasAllowedRole]
    allowed_roles = (ROLE_ADMIN, ROLE_DOCTOR, ROLE_STAFF)

    def get(self, request):
        date_from = request.query_params.get("start_date") or request.query_params.get("date_from")
        date_to = request.query_params.get("end_date") or request.query_params.get("date_to")
        return success_response("Health report retrieved", _build_health_summary(date_from, date_to))


class SecurityReportView(APIView):
    permission_classes = [HasAllowedRole]
    allowed_roles = (ROLE_ADMIN, ROLE_SECURITY)

    def get(self, request):
        date_from = request.query_params.get("start_date") or request.query_params.get("date_from")
        date_to = request.query_params.get("end_date") or request.query_params.get("date_to")
        return success_response("Cybersecurity report retrieved", _build_security_summary(date_from, date_to))


class MLEvaluationReportView(APIView):
    """Reads `ml_model_registry` — metrics remain NULL until models are trained and evaluated."""

    permission_classes = [HasAllowedRole]
    allowed_roles = (ROLE_ADMIN, ROLE_DOCTOR, ROLE_SECURITY)

    def get(self, request):
        models_qs = MLModelRegistry.objects.all()
        serialized = MLModelRegistrySerializer(models_qs, many=True).data
        return success_response(
            "ML model registry evaluation status retrieved",
            {
                "models": serialized,
                "evaluated_count": models_qs.filter(accuracy__isnull=False).count(),
                "note": "Metrics remain NULL until `python manage.py train_ml_models` trains and evaluates the models.",
            },
        )


class ReportExportCSVView(APIView):
    permission_classes = [HasAllowedRole]
    allowed_roles = (ROLE_ADMIN, ROLE_DOCTOR, ROLE_SECURITY)

    def get(self, request):
        date_from = request.query_params.get("start_date") or request.query_params.get("date_from")
        date_to = request.query_params.get("end_date") or request.query_params.get("date_to")
        response = HttpResponse(content_type="text/csv")
        response["Content-Disposition"] = 'attachment; filename="medshield_analytics_report.csv"'
        writer = csv.writer(response)
        writer.writerow(["Alert Code", "Alert Type", "Source", "Parameter / Vector", "Severity", "Status", "Created At", "Description"])

        role = request.user.role
        include_health = request.user.is_superuser or role in (ROLE_ADMIN, ROLE_DOCTOR)
        include_security = request.user.is_superuser or role in (ROLE_ADMIN, ROLE_SECURITY)

        hq = HealthAlert.objects.select_related("patient").all() if include_health else HealthAlert.objects.none()
        sq = SecurityAlert.objects.select_related("event", "user").all() if include_security else SecurityAlert.objects.none()
        if date_from:
            hq = hq.filter(created_at__date__gte=date_from)
            sq = sq.filter(created_at__date__gte=date_from)
        if date_to:
            hq = hq.filter(created_at__date__lte=date_to)
            sq = sq.filter(created_at__date__lte=date_to)

        for a in hq:
            writer.writerow([
                sanitize_csv_cell(a.alert_code),
                "Health Alert",
                sanitize_csv_cell(f"{a.patient.patient_code} ({a.patient.patient_name})"),
                sanitize_csv_cell(a.parameter_name),
                sanitize_csv_cell(a.severity),
                sanitize_csv_cell(a.alert_status),
                a.created_at.isoformat(),
                sanitize_csv_cell(a.alert_description),
            ])
        for a in sq:
            writer.writerow([
                sanitize_csv_cell(a.alert_code),
                "Security Alert",
                sanitize_csv_cell(f"{a.event.user_identifier} ({a.ip_address})"),
                sanitize_csv_cell(a.alert_type),
                sanitize_csv_cell(a.severity),
                sanitize_csv_cell(a.alert_status),
                a.created_at.isoformat(),
                sanitize_csv_cell(a.description),
            ])
        return response
