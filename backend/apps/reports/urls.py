"""URL routing for dashboard and reports."""
from django.urls import path
from .views import (
    DashboardAlertDistributionView,
    DashboardHealthTrendsView,
    DashboardOverviewView,
    DashboardRecentActivitiesView,
    DashboardRecentAlertsView,
    DashboardSecurityTrendsView,
    HealthReportView,
    MLEvaluationReportView,
    ReportDetailView,
    ReportExportCSVView,
    ReportGenerateView,
    ReportListView,
    SecurityReportView,
)

dashboard_urlpatterns = [
    path("overview/", DashboardOverviewView.as_view(), name="dashboard-overview"),
    path("health-trends/", DashboardHealthTrendsView.as_view(), name="dashboard-health-trends"),
    path("security-trends/", DashboardSecurityTrendsView.as_view(), name="dashboard-security-trends"),
    path("recent-activities/", DashboardRecentActivitiesView.as_view(), name="dashboard-recent-activities"),
    path("recent-alerts/", DashboardRecentAlertsView.as_view(), name="dashboard-recent-alerts"),
    path("alert-distribution/", DashboardAlertDistributionView.as_view(), name="dashboard-alert-distribution"),
]

reports_urlpatterns = [
    path("", ReportListView.as_view(), name="report-list"),
    path("generate/", ReportGenerateView.as_view(), name="report-generate"),
    path("export-csv/", ReportExportCSVView.as_view(), name="report-export-csv"),
    path("health/", HealthReportView.as_view(), name="report-health"),
    path("security/", SecurityReportView.as_view(), name="report-security"),
    path("ml-evaluation/", MLEvaluationReportView.as_view(), name="report-ml-evaluation"),
    path("<str:report_id>/", ReportDetailView.as_view(), name="report-detail"),
]
