"""
Cybersecurity Detection Service, Private CSV Dataset Uploader, and Telemetry Recorder.
Writes normalized `security_events`, `security_analysis`, `dataset_uploads`, `security_alerts`,
and `notifications`.
"""
import csv
import io
import ipaddress
import re
import uuid
from datetime import datetime
from pathlib import Path

from django.conf import settings
from django.utils import timezone
from django.utils.dateparse import parse_datetime

from .models import DatasetUpload, SecurityAnalysis, SecurityEvent

DEFAULT_SECURITY_THRESHOLDS = {
    "failed_attempts_warning": 2,
    "failed_attempts_critical": 5,
    "freq_warning": 50,
    "freq_critical": 100,
    "off_hours_start": 0,
    "off_hours_end": 4,
}

REQUIRED_CSV_COLUMNS = {
    "event_code": ("eventid", "logid", "id", "event_id", "event_code"),
    "user_id": ("userid", "user", "account", "user_id"),
    "ip_address": ("ipaddress", "ip", "sourceip", "ip_address"),
    "login_timestamp": ("logintime", "timestamp", "datetime", "time", "login_timestamp"),
    "failed_attempts": ("failedloginattempts", "failedattempts", "failures", "failed_login_attempts", "failed_attempts"),
    "access_type": ("accesstype", "resource", "endpoint", "access_type"),
    "request_frequency": ("requestfrequency", "reqfreq", "frequency", "request_frequency"),
}


def sanitize_csv_cell(value):
    text = re.sub(r"[\x00-\x1f\x7f]", "", str(value or "")).strip()
    if text and text[0] in ("=", "+", "-", "@"):
        text = "'" + text
    return text


