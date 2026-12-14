"""Normalized User Management, RBAC (roles, permissions, role_permissions), UserSession, and OTPVerification models."""
from django.contrib.auth.models import AbstractUser
from django.db import models
from django.utils import timezone

from apps.core.models import TimeStampedModel


class Role(models.Model):
    """Normalized roles table (`roles`)."""

    ROLE_CHOICES = [
        ("Administrator", "Administrator"),
        ("Doctor", "Doctor"),
        ("Healthcare Staff", "Healthcare Staff"),
        ("Security Personnel", "Security Personnel"),
    ]

    role_name = models.CharField(max_length=50, unique=True, choices=ROLE_CHOICES, db_index=True)
    description = models.TextField(blank=True, default="")
    created_at = models.DateTimeField(auto_now_add=True, db_index=True)

    class Meta:
        db_table = "roles"
        ordering = ["id"]

    def __str__(self):
        return self.role_name


class Permission(models.Model):
    """Normalized permissions table (`permissions`)."""

    permission_name = models.CharField(max_length=100, unique=True, db_index=True)
    description = models.TextField(blank=True, default="")

    class Meta:
        db_table = "permissions"
        ordering = ["permission_name"]

    def __str__(self):
        return self.permission_name


class RolePermission(models.Model):
    """Many-to-many junction table (`role_permissions`) between roles and permissions."""

    role = models.ForeignKey(Role, on_delete=models.CASCADE, related_name="role_permissions")
    permission = models.ForeignKey(Permission, on_delete=models.CASCADE, related_name="role_permissions")

    class Meta:
        db_table = "role_permissions"
        constraints = [
            models.UniqueConstraint(fields=["role", "permission"], name="uq_role_permission"),
        ]

    def __str__(self):
        return f"{self.role.role_name} -> {self.permission.permission_name}"


class User(AbstractUser, TimeStampedModel):
    """Normalized `users` table linked to `roles` via foreign key `role_id`."""

    STATUS_CHOICES = [
        ("Pending", "Pending Verification"),
        ("Active", "Active"),
        ("Inactive", "Inactive"),
    ]

    user_code = models.CharField(max_length=24, unique=True, db_index=True)
    full_name = models.CharField(max_length=150)
    email = models.EmailField(unique=True, db_index=True)
    role_ref = models.ForeignKey(
        Role,
        on_delete=models.PROTECT,
        null=True,
        blank=True,
        db_column="role_id",
        related_name="users",
    )
    account_status = models.CharField(max_length=16, choices=STATUS_CHOICES, default="Pending", db_index=True)
    email_verified = models.BooleanField(default=False, db_index=True)
    invited_by = models.ForeignKey(
        "self",
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="invited_users",
    )
    deactivated_at = models.DateTimeField(null=True, blank=True)
    deactivated_by = models.ForeignKey(
        "self",
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="deactivated_users",
    )
    profile_picture = models.CharField(max_length=255, blank=True, default="")
    department = models.CharField(max_length=120, blank=True, default="General Hospital Operations")
    two_factor_enabled = models.BooleanField(default=True)
    notify_health_alerts = models.BooleanField(default=True)
    notify_security_alerts = models.BooleanField(default=True)
    notify_critical_banner = models.BooleanField(default=True)
    failed_login_attempts = models.PositiveIntegerField(default=0)
    locked_until = models.DateTimeField(null=True, blank=True)

    class Meta:
        db_table = "users"
        ordering = ["-created_at"]
        indexes = [
            models.Index(fields=["account_status", "is_active"]),
            models.Index(fields=["created_at"]),
        ]

    @property
    def role(self):
        """Convenience accessor returning role name string for RBAC & serializers."""
        return self.role_ref.role_name if self.role_ref else "Healthcare Staff"

    def has_rbac_permission(self, permission_name):
        if self.is_superuser or self.role == "Administrator":
            return True
        if not self.role_ref:
            return False
        return self.role_ref.role_permissions.filter(permission__permission_name=permission_name).exists()

    def save(self, *args, **kwargs):
        self.email = (self.email or "").strip().lower()
        self.is_active = self.account_status == "Active"
        super().save(*args, **kwargs)

    def __str__(self):
        return f"{self.user_code} - {self.full_name} ({self.role})"


