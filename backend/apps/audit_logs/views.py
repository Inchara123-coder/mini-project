"""Read-only Audit Logs API."""
from rest_framework import generics, serializers

from apps.core.permissions import IsSecurityOrAdmin, ROLE_ADMIN
from .models import AuditLog


class AuditLogSerializer(serializers.ModelSerializer):
    username = serializers.CharField(source="user.username", read_only=True, default=None)

    class Meta:
        model = AuditLog
        fields = [
            "id",
            "log_id",
            "user_id",
            "username",
            "actor_identifier",
            "action",
            "module_name",
            "record_id",
            "ip_address",
            "description",
            "status",
            "details",
            "timestamp",
        ]


class AuditLogListView(generics.ListAPIView):
    queryset = AuditLog.objects.select_related("user").all()
    serializer_class = AuditLogSerializer
    permission_classes = [IsSecurityOrAdmin]
    filterset_fields = ["action", "module_name", "status"]
    search_fields = ["log_id", "actor_identifier", "action", "module_name", "record_id", "ip_address"]
    ordering_fields = ["timestamp", "action", "module_name", "status"]

    def get_queryset(self):
        qs = super().get_queryset()
        user = self.request.user
        if user.is_superuser or user.role == ROLE_ADMIN:
            return qs
        # Security Personnel can view security/auth logs only (never patient/clinical records)
        return qs.filter(
            module_name__in=("Authentication", "Cybersecurity Analysis", "Security Alerts", "Dataset Upload")
        )
