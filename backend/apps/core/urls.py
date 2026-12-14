"""Core URL routing."""
from django.urls import path
from .views import ResetDemoDataView, SystemSettingView

urlpatterns = [
    path("settings/", SystemSettingView.as_view(), name="system-settings"),
    path("reset-demo-data/", ResetDemoDataView.as_view(), name="reset-demo-data"),
]
