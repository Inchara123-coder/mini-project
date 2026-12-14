"""URL routing for alerts."""
from django.urls import path
from .views import (
    AlertAcknowledgeView,
    AlertDetailView,
    AlertListView,
    AlertReadView,
    AlertResolveView,
)

urlpatterns = [
    path("", AlertListView.as_view(), name="alert-list"),
    path("<str:alert_id>/", AlertDetailView.as_view(), name="alert-detail"),
    path("<str:alert_id>/acknowledge/", AlertAcknowledgeView.as_view(), name="alert-acknowledge"),
    path("<str:alert_id>/resolve/", AlertResolveView.as_view(), name="alert-resolve"),
    path("<str:alert_id>/read/", AlertReadView.as_view(), name="alert-read"),
]
