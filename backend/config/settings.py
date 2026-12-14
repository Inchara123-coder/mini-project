"""
Django settings for MedShield AI backend.

Project: AI-Based Model for Maintaining Good Healthcare Quality Against Cybersecurity Risks
Database: MySQL (healthcare_security_db) via environment variables.
"""

import os
from datetime import timedelta
from pathlib import Path

from dotenv import load_dotenv

BASE_DIR = Path(__file__).resolve().parent.parent
load_dotenv(BASE_DIR / ".env")

SECRET_KEY = os.environ.get(
    "DJANGO_SECRET_KEY",
    "dev-only-insecure-fallback-key-set-DJANGO_SECRET_KEY-in-env",
)

DEBUG = os.environ.get("DJANGO_DEBUG", "True").lower() in ("true", "1", "yes")

ALLOWED_HOSTS = [
    h.strip()
    for h in os.environ.get("ALLOWED_HOSTS", os.environ.get("DJANGO_ALLOWED_HOSTS", "127.0.0.1,localhost")).split(",")
    if h.strip()
]

INSTALLED_APPS = [
    "django.contrib.admin",
    "django.contrib.auth",
    "django.contrib.contenttypes",
    "django.contrib.sessions",
    "django.contrib.messages",
    "django.contrib.staticfiles",
    # Third-party
    "rest_framework",
    "rest_framework_simplejwt",
    "rest_framework_simplejwt.token_blacklist",
    "corsheaders",
    "django_filters",
    "drf_spectacular",
    # Local modular apps
    "apps.core",
    "apps.accounts",
    "apps.patients",
    "apps.health_monitoring",
    "apps.cybersecurity",
    "apps.alerts",
    "apps.notifications",
    "apps.audit_logs",
    "apps.reports",
]

MIDDLEWARE = [
    "corsheaders.middleware.CorsMiddleware",
    "django.middleware.security.SecurityMiddleware",
    "django.contrib.sessions.middleware.SessionMiddleware",
    "django.middleware.common.CommonMiddleware",
    "django.middleware.csrf.CsrfViewMiddleware",
    "django.contrib.auth.middleware.AuthenticationMiddleware",
    "django.contrib.messages.middleware.MessageMiddleware",
    "django.middleware.clickjacking.XFrameOptionsMiddleware",
]

ROOT_URLCONF = "config.urls"

TEMPLATES = [
    {
        "BACKEND": "django.template.backends.django.DjangoTemplates",
        "DIRS": [],
        "APP_DIRS": True,
        "OPTIONS": {
            "context_processors": [
                "django.template.context_processors.debug",
                "django.template.context_processors.request",
                "django.contrib.auth.context_processors.auth",
                "django.contrib.messages.context_processors.messages",
            ],
        },
    },
]

WSGI_APPLICATION = "config.wsgi.application"
ASGI_APPLICATION = "config.asgi.application"

# Database Configuration: MySQL primary (healthcare_security_db)
DB_ENGINE = os.environ.get("DB_ENGINE", "mysql").lower()
if DB_ENGINE == "sqlite":
    DATABASES = {
        "default": {
            "ENGINE": "django.db.backends.sqlite3",
            "NAME": BASE_DIR / "db.sqlite3",
        }
    }
else:
    DATABASES = {
        "default": {
            "ENGINE": "django.db.backends.mysql",
            "NAME": os.environ.get("DB_NAME", "healthcare_security_db"),
            "USER": os.environ.get("DB_USER", "root"),
            "PASSWORD": os.environ.get("DB_PASSWORD", ""),
            "HOST": os.environ.get("DB_HOST", "127.0.0.1"),
            "PORT": os.environ.get("DB_PORT", "3306"),
            "OPTIONS": {
                "charset": "utf8mb4",
                "init_command": "SET sql_mode='STRICT_TRANS_TABLES', default_storage_engine=INNODB",
            },
        }
    }

AUTH_USER_MODEL = "accounts.User"

# Secure Password Hashing (Argon2id primary, bcrypt & PBKDF2 fallbacks)
PASSWORD_HASHERS = [
    "django.contrib.auth.hashers.Argon2PasswordHasher",
    "django.contrib.auth.hashers.BCryptSHA256PasswordHasher",
    "django.contrib.auth.hashers.PBKDF2PasswordHasher",
]

