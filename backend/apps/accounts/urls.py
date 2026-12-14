"""URL routing for authentication, invitations, roles, and user management."""
from django.urls import include, path
from rest_framework.routers import DefaultRouter

from .views import (
    CSRFTokenView,
    ChangePasswordView,
    ForgotPasswordView,
    InvitationAcceptView,
    InvitationSendOTPView,
    InvitationValidateView,
    LoginView,
    LogoutView,
    ProfileUpdateView,
    ProfileView,
    RefreshTokenView,
    RegisterView,
    ResendOTPView,
    ResetPasswordView,
    RoleListView,
    UserManagementViewSet,
    UserSessionsView,
    VerifyOTPView,
)

auth_urlpatterns = [
    path("csrf/", CSRFTokenView.as_view(), name="auth-csrf"),
    path("register/", RegisterView.as_view(), name="auth-register"),
    path("invitation/", InvitationValidateView.as_view(), name="auth-invitation-validate"),
    path("invitation/send-otp/", InvitationSendOTPView.as_view(), name="auth-invitation-send-otp"),
    path("invitation/accept/", InvitationAcceptView.as_view(), name="auth-invitation-accept"),
    path("login/", LoginView.as_view(), name="auth-login"),
    path("verify-otp/", VerifyOTPView.as_view(), name="auth-verify-otp"),
    path("resend-otp/", ResendOTPView.as_view(), name="auth-resend-otp"),
    path("logout/", LogoutView.as_view(), name="auth-logout"),
    path("refresh/", RefreshTokenView.as_view(), name="auth-refresh"),
    path("forgot-password/", ForgotPasswordView.as_view(), name="auth-forgot-password"),
    path("reset-password/", ResetPasswordView.as_view(), name="auth-reset-password"),
    path("change-password/", ChangePasswordView.as_view(), name="auth-change-password"),
    path("profile/", ProfileView.as_view(), name="auth-profile"),
    path("profile/update/", ProfileUpdateView.as_view(), name="auth-profile-update"),
    path("sessions/", UserSessionsView.as_view(), name="auth-sessions"),
    path("login-history/", UserSessionsView.as_view(), name="auth-login-history"),
]

router = DefaultRouter()
router.register("", UserManagementViewSet, basename="user-management")

users_urlpatterns = [
    path("roles/", RoleListView.as_view(), name="role-list"),
    path("", include(router.urls)),
]
