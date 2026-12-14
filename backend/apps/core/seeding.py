"""
Normalized Database Provisioning & Seeding Engine.
Provisions RBAC roles/permissions and the EXACT 4 configured initial Administrator accounts.
"""
import os
import secrets
from datetime import timedelta

from django.conf import settings
from django.db import transaction
from django.utils import timezone

from apps.accounts.models import OTPVerification, Permission, Role, RolePermission, User, UserInvitation, UserSession
from apps.alerts.models import HealthAlert, SecurityAlert
from apps.audit_logs.models import AuditLog
from apps.core.models import SystemSetting
from apps.cybersecurity.models import DatasetUpload, SecurityAnalysis, SecurityEvent
from apps.cybersecurity.services import SecurityDetectionService
from apps.health_monitoring.models import HealthAnalysis, HealthReading
from apps.health_monitoring.services import HealthAnalysisService
from apps.notifications.models import Notification
from apps.patients.models import Patient
from apps.reports.models import MLModelRegistry, Report


def ensure_roles_and_permissions():
    """Ensure the 4 RBAC roles, permissions, and mappings exist."""
    roles_spec = {
        "Administrator": "Full administrative access across clinical, security, and user governance.",
        "Doctor": "Access authorized patient records, review readings, health alerts, and health reports.",
        "Healthcare Staff": "Register patients, submit vital-sign readings, and view permitted patient data.",
        "Security Personnel": "Monitor security events, analyze CSV logs, manage security alerts and reports.",
    }
    roles = {}
    for name, desc in roles_spec.items():
        role_obj, _ = Role.objects.get_or_create(role_name=name, defaults={"description": desc})
        roles[name] = role_obj

    perm_names = [
        "manage_users",
        "invite_users",
        "view_patients",
        "edit_patients",
        "submit_health_readings",
        "view_health_alerts",
        "resolve_health_alerts",
        "view_security_events",
        "analyse_security_events",
        "resolve_security_alerts",
        "view_reports",
        "view_audit_logs",
        "manage_system_settings",
    ]
    perms = {}
    for p in perm_names:
        perm_obj, _ = Permission.objects.get_or_create(permission_name=p, defaults={"description": f"Allows {p.replace('_', ' ')}"})
        perms[p] = perm_obj

    role_perm_map = {
        "Administrator": perm_names,
        "Doctor": ["view_patients", "edit_patients", "submit_health_readings", "view_health_alerts", "resolve_health_alerts", "view_reports"],
        "Healthcare Staff": ["view_patients", "edit_patients", "submit_health_readings", "view_health_alerts"],
        "Security Personnel": ["view_security_events", "analyse_security_events", "resolve_security_alerts", "view_reports", "view_audit_logs"],
    }
    for r_name, p_list in role_perm_map.items():
        for p_name in p_list:
            RolePermission.objects.get_or_create(role=roles[r_name], permission=perms[p_name])
    return roles


@transaction.atomic
def ensure_initial_administrators(reset_passwords=False, override_passwords=None):
    """Create/sync the exact four configured initial Administrator accounts."""
    roles = ensure_roles_and_permissions()
    admin_role = roles["Administrator"]
    configs = list(getattr(settings, "INITIAL_ADMIN_ACCOUNTS", []))[:4]
    if len(configs) != 4:
        raise ValueError("Exactly 4 initial administrator configurations are required.")

    created_admins = []
    generated_passwords = {}

    for idx, cfg in enumerate(configs, start=1):
        code = f"USR-{idx:03d}"
        email = cfg["email"].strip().lower()
        user = User.objects.filter(email__iexact=email).first() or User.objects.filter(user_code=code).first()
        env_pw = (override_passwords or {}).get(email) or os.environ.get(cfg.get("env_password_key", ""), "").strip()
        if not env_pw:
            env_pw = f"Adm!{secrets.token_urlsafe(10)}#9"
            generated_passwords[email] = env_pw

        if not user:
            user = User(
                user_code=code,
                username=cfg["username"],
                email=email,
                full_name=cfg["full_name"],
                role_ref=admin_role,
                account_status="Active",
                email_verified=True,
                department=cfg["department"],
                two_factor_enabled=True,
                is_staff=True,
                is_superuser=True,
            )
            user.set_password(env_pw)
            user.save()
        elif reset_passwords:
            user.email = email
            user.full_name = cfg["full_name"]
            user.role_ref = admin_role
            user.account_status = "Active"
            user.email_verified = True
            user.is_staff = True
            user.is_superuser = True
            user.set_password(env_pw)
            user.save()

        created_admins.append(user)

    return {
        "admins": [u.email for u in created_admins],
        "admin_objects": created_admins,
        "generated_passwords": generated_passwords,
    }


