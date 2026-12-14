"""Centralized Alert Management Views with role-enforced actions."""
from django.db.models import Q
from django.utils import timezone
from rest_framework import status
from rest_framework.views import APIView

from apps.audit_logs.services import AuditService
from apps.core.permissions import AlertAccessPermission, ROLE_ADMIN, ROLE_DOCTOR, ROLE_SECURITY, ROLE_STAFF
from apps.core.responses import error_response, success_response
from .models import HealthAlert, SecurityAlert
from .serializers import HealthAlertSerializer, SecurityAlertSerializer


def _resolve_alert_object(alert_lookup):
    ha = HealthAlert.objects.select_related("patient", "acknowledged_by", "resolved_by").filter(
        alert_code__iexact=str(alert_lookup)
    ).first()
    if ha:
        return ha, HealthAlertSerializer
    sa = SecurityAlert.objects.select_related("event", "user", "acknowledged_by", "resolved_by").filter(
        alert_code__iexact=str(alert_lookup)
    ).first()
    if sa:
        return sa, SecurityAlertSerializer
    return None, None


class AlertListView(APIView):
    permission_classes = [AlertAccessPermission]

    def get(self, request):
        role = request.user.role
        alert_type = (request.query_params.get("type") or "all").strip().lower()
        severity = (request.query_params.get("severity") or "all").strip()
        status_filter = (request.query_params.get("status") or "all").strip()
        search = (request.query_params.get("search") or "").strip()

        items = []
        include_health = (role in (ROLE_ADMIN, ROLE_DOCTOR, ROLE_STAFF) or request.user.is_superuser) and alert_type in ("all", "health", "health alert")
        include_security = (role in (ROLE_ADMIN, ROLE_SECURITY) or request.user.is_superuser) and alert_type in ("all", "security", "security alert")

        if include_health:
            hq = HealthAlert.objects.select_related("patient", "acknowledged_by", "resolved_by").all()
            if severity.lower() != "all":
                hq = hq.filter(severity__iexact=severity)
            if status_filter.lower() != "all":
                hq = hq.filter(alert_status__iexact=status_filter)
            if search:
                hq = hq.filter(
                    Q(alert_code__icontains=search)
                    | Q(patient__patient_code__icontains=search)
                    | Q(patient__patient_name__icontains=search)
                    | Q(alert_description__icontains=search)
                )
            items.extend(HealthAlertSerializer(hq, many=True).data)

        if include_security:
            sq = SecurityAlert.objects.select_related("event", "user", "acknowledged_by", "resolved_by").all()
            if severity.lower() != "all":
                sq = sq.filter(severity__iexact=severity)
            if status_filter.lower() != "all":
                sq = sq.filter(alert_status__iexact=status_filter)
            if search:
                sq = sq.filter(
                    Q(alert_code__icontains=search)
                    | Q(alert_type__icontains=search)
                    | Q(description__icontains=search)
                    | Q(ip_address__icontains=search)
                )
            items.extend(SecurityAlertSerializer(sq, many=True).data)

        items.sort(key=lambda x: x["created_at"], reverse=True)
        return success_response("Alerts retrieved successfully", {"count": len(items), "results": items})


class AlertDetailView(APIView):
    permission_classes = [AlertAccessPermission]

    def get(self, request, alert_id):
        obj, ser_cls = _resolve_alert_object(alert_id)
        if not obj:
            return error_response("Alert not found", status_code=status.HTTP_404_NOT_FOUND)
        self.check_object_permissions(request, obj)
        return success_response("Alert details retrieved", ser_cls(obj).data)


class AlertAcknowledgeView(APIView):
    permission_classes = [AlertAccessPermission]
    action_name = "acknowledge"

    def patch(self, request, alert_id):
        obj, ser_cls = _resolve_alert_object(alert_id)
        if not obj:
            return error_response("Alert not found", status_code=status.HTTP_404_NOT_FOUND)
        self.check_object_permissions(request, obj)

        if obj.alert_status == "Resolved":
            return error_response("Resolved alerts cannot be re-acknowledged.")

        obj.alert_status = "Acknowledged"
        obj.is_read = True
        obj.acknowledged_by = request.user
        obj.acknowledged_at = timezone.now()
        note = (request.data.get("resolution_notes") or request.data.get("resolution_details") or "").strip()
        if note:
            obj.resolution_notes = note
        obj.save()

        label = "Health Alert" if isinstance(obj, HealthAlert) else "Security Alert"
        AuditService.log("Alert Acknowledged", label, obj.alert_code, user=request.user, request=request)
        return success_response("Alert acknowledged", ser_cls(obj).data)


class AlertResolveView(APIView):
    permission_classes = [AlertAccessPermission]
    action_name = "resolve"

    def patch(self, request, alert_id):
        obj, ser_cls = _resolve_alert_object(alert_id)
        if not obj:
            return error_response("Alert not found", status_code=status.HTTP_404_NOT_FOUND)
        self.check_object_permissions(request, obj)

        obj.alert_status = "Resolved"
        obj.is_read = True
        obj.resolved_by = request.user
        obj.resolved_at = timezone.now()
        note = (request.data.get("resolution_notes") or request.data.get("resolution_details") or "").strip()
        if note:
            obj.resolution_notes = note
        elif not obj.resolution_notes:
            obj.resolution_notes = "Reviewed and resolved by authorized staff."
        obj.save()

        label = "Health Alert" if isinstance(obj, HealthAlert) else "Security Alert"
        AuditService.log("Alert Resolved", label, obj.alert_code, user=request.user, request=request)
        return success_response("Alert resolved", ser_cls(obj).data)


class AlertReadView(APIView):
    permission_classes = [AlertAccessPermission]
    action_name = "read"

    def patch(self, request, alert_id):
        obj, ser_cls = _resolve_alert_object(alert_id)
        if not obj:
            return error_response("Alert not found", status_code=status.HTTP_404_NOT_FOUND)
        self.check_object_permissions(request, obj)
        obj.is_read = True
        obj.save(update_fields=["is_read"])
        return success_response("Alert marked as read", ser_cls(obj).data)
