"""Role-Based Access Control (RBAC) permission classes enforced via Role & RolePermission tables."""
from rest_framework.permissions import BasePermission, SAFE_METHODS

ROLE_ADMIN = "Administrator"
ROLE_DOCTOR = "Doctor"
ROLE_STAFF = "Healthcare Staff"
ROLE_SECURITY = "Security Personnel"


class HasAllowedRole(BasePermission):
    allowed_roles = ()
    required_permission = None

    def has_permission(self, request, view):
        user = request.user
        if not user or not user.is_authenticated or not user.is_active:
            return False
        if user.is_superuser or user.role == ROLE_ADMIN:
            return True
        if self.required_permission and user.has_rbac_permission(self.required_permission):
            return True
        return user.role in self.allowed_roles


class IsAdministrator(HasAllowedRole):
    allowed_roles = (ROLE_ADMIN,)


class IsClinicalStaff(HasAllowedRole):
    allowed_roles = (ROLE_ADMIN, ROLE_DOCTOR, ROLE_STAFF)


class IsDoctorOrAdmin(HasAllowedRole):
    allowed_roles = (ROLE_ADMIN, ROLE_DOCTOR)


class IsSecurityOrAdmin(HasAllowedRole):
    allowed_roles = (ROLE_ADMIN, ROLE_SECURITY)


class PatientAccessPermission(BasePermission):
    def has_permission(self, request, view):
        user = request.user
        if not user or not user.is_authenticated or not user.is_active or getattr(user, "account_status", "") != "Active":
            return False
        if user.is_superuser or user.role == ROLE_ADMIN:
            return True
        if user.role == ROLE_DOCTOR:
            return request.method in SAFE_METHODS or request.method in ("PUT", "PATCH")
        if user.role == ROLE_STAFF:
            return request.method in SAFE_METHODS or request.method in ("POST", "PUT", "PATCH")
        return False


class HealthMonitoringPermission(BasePermission):
    def has_permission(self, request, view):
        user = request.user
        if not user or not user.is_authenticated or not user.is_active:
            return False
        if user.is_superuser or user.role == ROLE_ADMIN or user.role == ROLE_DOCTOR:
            return True
        if user.role == ROLE_STAFF:
            return request.method in SAFE_METHODS or request.method == "POST"
        return False


class AlertAccessPermission(BasePermission):
    def has_permission(self, request, view):
        user = request.user
        return bool(user and user.is_authenticated and user.is_active)

    def has_object_permission(self, request, view, obj):
        user = request.user
        if user.is_superuser or user.role == ROLE_ADMIN:
            return True
        alert_type = getattr(obj, "alert_type", "")
        if alert_type == "Health Alert":
            if user.role == ROLE_DOCTOR:
                return True
            if user.role == ROLE_STAFF and (request.method in SAFE_METHODS or getattr(view, "action_name", "") == "read"):
                return True
            return False
        if alert_type == "Security Alert":
            return user.role == ROLE_SECURITY
        return False
