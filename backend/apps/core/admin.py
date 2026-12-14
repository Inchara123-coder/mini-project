"""Django admin registrations for all normalized models."""
from django.contrib import admin
from apps.accounts.models import OTPVerification, Permission, Role, RolePermission, User, UserSession
from apps.alerts.models import HealthAlert, SecurityAlert
from apps.audit_logs.models import AuditLog
from apps.core.models import SystemSetting
from apps.cybersecurity.models import DatasetUpload, SecurityAnalysis, SecurityEvent
from apps.health_monitoring.models import HealthAnalysis, HealthReading
from apps.notifications.models import Notification
from apps.patients.models import Patient
from apps.reports.models import MLModelRegistry, Report

admin.site.register([
    Role,
    Permission,
    RolePermission,
    User,
    OTPVerification,
    UserSession,
    SystemSetting,
    Patient,
    HealthReading,
    HealthAnalysis,
    HealthAlert,
    SecurityEvent,
    SecurityAnalysis,
    DatasetUpload,
    SecurityAlert,
    Notification,
    AuditLog,
    Report,
    MLModelRegistry,
])