AUTH_PASSWORD_VALIDATORS = [
    {"NAME": "django.contrib.auth.password_validation.UserAttributeSimilarityValidator"},
    {"NAME": "django.contrib.auth.password_validation.MinimumLengthValidator", "OPTIONS": {"min_length": 8}},
    {"NAME": "django.contrib.auth.password_validation.CommonPasswordValidator"},
    {"NAME": "django.contrib.auth.password_validation.NumericPasswordValidator"},
]

LANGUAGE_CODE = "en-us"
TIME_ZONE = "Asia/Kolkata"
USE_I18N = True
USE_TZ = True

STATIC_URL = "static/"
STATIC_ROOT = BASE_DIR / "staticfiles"
PRIVATE_UPLOAD_ROOT = BASE_DIR / "private_uploads"
DEFAULT_AUTO_FIELD = "django.db.models.BigAutoField"

# CORS Configuration — Development frontend origins only
CORS_ALLOWED_ORIGINS = [
    origin.strip()
    for origin in os.environ.get(
        "CORS_ALLOWED_ORIGINS",
        "http://localhost:4173,http://127.0.0.1:4173",
    ).split(",")
    if origin.strip()
]
CORS_ALLOW_CREDENTIALS = True
CSRF_TRUSTED_ORIGINS = CORS_ALLOWED_ORIGINS

# Email Backend (SMTP for real email OTP delivery; console only if explicitly configured)
EMAIL_BACKEND = os.environ.get("EMAIL_BACKEND", "django.core.mail.backends.smtp.EmailBackend")
EMAIL_HOST = os.environ.get("EMAIL_HOST", "smtp.gmail.com")
EMAIL_PORT = int(os.environ.get("EMAIL_PORT", 587))
EMAIL_USE_TLS = os.environ.get("EMAIL_USE_TLS", "True").lower() in ("true", "1", "yes")
EMAIL_HOST_USER = os.environ.get("EMAIL_HOST_USER", "")
EMAIL_HOST_PASSWORD = os.environ.get("EMAIL_HOST_PASSWORD", "")
DEFAULT_FROM_EMAIL = os.environ.get("DEFAULT_FROM_EMAIL", EMAIL_HOST_USER or "noreply@medshield.local")

# Django REST Framework
REST_FRAMEWORK = {
    "DEFAULT_AUTHENTICATION_CLASSES": (
        "apps.accounts.authentication.CookieAndSessionJWTAuthentication",
    ),
    "DEFAULT_PERMISSION_CLASSES": (
        "rest_framework.permissions.IsAuthenticated",
    ),
    "DEFAULT_PAGINATION_CLASS": "apps.core.pagination.StandardResultsPagination",
    "PAGE_SIZE": 20,
    "DEFAULT_FILTER_BACKENDS": (
        "django_filters.rest_framework.DjangoFilterBackend",
        "rest_framework.filters.SearchFilter",
        "rest_framework.filters.OrderingFilter",
    ),
    "DEFAULT_THROTTLE_CLASSES": (
        "rest_framework.throttling.AnonRateThrottle",
        "rest_framework.throttling.UserRateThrottle",
    ),
    "DEFAULT_THROTTLE_RATES": {
        "anon": "60/min",
        "user": "240/min",
        "login": "15/min",
        "otp": "10/min",
    },
    "EXCEPTION_HANDLER": "apps.core.exceptions.custom_exception_handler",
    "DEFAULT_SCHEMA_CLASS": "drf_spectacular.openapi.AutoSchema",
}

SIMPLE_JWT = {
    "ACCESS_TOKEN_LIFETIME": timedelta(minutes=int(os.environ.get("JWT_ACCESS_MINUTES", 30))),
    "REFRESH_TOKEN_LIFETIME": timedelta(days=int(os.environ.get("JWT_REFRESH_DAYS", 1))),
    "ROTATE_REFRESH_TOKENS": True,
    "BLACKLIST_AFTER_ROTATION": True,
    "UPDATE_LAST_LOGIN": True,
    "AUTH_HEADER_TYPES": ("Bearer",),
}