class SecurityDetectionService:
    @staticmethod
    def is_private_ip(ip_str):
        try:
            return ipaddress.ip_address(str(ip_str)).is_private
        except ValueError:
            return False

    @classmethod
    def analyze_event_dict(cls, event_data, thresholds=None):
        rules = thresholds or DEFAULT_SECURITY_THRESHOLDS
        fails = int(event_data.get("failed_attempts", event_data.get("failed_login_attempts", 0)) or 0)
        freq = int(event_data.get("request_frequency", 10) or 0)
        ip_str = str(event_data.get("ip_address", "127.0.0.1")).strip()
        access_type = str(event_data.get("access_type", "Web Portal")).strip()
        ts = event_data.get("login_timestamp") or timezone.now()
        if isinstance(ts, str):
            parsed = parse_datetime(ts.replace(" ", "T"))
            ts = parsed or timezone.now()
        if timezone.is_naive(ts):
            ts = timezone.make_aware(ts)

        hour = ts.hour
        is_off_hours = rules["off_hours_start"] <= hour <= rules["off_hours_end"]
        is_external = not cls.is_private_ip(ip_str)
        is_sensitive = bool(re.search(r"admin|ehr|export|role|ssh|config", access_type, re.IGNORECASE))

        prior_ip_fails = SecurityEvent.objects.filter(ip_address=ip_str, failed_attempts__gt=0).count()

        score = 5
        behaviours = []
        reasons = []
        event_type = event_data.get("event_type") or ("Failed Login" if fails > 0 else "Successful Login")

        if fails >= rules["failed_attempts_critical"]:
            score += 45
            behaviours.append("Multiple failed login attempts")
            reasons.append(f"{fails} consecutive failed login attempts exceeded threshold ({rules['failed_attempts_critical']}).")
            event_type = "Multiple Failed Logins"
        elif fails >= rules["failed_attempts_warning"]:
            score += 22
            behaviours.append("Repeated failed logins")
            reasons.append(f"{fails} failed login attempts recorded.")

        if is_off_hours:
            score += 20
            behaviours.append("Unusual off-hours login time")
            reasons.append(f"Access occurred at {hour:02d}:00 outside typical clinical shift hours.")
            if fails == 0 and freq < rules["freq_warning"]:
                event_type = "Unusual Login Time"

        if freq >= rules["freq_critical"]:
            score += 40
            behaviours.append("Unusual request frequency")
            reasons.append(f"Request rate ({freq} req/min) exceeded critical limit ({rules['freq_critical']} req/min).")
            event_type = "Unusual Request Frequency"
        elif freq >= rules["freq_warning"]:
            score += 20
            behaviours.append("Elevated request frequency")
            reasons.append(f"Request rate ({freq} req/min) above baseline.")

        if is_external and (fails > 0 or prior_ip_fails >= 2):
            score += 20
            behaviours.append("Repeated activity from external IP")
            reasons.append(f"External IP {ip_str} exhibited repeated failed or anomalous access.")

        if is_sensitive and (is_external or fails >= 2):
            score += 30
            behaviours.append("Unauthorized access attempt on sensitive resource")
            reasons.append(f"Sensitive endpoint '{access_type}' targeted under elevated risk conditions.")
            event_type = "Unauthorized Access"

        if len(behaviours) >= 2:
            score += 10
            behaviours.append("Correlated suspicious account activity")

        score = min(99, max(4, score))

        if score >= 75:
            risk_level = "Critical"
            activity_status = "Suspicious"
            recommended_action = "Immediately block source IP, revoke active JWT/refresh tokens, and initiate incident investigation."
        elif score >= 50:
            risk_level = "High"
            activity_status = "Suspicious"
            recommended_action = "Enforce account cooldown, require MFA re-verification, and audit endpoint access logs."
        elif score >= 25:
            risk_level = "Medium"
            activity_status = "Suspicious"
            recommended_action = "Verify off-hours or external access justification with department supervisor."
        else:
            risk_level = "Low"
            activity_status = "Normal"
            behaviours = ["Standard clinical access behaviour"]
            reasons = ["All evaluated heuristics fall within normal operational bounds."]
            recommended_action = "No security action required."

        # Enrich with trained Scikit-learn detector when artifact exists
        from ml_models.security_detection.detector import SecurityMLDetector
        analysis_method = "Configurable Heuristic Rules"
        ml_probs = None
        if SecurityMLDetector.MODEL_PATH.exists():
            ml_res = SecurityMLDetector().detect(
                {
                    "ip_address": ip_str,
                    "login_timestamp": ts,
                    "failed_login_attempts": fails,
                    "access_type": access_type,
                    "request_frequency": freq,
                }
            )
            analysis_method = "RandomForest + IsolationForest Ensemble + Heuristics"
            ml_probs = ml_res.get("probabilities")

        return {
            "event_code": event_data.get("event_code") or event_data.get("event_id") or f"SEC-{uuid.uuid4().hex[:8].upper()}",
            "user_identifier": str(event_data.get("user_id", "UNKNOWN"))[:64],
            "ip_address": ip_str,
            "event_type": event_type,
            "risk_score": score,
            "risk_level": risk_level,
            "activity_status": activity_status,
            "detected_behaviour": "; ".join(behaviours),
            "detection_reason": " ".join(reasons),
            "analysis_method": analysis_method,
            "ml_probabilities": ml_probs,
            "timestamp": ts,
            "recommended_action": recommended_action,
        }

    @classmethod
    def persist_analyzed_event(cls, raw_data, user_obj=None):
        from apps.accounts.models import User

        analysis = cls.analyze_event_dict(raw_data)
        ev_code = analysis["event_code"]
        if SecurityEvent.objects.filter(event_code=ev_code).exists():
            ev_code = f"{ev_code}-{uuid.uuid4().hex[:4].upper()}"
            analysis["event_code"] = ev_code

        actor_ident = analysis["user_identifier"]
        if not user_obj and actor_ident:
            user_obj = User.objects.filter(user_code__iexact=actor_ident).first()

        ev = SecurityEvent.objects.create(
            event_code=ev_code,
            user=user_obj,
            actor_identifier=actor_ident,
            ip_address=analysis["ip_address"],
            event_type=analysis["event_type"],
            login_timestamp=analysis["timestamp"],
            failed_attempts=int(raw_data.get("failed_attempts", raw_data.get("failed_login_attempts", 0)) or 0),
            access_type=str(raw_data.get("access_type", "Web Portal"))[:120],
            request_frequency=int(raw_data.get("request_frequency", 10) or 0),
            activity_description=raw_data.get("activity_description") or analysis["detection_reason"],
            activity_status=analysis["activity_status"],
        )

        sec_analysis = SecurityAnalysis.objects.create(
            event=ev,
            risk_score=analysis["risk_score"],
            risk_level=analysis["risk_level"],
            detected_behaviour=analysis["detected_behaviour"],
            detection_reason=analysis["detection_reason"],
            analysis_method=analysis["analysis_method"],
            ml_probabilities=analysis.get("ml_probabilities"),
            recommended_action=analysis["recommended_action"],
            analyzed_at=analysis["timestamp"],
        )

        return ev, sec_analysis, analysis

    @classmethod
    def parse_and_store_csv(cls, uploaded_file, uploaded_by=None, max_bytes=5 * 1024 * 1024):
        if not uploaded_file:
            raise ValueError("No CSV file provided.")
        if not uploaded_file.name.lower().endswith(".csv"):
            raise ValueError("Only .csv files are accepted.")
        if uploaded_file.size > max_bytes:
            raise ValueError("CSV file exceeds the 5 MB upload limit.")

        raw_bytes = uploaded_file.read()
        try:
            text = raw_bytes.decode("utf-8-sig")
        except UnicodeDecodeError:
            raise ValueError("CSV file must be UTF-8 encoded text.")

        reader = csv.reader(io.StringIO(text))
        rows = [row for row in reader if any(cell.strip() for cell in row)]
        if len(rows) < 2:
            raise ValueError("CSV must contain a header row and at least one data row.")

        normalized_headers = [re.sub(r"[^a-z0-9_]", "", h.lower()) for h in rows[0]]
        col_map = {}
        missing = []
        for field, aliases in REQUIRED_CSV_COLUMNS.items():
            matched_idx = next((i for i, h in enumerate(normalized_headers) if h in aliases), None)
            if matched_idx is None:
                missing.append(field)
            else:
                col_map[field] = matched_idx

        if missing:
            raise ValueError(f"Missing required CSV columns: {', '.join(missing)}")

        # Save raw file outside public directories
        upload_dir = Path(settings.PRIVATE_UPLOAD_ROOT) / "security_csv"
        upload_dir.mkdir(parents=True, exist_ok=True)
        safe_name = f"{uuid.uuid4().hex[:10]}_{Path(uploaded_file.name).name}"
        dest_path = upload_dir / safe_name
        dest_path.write_bytes(raw_bytes)

        parsed_records = []
        rejected_count = 0
        seen_ids = set()

        for row_num, row in enumerate(rows[1:], start=2):
            if len(row) < len(col_map):
                rejected_count += 1
                continue

            ev_code = sanitize_csv_cell(row[col_map["event_code"]]) or f"CSV-{uuid.uuid4().hex[:6].upper()}"
            if ev_code in seen_ids or SecurityEvent.objects.filter(event_code=ev_code).exists():
                ev_code = f"{ev_code}-{uuid.uuid4().hex[:4].upper()}"
            seen_ids.add(ev_code)

            ip_val = sanitize_csv_cell(row[col_map["ip_address"]])
            try:
                ipaddress.ip_address(ip_val)
            except ValueError:
                rejected_count += 1
                continue

            try:
                fails = max(0, int(row[col_map["failed_attempts"]].strip() or 0))
                freq = max(0, int(row[col_map["request_frequency"]].strip() or 0))
            except ValueError:
                rejected_count += 1
                continue

            ts_raw = sanitize_csv_cell(row[col_map["login_timestamp"]])
            parsed_ts = parse_datetime(ts_raw.replace(" ", "T"))
            if not parsed_ts:
                try:
                    parsed_ts = timezone.make_aware(datetime.strptime(ts_raw[:16], "%Y-%m-%d %H:%M"))
                except ValueError:
                    parsed_ts = timezone.now()
            elif timezone.is_naive(parsed_ts):
                parsed_ts = timezone.make_aware(parsed_ts)

            parsed_records.append(
                {
                    "event_code": ev_code[:32],
                    "user_id": sanitize_csv_cell(row[col_map["user_id"]])[:64],
                    "ip_address": ip_val,
                    "login_timestamp": parsed_ts.isoformat(),
                    "failed_attempts": fails,
                    "access_type": sanitize_csv_cell(row[col_map["access_type"]])[:120],
                    "request_frequency": freq,
                }
            )

        if not parsed_records:
            DatasetUpload.objects.create(
                uploaded_by=uploaded_by,
                file_name=Path(uploaded_file.name).name,
                file_path=str(dest_path),
                total_records=len(rows) - 1,
                valid_records=0,
                rejected_records=rejected_count,
                processing_status="Rejected",
            )
            raise ValueError("All rows in CSV were malformed or rejected.")

        upload_rec = DatasetUpload.objects.create(
            uploaded_by=uploaded_by,
            file_name=Path(uploaded_file.name).name,
            file_path=str(dest_path),
            total_records=len(rows) - 1,
            valid_records=len(parsed_records),
            rejected_records=rejected_count,
            processing_status="Validated",
        )
        return parsed_records, upload_rec


