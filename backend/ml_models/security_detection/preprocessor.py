"""Security event preprocessing & feature extraction for ML anomaly detection."""
import ipaddress
import re

SECURITY_FEATURE_COLUMNS = [
    "failed_login_attempts",
    "request_frequency",
    "login_hour",
    "is_off_hours",
    "is_external_ip",
    "is_sensitive_endpoint",
]


def extract_security_features(event_dict):
    ip_str = str(event_dict.get("ip_address", "127.0.0.1"))
    try:
        is_ext = 0 if ipaddress.ip_address(ip_str).is_private else 1
    except ValueError:
        is_ext = 1

    ts = event_dict.get("login_timestamp")
    hour = getattr(ts, "hour", None)
    if hour is None and isinstance(ts, str) and ":" in ts:
        m = re.search(r"\b(\d{2}):\d{2}", ts)
        hour = int(m.group(1)) if m else 12
    hour = int(hour if hour is not None else 12)

    access_type = str(event_dict.get("access_type", "Web Portal"))
    is_sensitive = 1 if re.search(r"admin|ehr|export|role|ssh|config", access_type, re.IGNORECASE) else 0

    return {
        "failed_login_attempts": int(event_dict.get("failed_login_attempts", 0) or 0),
        "request_frequency": int(event_dict.get("request_frequency", 10) or 0),
        "login_hour": hour,
        "is_off_hours": 1 if 0 <= hour <= 4 else 0,
        "is_external_ip": is_ext,
        "is_sensitive_endpoint": is_sensitive,
    }