# HTTP-Only Auth Cookie & CSRF Settings
AUTH_COOKIE_NAME = os.environ.get("AUTH_COOKIE_NAME", "medshield_access")
REFRESH_COOKIE_NAME = os.environ.get("REFRESH_COOKIE_NAME", "medshield_refresh")
AUTH_COOKIE_SAMESITE = "Lax"
CSRF_COOKIE_HTTPONLY = False
CSRF_COOKIE_SAMESITE = "Lax"
CSRF_HEADER_NAME = "HTTP_X_CSRFTOKEN"

SPECTACULAR_SETTINGS = {
    "TITLE": "MedShield AI — Healthcare Quality & Cybersecurity API",
    "DESCRIPTION": "REST API for AI-Based Model for Maintaining Good Healthcare Quality Against Cybersecurity Risks.",
    "VERSION": "1.0.0",
    "SERVE_INCLUDE_SCHEMA": False,
}

# Security & Application Constants
FRONTEND_BASE_URL = os.environ.get("FRONTEND_BASE_URL", "http://localhost:4173").rstrip("/")
INVITATION_EXPIRY_HOURS = int(os.environ.get("INVITATION_EXPIRY_HOURS", 48))
OTP_EXPIRY_MINUTES = int(os.environ.get("OTP_EXPIRY_MINUTES", 5))
OTP_RESEND_COOLDOWN_SECONDS = 30
MAX_FAILED_LOGIN_ATTEMPTS = int(os.environ.get("MAX_FAILED_LOGIN_ATTEMPTS", 5))
LOGIN_LOCKOUT_MINUTES = int(os.environ.get("LOGIN_LOCKOUT_MINUTES", 15))
ENABLE_DEMO_RESET_ENDPOINT = os.environ.get("ENABLE_DEMO_RESET_ENDPOINT", "True").lower() in ("true", "1")
MAX_CSV_UPLOAD_BYTES = 5 * 1024 * 1024  # 5 MB

# Four Configurable Initial Authorized Administrator Emails
INITIAL_ADMIN_ACCOUNTS = [
    {
        "email": os.environ.get("INITIAL_ADMIN_1_EMAIL", "admin1@medshield.local").strip().lower(),
        "full_name": os.environ.get("INITIAL_ADMIN_1_NAME", "Dr. Kavya Menon").strip(),
        "username": "admin1",
        "department": "IT & Clinical Governance",
        "env_password_key": "INITIAL_ADMIN_1_PASSWORD",
    },
    {
        "email": os.environ.get("INITIAL_ADMIN_2_EMAIL", "admin2@medshield.local").strip().lower(),
        "full_name": os.environ.get("INITIAL_ADMIN_2_NAME", "Rajeshwari Rao").strip(),
        "username": "admin2",
        "department": "Hospital Administration",
        "env_password_key": "INITIAL_ADMIN_2_PASSWORD",
    },
    {
        "email": os.environ.get("INITIAL_ADMIN_3_EMAIL", "admin3@medshield.local").strip().lower(),
        "full_name": os.environ.get("INITIAL_ADMIN_3_NAME", "Suresh Kulkarni").strip(),
        "username": "admin3",
        "department": "Chief Information Security",
        "env_password_key": "INITIAL_ADMIN_3_PASSWORD",
    },
    {
        "email": os.environ.get("INITIAL_ADMIN_4_EMAIL", "admin4@medshield.local").strip().lower(),
        "full_name": os.environ.get("INITIAL_ADMIN_4_NAME", "Nandini Sharma").strip(),
        "username": "admin4",
        "department": "Clinical Compliance",
        "env_password_key": "INITIAL_ADMIN_4_PASSWORD",
    },
]

# HTTPS-ready hardening in production
if not DEBUG:
    SECURE_SSL_REDIRECT = True
    SESSION_COOKIE_SECURE = True
    CSRF_COOKIE_SECURE = True
    SECURE_BROWSER_XSS_FILTER = True
    SECURE_CONTENT_TYPE_NOSNIFF = True
    X_FRAME_OPTIONS = "DENY"
    SECURE_HSTS_SECONDS = 31536000
    SECURE_HSTS_INCLUDE_SUBDOMAINS = True
