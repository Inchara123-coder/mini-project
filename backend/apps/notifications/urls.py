"""URL routing for notifications."""
from django.urls import path
from .views import NotificationCountView, NotificationListView, NotificationMarkAllReadView

urlpatterns = [
    path("", NotificationListView.as_view(), name="notification-list"),
    path("count/", NotificationCountView.as_view(), name="notification-count"),
    path("mark-all-read/", NotificationMarkAllReadView.as_view(), name="notification-mark-all-read"),
]
