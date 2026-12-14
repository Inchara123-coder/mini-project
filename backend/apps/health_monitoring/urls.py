"""URL routing for health_monitoring."""
from django.urls import include, path
from rest_framework.routers import DefaultRouter

from .views import (
    HealthReadingViewSet,
    HealthStatisticsView,
    HealthTrendsView,
    PatientHealthReadingsView,
)

router = DefaultRouter()
router.register("readings", HealthReadingViewSet, basename="health-readings")

urlpatterns = [
    path("patient/<str:patient_id>/", PatientHealthReadingsView.as_view(), name="health-patient-readings"),
    path("trends/", HealthTrendsView.as_view(), name="health-trends"),
    path("statistics/", HealthStatisticsView.as_view(), name="health-statistics"),
    path("", include(router.urls)),
]