class SecurityTelemetryService:
    @classmethod
    def record_auth_event(
        cls,
        user_code,
        ip_address,
        event_type,
        failed_attempts=0,
        description="",
        create_alert=False,
        severity="Warning",
        user_obj=None,
    ):
        from apps.alerts.models import SecurityAlert
        from apps.notifications.services import NotificationService

        ev, sec_analysis, analysis = SecurityDetectionService.persist_analyzed_event(
            {
                "user_id": user_code,
                "ip_address": ip_address,
                "failed_attempts": failed_attempts,
                "access_type": "Auth Gateway",
                "request_frequency": 25 if create_alert else 10,
                "event_type": event_type,
                "activity_description": description,
            },
            user_obj=user_obj,
        )

        if create_alert or ev.activity_status == "Suspicious":
            alert_code = f"ALT-S{uuid.uuid4().hex[:6].upper()}"
            SecurityAlert.objects.create(
                alert_code=alert_code,
                event=ev,
                user=ev.user,
                ip_address=ev.ip_address,
                alert_type=ev.event_type,
                severity=severity if severity in ("Low", "Medium", "High", "Critical", "Warning") else sec_analysis.risk_level,
                description=ev.activity_description or sec_analysis.detected_behaviour,
                recommended_action=sec_analysis.recommended_action,
                alert_status="New",
            )
            NotificationService.create_for_role_group(
                roles=("Administrator", "Security Personnel"),
                title=f"{severity} Security Alert ({ev.user_identifier})",
                message=ev.activity_description or sec_analysis.detected_behaviour,
                notification_type="Critical Events" if severity == "Critical" else "Security Alerts",
                alert_id=alert_code,
            )

        return ev
