"""Root URL configuration connecting all modular APIs and Swagger/OpenAPI docs."""
from django.contrib import admin
from django.urls import include, path
from drf_spectacular.views import SpectacularAPIView, SpectacularSwaggerView

from apps.accounts.urls import auth_urlpatterns, users_urlpatterns
from apps.reports.urls import dashboard_urlpatterns, reports_urlpatterns

urlpatterns = [
    path("admin/", admin.site.urls),
    # OpenAPI / Swagger Documentation
    path("api/schema/", SpectacularAPIView.as_view(), name="api-schema"),
    path("api/docs/", SpectacularSwaggerView.as_view(url_name="api-schema"), name="api-docs"),
    # Core APIs
    path("api/auth/", include(auth_urlpatterns)),
    path("api/users/", include(users_urlpatterns)),
    path("api/patients/", include("apps.patients.urls")),
    path("api/health/", include("apps.health_monitoring.urls")),
    path("api/security/", include("apps.cybersecurity.urls")),
    path("api/alerts/", include("apps.alerts.urls")),
    path("api/notifications/", include("apps.notifications.urls")),
    path("api/dashboard/", include(dashboard_urlpatterns)),
    path("api/reports/", include(reports_urlpatterns)),
    path("api/audit-logs/", include("apps.audit_logs.urls")),
    path("api/core/", include("apps.core.urls")),
]