@transaction.atomic
def reset_and_seed_demo_data(admin_passwords=None):
    """Clears and repopulates tables with ONLY the 4 initial administrators + baseline telemetry."""
    Notification.objects.all().delete()
    HealthAlert.objects.all().delete()
    SecurityAlert.objects.all().delete()
    HealthAnalysis.objects.all().delete()
    HealthReading.objects.all().delete()
    SecurityAnalysis.objects.all().delete()
    SecurityEvent.objects.all().delete()
    DatasetUpload.objects.all().delete()
    Patient.objects.all().delete()
    Report.objects.all().delete()
    MLModelRegistry.objects.all().delete()
    SystemSetting.objects.all().delete()
    AuditLog.objects.all().delete(allow_system_purge=True)
    OTPVerification.objects.all().delete()
    UserInvitation.objects.all().delete()
    UserSession.objects.all().delete()
    User.objects.all().delete()
    RolePermission.objects.all().delete()
    Permission.objects.all().delete()
    Role.objects.all().delete()

    # 1. Roles, Permissions & Exact 4 Initial Administrators ONLY
    prov = ensure_initial_administrators(reset_passwords=True, override_passwords=admin_passwords)
    primary_admin = prov["admin_objects"][0]
    created_users = {u.user_code: u for u in prov["admin_objects"]}

    # 3. System Settings
    settings_seed = [
        ("clinical_thresholds", {"spo2_critical_low": 90, "hr_normal_min": 60, "hr_normal_max": 100}, "Health Thresholds", "Adult resting clinical screening boundaries"),
        ("security_thresholds", {"max_failed_attempts": 5, "freq_critical": 100, "off_hours": [0, 4]}, "Security Policy", "SOC anomaly detection limits"),
        ("otp_policy", {"expiry_minutes": 5, "max_attempts": 3, "resend_cooldown_seconds": 30}, "Security Policy", "Two-factor OTP rules"),
        ("retention_policy", {"otp_retention_days": 7, "audit_retention_days": 365}, "Retention", "Data retention and archival lifecycle"),
        ("ml_inference_mode", {"use_trained_artifacts_when_available": True}, "ML Configuration", "Controls ML predictor integration"),
    ]
    for key, val, cat, desc in settings_seed:
        SystemSetting.objects.create(setting_key=key, setting_value=val, category=cat, description=desc, updated_by=created_users["USR-001"])

    now = timezone.now()

    # 4. 10 Fictional Patients
    patients_seed = [
        ("PAT-1001", "Aarav Sharma (Sample)", 58, "Male", "Cardiac ICU - Bed 04", "Dr. Rohan Kulkarni"),
        ("PAT-1002", "Priya Nair (Sample)", 42, "Female", "General Ward B - Bed 11", "Dr. Rohan Kulkarni"),
        ("PAT-1003", "Vikram Patel (Sample)", 67, "Male", "Pulmonary Unit - Bed 02", "Dr. Ananya Rao"),
        ("PAT-1004", "Sneha Iyer (Sample)", 34, "Female", "Telemetry Ward - Bed 08", "Dr. Kavya Menon"),
        ("PAT-1005", "Rajesh Verma (Sample)", 71, "Male", "Cardiac ICU - Bed 01", "Dr. Rohan Kulkarni"),
        ("PAT-1006", "Anjali Deshpande (Sample)", 49, "Female", "Observation Unit - Bed 06", "Dr. Ananya Rao"),
        ("PAT-1007", "Karthik Reddy (Sample)", 29, "Male", "General Ward A - Bed 03", "Dr. Kavya Menon"),
        ("PAT-1008", "Neha Joshi (Sample)", 53, "Female", "Telemetry Ward - Bed 12", "Dr. Rohan Kulkarni"),
        ("PAT-1009", "Siddharth Gupta (Sample)", 62, "Male", "Post-Op Recovery - Bed 05", "Dr. Ananya Rao"),
        ("PAT-1010", "Divya Krishnan (Sample)", 46, "Female", "General Ward B - Bed 09", "Dr. Kavya Menon"),
    ]
    patients = {}
    for idx, (pid, name, age, gender, ward, doc) in enumerate(patients_seed):
        patients[pid] = Patient.objects.create(
            patient_code=pid,
            patient_name=name,
            age=age,
            gender=gender,
            contact_number=f"+91-98000-41{idx:02d}",
            email=f"sample.{pid.lower()}@hospital.local",
            address=f"Ward Block {ward}",
            ward=ward,
            attending_physician=doc,
            created_by=primary_admin,
        )

    # 5. 20 Health Readings + 20 Health Analysis + 10 Health Alerts
    readings_seed = [
        ("PAT-1001", 134, 38.6, 88, 164, 98, 26),
        ("PAT-1002", 76, 36.7, 98, 118, 76, 16),
        ("PAT-1003", 104, 37.9, 92, 138, 86, 22),
        ("PAT-1004", 72, 36.6, 99, 112, 72, 15),
        ("PAT-1005", 44, 35.8, 89, 84, 54, 25),
        ("PAT-1006", 98, 38.2, 95, 142, 88, 21),
        ("PAT-1007", 68, 36.5, 99, 116, 74, 14),
        ("PAT-1008", 108, 37.3, 94, 146, 91, 20),
        ("PAT-1009", 80, 36.8, 97, 124, 78, 17),
        ("PAT-1010", 74, 36.9, 98, 120, 76, 16),
        ("PAT-1001", 114, 37.8, 91, 152, 92, 23),
        ("PAT-1002", 78, 36.8, 98, 120, 78, 16),
        ("PAT-1003", 96, 37.6, 93, 134, 84, 21),
        ("PAT-1005", 54, 36.2, 92, 96, 62, 20),
        ("PAT-1006", 88, 39.3, 94, 136, 85, 22),
        ("PAT-1004", 70, 36.5, 99, 114, 70, 15),
        ("PAT-1008", 102, 37.2, 95, 144, 90, 19),
        ("PAT-1007", 71, 36.6, 98, 118, 75, 15),
        ("PAT-1009", 82, 36.7, 96, 126, 80, 18),
        ("PAT-1010", 75, 36.8, 98, 122, 77, 16),
    ]
    for idx, (pid, hr, temp, spo2, sys_bp, dia_bp, resp) in enumerate(readings_seed):
        HealthAnalysisService.process_and_persist_reading(
            patient=patients[pid],
            reading_data={
                "heart_rate": hr,
                "body_temperature": temp,
                "spo2_level": spo2,
                "systolic_bp": sys_bp,
                "diastolic_bp": dia_bp,
                "respiratory_rate": resp,
            },
            recorded_by=primary_admin,
            recorded_at=now - timedelta(hours=idx * 2),
        )

    # 6. 20 Security Events + 20 Security Analysis + 10 Security Alerts
    sec_seed = [
        ("SEC-3001", "USR-004", "10.24.11.30", 0, "SOC Console", 13, 10),
        ("SEC-3002", "USR-003", "10.24.20.41", 0, "Ward Tablet", 8, 11),
        ("SEC-3003", "USR-001", "10.24.10.5", 0, "Web Portal", 16, 9),
        ("SEC-3004", "USR-008", "192.168.15.63", 0, "Patient Records API", 112, 11),
        ("SEC-3005", "USR-007", "10.24.19.12", 0, "Web Portal", 14, 16),
        ("SEC-3006", "USR-006", "10.24.16.55", 0, "EHR Portal", 22, 2),
        ("SEC-3007", "USR-003", "10.24.14.22", 0, "Ward Tablet", 10, 14),
        ("SEC-3008", "USR-009", "91.214.124.77", 11, "SSH / API Gateway", 66, 18),
        ("SEC-3009", "USR-005", "185.220.101.45", 4, "Admin Console", 35, 3),
        ("SEC-3010", "USR-002", "10.24.12.18", 0, "Web Portal", 11, 21),
        ("SEC-3011", "USR-010", "192.168.22.104", 2, "User Role Config", 27, 16),
        ("SEC-3012", "USR-004", "10.24.11.30", 0, "SOC Console", 19, 17),
        ("SEC-3013", "USR-008", "45.141.84.19", 3, "Web Portal", 18, 17),
        ("SEC-3014", "USR-001", "10.24.10.5", 0, "Web Portal", 15, 18),
        ("SEC-3015", "USR-007", "103.84.19.120", 1, "VPN Gateway", 24, 3),
        ("SEC-3016", "USR-003", "10.24.14.22", 0, "Ward Tablet", 9, 19),
        ("SEC-3017", "USR-006", "192.168.18.77", 0, "Telemetry API", 145, 19),
        ("SEC-3018", "USR-005", "172.16.40.91", 8, "Admin Console", 31, 20),
        ("SEC-3019", "USR-002", "10.24.12.18", 0, "Web Portal", 12, 20),
        ("SEC-3020", "USR-009", "185.220.101.44", 6, "Patient EHR Export API", 84, 21),
    ]
    for idx, (ev_code, uid, ip, fails, access, freq, hour) in enumerate(sec_seed):
        ts = (now - timedelta(hours=idx)).replace(hour=hour, minute=15)
        user_fk = created_users.get(uid)
        ev, sec_analysis, _ = SecurityDetectionService.persist_analyzed_event(
            {
                "event_code": ev_code,
                "user_id": uid,
                "ip_address": ip,
                "login_timestamp": ts,
                "failed_attempts": fails,
                "access_type": access,
                "request_frequency": freq,
            },
            user_obj=user_fk,
        )
        if ev.activity_status == "Suspicious":
            alert_code = f"ALT-S{200 + idx}"
            SecurityAlert.objects.create(
                alert_code=alert_code,
                event=ev,
                user=ev.user,
                ip_address=ev.ip_address,
                alert_type=ev.event_type,
                severity=sec_analysis.risk_level,
                description=sec_analysis.detected_behaviour,
                recommended_action=sec_analysis.recommended_action,
                alert_status="New",
            )
            Notification.objects.create(
                user=created_users["USR-004"],
                alert_id=alert_code,
                notification_type="Critical Events" if sec_analysis.risk_level == "Critical" else "Security Alerts",
                title=f"{sec_analysis.risk_level} Security Alert ({ev.user_identifier})",
                message=sec_analysis.detected_behaviour,
            )

    # 7. 10 Audit Log Activity Records
    sample_activities = [
        ("Patient Registered", "Patient Management", "PAT-1001", created_users["USR-001"]),
        ("Health Reading Submitted", "Health Monitoring", "PAT-1001", created_users["USR-002"]),
        ("Health Reading Submitted", "Health Monitoring", "PAT-1005", created_users["USR-002"]),
        ("Security Event Analyzed", "Cybersecurity Analysis", "SEC-3020", created_users["USR-003"]),
        ("Security Alert Generated", "Security Alerts", "ALT-S219", created_users["USR-003"]),
        ("Health Alert Reviewed", "Health Alerts", "PAT-1003", created_users["USR-002"]),
        ("User Logged In", "Authentication", "USR-004", created_users["USR-004"]),
        ("System Setting Configured", "System Settings", "clinical_thresholds", created_users["USR-001"]),
        ("Report Baseline Created", "Reports", "RPT-HEALTH-01", created_users["USR-001"]),
        ("Database Provisioned", "Core", "INIT-ADMINS", created_users["USR-001"]),
    ]
    for idx, (action, mod, rid, actor) in enumerate(sample_activities):
        AuditLog.objects.create(
            log_id=f"ACT-{901 + idx}",
            user=actor,
            actor_identifier=f"{actor.full_name} ({actor.role})",
            action=action,
            module_name=mod,
            record_id=rid,
            ip_address="10.24.10.5",
            description=f"{action} on {mod} ({rid})",
            status="Success",
            details={"seeded": True},
        )

    # 8. Initial Reports & Un-evaluated ML Model Registry entries (NULL metrics until evaluated)
    Report.objects.create(
        report_code="RPT-HEALTH-01",
        report_name="Initial Health Monitoring Summary",
        report_type="Health Report",
        generated_by=created_users["USR-002"],
        summary_data={"total_readings": HealthReading.objects.count(), "alerts": HealthAlert.objects.count()},
    )
    Report.objects.create(
        report_code="RPT-SEC-01",
        report_name="Initial Cybersecurity Posture Summary",
        report_type="Security Report",
        generated_by=created_users["USR-004"],
        summary_data={"total_events": SecurityEvent.objects.count(), "alerts": SecurityAlert.objects.count()},
    )

    MLModelRegistry.objects.create(
        model_name="MedShield Health Risk Classifier",
        model_type="Health Analysis",
        model_version="1.0.0",
        algorithm_name="RandomForestClassifier (Scikit-learn)",
        model_status="Registered",
    )
    MLModelRegistry.objects.create(
        model_name="MedShield Cyber Risk Detector",
        model_type="Security Detection",
        model_version="1.0.0",
        algorithm_name="RandomForest + IsolationForest Ensemble",
        model_status="Registered",
    )

    return {
        "roles": Role.objects.count(),
        "permissions": Permission.objects.count(),
        "users": User.objects.count(),
        "patients": Patient.objects.count(),
        "health_readings": HealthReading.objects.count(),
        "health_analysis": HealthAnalysis.objects.count(),
        "health_alerts": HealthAlert.objects.count(),
        "security_events": SecurityEvent.objects.count(),
        "security_analysis": SecurityAnalysis.objects.count(),
        "security_alerts": SecurityAlert.objects.count(),
        "notifications": Notification.objects.count(),
        "audit_logs": AuditLog.objects.count(),
        "reports": Report.objects.count(),
        "ml_models": MLModelRegistry.objects.count(),
    }
