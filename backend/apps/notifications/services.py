"""Service helper to dispatch role-targeted notifications into `notifications`."""
from apps.accounts.models import User
from .models import Notification


class NotificationService:
    @staticmethod
    def create_for_role_group(roles, title, message, notification_type="System Notifications", alert_id=None):
        users = User.objects.select_related("role_ref").filter(role_ref__role_name__in=roles, is_active=True)
        to_create = [
            Notification(
                user=u,
                alert_id=alert_id,
                notification_type=notification_type,
                title=title[:160],
                message=message,
            )
            for u in users
        ]
        if to_create:
            Notification.objects.bulk_create(to_create)
