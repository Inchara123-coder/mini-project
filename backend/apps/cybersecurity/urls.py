"""URL routing for cybersecurity & security logs."""
from django.urls import include, path
from rest_framework.routers import DefaultRouter

from .views import (
    SampleSecurityDatasetView,
    SecurityAnalyseCSVView,
    SecurityAnalyseSingleView,
    SecurityEventViewSet,
    SecurityLogDetailView,
    SecurityLogsExportCSVView,
    SecurityLogsListView,
    SecurityRiskDistributionView,
    SecurityStatisticsView,
    SecurityTrendsView,
    SecurityUploadCSVView,
)

router = DefaultRouter()
router.register("events", SecurityEventViewSet, basename="security-events")

urlpatterns = [
    path("analyse/", SecurityAnalyseSingleView.as_view(), name="security-analyse"),
    path("upload-csv/", SecurityUploadCSVView.as_view(), name="security-upload-csv"),
    path("analyse-csv/", SecurityAnalyseCSVView.as_view(), name="security-analyse-csv"),
    path("sample-dataset/", SampleSecurityDatasetView.as_view(), name="security-sample-dataset"),
    path("statistics/", SecurityStatisticsView.as_view(), name="security-statistics"),
    path("trends/", SecurityTrendsView.as_view(), name="security-trends"),
    path("risk-distribution/", SecurityRiskDistributionView.as_view(), name="security-risk-distribution"),
    path("logs/", SecurityLogsListView.as_view(), name="security-logs"),
    path("logs/export/", SecurityLogsExportCSVView.as_view(), name="security-logs-export"),
    path("logs/<str:pk>/", SecurityLogDetailView.as_view(), name="security-log-detail"),
    path("", include(router.urls)),
]
