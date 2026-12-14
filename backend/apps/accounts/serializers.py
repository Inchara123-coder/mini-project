"""Authentication, Role/Permission, Invitation, Session, and User Management serializers."""
from django.contrib.auth import password_validation
from rest_framework import serializers

from .models import Role, User, UserInvitation, UserSession


class RoleSerializer(serializers.ModelSerializer):
    permissions = serializers.SerializerMethodField()

    class Meta:
        model = Role
        fields = ["id", "role_name", "description", "permissions", "created_at"]

    def get_permissions(self, obj):
        return list(obj.role_permissions.select_related("permission").values_list("permission__permission_name", flat=True))


class UserSerializer(serializers.ModelSerializer):
    role = serializers.CharField(read_only=True)
    role_id = serializers.IntegerField(source="role_ref_id", read_only=True)
    status = serializers.CharField(source="account_status", read_only=True)
    invitation_status = serializers.SerializerMethodField()
    invitation_expires_at = serializers.SerializerMethodField()

    class Meta:
        model = User
        fields = [
            "id",
            "user_code",
            "username",
            "email",
            "full_name",
            "role",
            "role_id",
            "department",
            "account_status",
            "status",
            "is_active",
            "email_verified",
            "invitation_status",
            "invitation_expires_at",
            "profile_picture",
            "two_factor_enabled",
            "notify_health_alerts",
            "notify_security_alerts",
            "notify_critical_banner",
            "last_login",
            "deactivated_at",
            "created_at",
            "updated_at",
        ]
        read_only_fields = ["id", "user_code", "email_verified", "last_login", "deactivated_at", "created_at", "updated_at"]

    def get_invitation_status(self, obj):
        inv = obj.invitations.first()
        if inv:
            return inv.status
        return "Provisioned" if obj.email_verified else "None"

    def get_invitation_expires_at(self, obj):
        inv = obj.invitations.first()
        return inv.expires_at if inv else None


class InviteUserSerializer(serializers.Serializer):
    INVITABLE_ROLES = ["Doctor", "Healthcare Staff", "Security Personnel"]

    full_name = serializers.CharField(min_length=2, max_length=150)
    email = serializers.EmailField()
    role = serializers.ChoiceField(choices=INVITABLE_ROLES)
    department = serializers.CharField(max_length=120, required=False, default="General Hospital Operations")

    def validate_email(self, value):
        cleaned = value.strip().lower()
        if User.objects.filter(email__iexact=cleaned).exists():
            raise serializers.ValidationError("A user account with this email address already exists.")
        return cleaned


class UserUpdateSerializer(serializers.ModelSerializer):
    role = serializers.ChoiceField(choices=[r[0] for r in Role.ROLE_CHOICES], required=False, write_only=True)

    class Meta:
        model = User
        fields = ["full_name", "role", "department", "profile_picture", "two_factor_enabled"]

    def update(self, instance, validated_data):
        role_name = validated_data.pop("role", None)
        if role_name:
            role_obj, _ = Role.objects.get_or_create(role_name=role_name)
            instance.role_ref = role_obj
        for attr, val in validated_data.items():
            setattr(instance, attr, val)
        instance.save()
        return instance


class ProfileUpdateSerializer(serializers.ModelSerializer):
    class Meta:
        model = User
        fields = [
            "full_name",
            "department",
            "profile_picture",
            "notify_health_alerts",
            "notify_security_alerts",
            "notify_critical_banner",
        ]


class InvitationSendOTPSerializer(serializers.Serializer):
    token = serializers.CharField()


class AcceptInvitationSerializer(serializers.Serializer):
    token = serializers.CharField()
    challenge_id = serializers.CharField()
    otp = serializers.RegexField(regex=r"^\d{6}$", error_messages={"invalid": "OTP must be exactly 6 digits."})
    password = serializers.CharField(write_only=True, min_length=8)
    confirm_password = serializers.CharField(write_only=True, min_length=8)

    def validate(self, attrs):
        if attrs["password"] != attrs["confirm_password"]:
            raise serializers.ValidationError({"confirm_password": "Password confirmation does not match."})
        password_validation.validate_password(attrs["password"])
        return attrs


class LoginSerializer(serializers.Serializer):
    identifier = serializers.CharField(required=False, allow_blank=True)
    username = serializers.CharField(required=False, allow_blank=True)
    email = serializers.CharField(required=False, allow_blank=True)
    password = serializers.CharField(write_only=True)

    def validate(self, attrs):
        ident = (attrs.get("identifier") or attrs.get("email") or attrs.get("username") or "").strip()
        if not ident:
            raise serializers.ValidationError({"email": "Registered email address is required."})
        attrs["identifier"] = ident
        return attrs


class VerifyOTPSerializer(serializers.Serializer):
    challenge_id = serializers.CharField()
    otp = serializers.RegexField(regex=r"^\d{6}$", error_messages={"invalid": "OTP must be exactly 6 digits."})


class ResendOTPSerializer(serializers.Serializer):
    challenge_id = serializers.CharField()


class ForgotPasswordSerializer(serializers.Serializer):
    email = serializers.EmailField()


class ResetPasswordSerializer(serializers.Serializer):
    challenge_id = serializers.CharField()
    otp = serializers.RegexField(regex=r"^\d{6}$")
    new_password = serializers.CharField(write_only=True, min_length=8)
    confirm_password = serializers.CharField(write_only=True, min_length=8)

    def validate(self, attrs):
        if attrs["new_password"] != attrs["confirm_password"]:
            raise serializers.ValidationError({"confirm_password": "Password confirmation does not match."})
        password_validation.validate_password(attrs["new_password"])
        return attrs


class ChangePasswordSerializer(serializers.Serializer):
    current_password = serializers.CharField(write_only=True)
    new_password = serializers.CharField(write_only=True, min_length=8)
    confirm_password = serializers.CharField(write_only=True, min_length=8)

    def validate(self, attrs):
        if attrs["new_password"] != attrs["confirm_password"]:
            raise serializers.ValidationError({"confirm_password": "Password confirmation does not match."})
        password_validation.validate_password(attrs["new_password"])
        return attrs


class UserSessionSerializer(serializers.ModelSerializer):
    class Meta:
        model = UserSession
        fields = [
            "id",
            "session_identifier_hash",
            "ip_address",
            "user_agent",
            "auth_method",
            "session_status",
            "login_time",
            "last_activity",
            "expires_at",
            "logout_time",
        ]


class UserInvitationSerializer(serializers.ModelSerializer):
    role_name = serializers.CharField(source="role.role_name", read_only=True)
    invited_by_email = serializers.CharField(source="invited_by.email", read_only=True, default=None)

    class Meta:
        model = UserInvitation
        fields = [
            "id",
            "invitation_code",
            "email",
            "role_name",
            "invited_by_email",
            "status",
            "expires_at",
            "accepted_at",
            "resend_count",
            "last_sent_at",
            "created_at",
        ]
