"""Health reading preprocessing & feature extraction for future ML models."""

HEALTH_FEATURE_COLUMNS = [
    "age",
    "heart_rate",
    "body_temperature",
    "spo2_percentage",
    "systolic_bp",
    "diastolic_bp",
    "respiratory_rate",
    "pulse_pressure",
]


def extract_health_features(reading_dict, patient_age=45):
    """Build deterministic numeric feature vector compatible with scikit-learn/pandas."""
    sys_bp = float(reading_dict.get("systolic_bp", 120))
    dia_bp = float(reading_dict.get("diastolic_bp", 80))
    return {
        "age": float(patient_age),
        "heart_rate": float(reading_dict.get("heart_rate", 72)),
        "body_temperature": float(reading_dict.get("body_temperature", 36.8)),
        "spo2_percentage": float(reading_dict.get("spo2_percentage", 98)),
        "systolic_bp": sys_bp,
        "diastolic_bp": dia_bp,
        "respiratory_rate": float(reading_dict.get("respiratory_rate", 16)),
        "pulse_pressure": max(0.0, sys_bp - dia_bp),
    }
