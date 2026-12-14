"""Core views: SystemSettings API & Development Reset endpoint."""
from django.conf import settings
from rest_framework import serializers, status
from rest_framework.views import APIView

from apps.audit_logs.services import AuditService
from apps.core.models import SystemSetting
from apps.core.permissions import IsAdministrator
from apps.core.responses import error_response, success_response
from apps.core.seeding import reset_and_seed_demo_data


class SystemSettingSerializer(serializers.ModelSerializer):
    class Meta:
        model = SystemSetting
        fields = ["id", "setting_key", "setting_value", "category", "description", "is_sensitive", "updated_at"]


class SystemSettingView(APIView):
    permission_classes = [IsAdministrator]

    def get(self, request):
        qs = SystemSetting.objects.all()
        return success_response("System settings retrieved", SystemSettingSerializer(qs, many=True).data)

    def put(self, request):
        key = (request.data.get("setting_key") or "").strip()
        if not key:
            return error_response("setting_key is required.")
        obj, _ = SystemSetting.objects.update_or_create(
            setting_key=key,
            defaults={
                "setting_value": request.data.get("setting_value", {}),
                "category": request.data.get("category", "Security Policy"),
                "description": request.data.get("description", ""),
                "updated_by": request.user,
            },
        )
        AuditService.log("System Setting Updated", "System Settings", key, user=request.user, request=request)
        return success_response("System setting saved", SystemSettingSerializer(obj).data)


class ResetDemoDataView(APIView):
    """POST /api/core/reset-demo-data/ — Strictly restricted to DEBUG + Administrator."""

    permission_classes = [IsAdministrator]

    def post(self, request):
        if not settings.DEBUG or not settings.ENABLE_DEMO_RESET_ENDPOINT:
            return error_response(
                "Dataset reset is disabled outside development mode.",
                status_code=status.HTTP_403_FORBIDDEN,
            )
        summary = reset_and_seed_demo_data()
        return success_response("Database restored to baseline seeded dataset.", summary)