class UserInvitation(models.Model):
    """Normalized `user_invitations` table storing hashed single-use invitation tokens."""

    STATUS_CHOICES = [
        ("Pending", "Pending"),
        ("Accepted", "Accepted"),
        ("Expired", "Expired"),
        ("Revoked", "Revoked"),
    ]

    invitation_code = models.CharField(max_length=32, unique=True, db_index=True)
    user = models.ForeignKey(User, on_delete=models.CASCADE, related_name="invitations")
    email = models.EmailField(db_index=True)
    role = models.ForeignKey(Role, on_delete=models.PROTECT, related_name="invitations")
    invited_by = models.ForeignKey(
        User,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="sent_invitations",
    )
    token_hash = models.CharField(max_length=128, unique=True, db_index=True)
    status = models.CharField(max_length=16, choices=STATUS_CHOICES, default="Pending", db_index=True)
    expires_at = models.DateTimeField(db_index=True)
    accepted_at = models.DateTimeField(null=True, blank=True)
    is_used = models.BooleanField(default=False, db_index=True)
    resend_count = models.PositiveIntegerField(default=0)
    last_sent_at = models.DateTimeField(auto_now=True)
    created_at = models.DateTimeField(auto_now_add=True, db_index=True)

    class Meta:
        db_table = "user_invitations"
        ordering = ["-created_at"]
        indexes = [
            models.Index(fields=["email", "status"]),
            models.Index(fields=["is_used", "expires_at"]),
        ]

    def __str__(self):
        return f"{self.invitation_code} -> {self.email} ({self.status})"


class OTPVerification(models.Model):
    """Normalized `otp_verifications` table storing hashed OTPs (never plaintext)."""

    PURPOSE_CHOICES = [
        ("login", "Login Verification"),
        ("invitation", "Invitation Verification"),
        ("password_reset", "Password Reset"),
    ]

    challenge_id = models.CharField(max_length=40, unique=True, db_index=True)
    user = models.ForeignKey(User, on_delete=models.CASCADE, related_name="otp_verifications")
    otp_hash = models.CharField(max_length=255)
    purpose = models.CharField(max_length=24, choices=PURPOSE_CHOICES, default="login", db_index=True)
    expires_at = models.DateTimeField(db_index=True)
    verified_at = models.DateTimeField(null=True, blank=True)
    attempts = models.PositiveIntegerField(default=0)
    max_attempts = models.PositiveIntegerField(default=3)
    is_used = models.BooleanField(default=False, db_index=True)
    last_sent_at = models.DateTimeField(auto_now_add=True)
    ip_address = models.GenericIPAddressField(null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True, db_index=True)

    class Meta:
        db_table = "otp_verifications"
        ordering = ["-created_at"]
        indexes = [
            models.Index(fields=["user", "purpose", "is_used"]),
        ]


# Backward-compatible alias
OTPChallenge = OTPVerification


class UserSession(models.Model):
    """Normalized `user_sessions` table storing hashed session identifiers (no raw JWTs)."""

    SESSION_STATUS_CHOICES = [
        ("Active", "Active"),
        ("Closed", "Closed"),
        ("Revoked", "Revoked"),
        ("Expired", "Expired"),
    ]

    user = models.ForeignKey(User, on_delete=models.CASCADE, related_name="user_sessions")
    session_identifier_hash = models.CharField(max_length=128, unique=True, db_index=True)
    ip_address = models.GenericIPAddressField(null=True, blank=True)
    user_agent = models.CharField(max_length=255, blank=True, default="")
    auth_method = models.CharField(max_length=64, default="Password + OTP")
    login_time = models.DateTimeField(default=timezone.now, db_index=True)
    last_activity = models.DateTimeField(auto_now=True)
    expires_at = models.DateTimeField(null=True, blank=True, db_index=True)
    logout_time = models.DateTimeField(null=True, blank=True)
    session_status = models.CharField(max_length=16, choices=SESSION_STATUS_CHOICES, default="Active", db_index=True)

    class Meta:
        db_table = "user_sessions"
        ordering = ["-login_time"]
        indexes = [
            models.Index(fields=["user", "session_status"]),
        ]
