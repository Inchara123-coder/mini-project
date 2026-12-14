"""
Health Analysis Service writing normalized `health_readings`, `health_analysis`,
`health_alerts`, and `notifications`.
"""
import uuid
from django.utils import timezone

DEFAULT_CLINICAL_THRESHOLDS = {
    "heart_rate": {"label": "Heart Rate", "unit": "BPM", "normal_min": 60, "normal_max": 100, "critical_low": 45, "critical_high": 130},
    "body_temperature": {"label": "Body Temperature", "unit": "°C", "normal_min": 36.0, "normal_max": 37.5, "critical_low": 35.0, "critical_high": 39.2},
    "spo2_level": {"label": "Blood Oxygen (SpO2)", "unit": "%", "normal_min": 95, "normal_max": 100, "critical_low": 90, "critical_high": 101},
    "systolic_bp": {"label": "Systolic BP", "unit": "mmHg", "normal_min": 90, "normal_max": 130, "critical_low": 80, "critical_high": 160},
    "diastolic_bp": {"label": "Diastolic BP", "unit": "mmHg", "normal_min": 60, "normal_max": 85, "critical_low": 50, "critical_high": 105},
    "respiratory_rate": {"label": "Respiratory Rate", "unit": "breaths/min", "normal_min": 12, "normal_max": 20, "critical_low": 8, "critical_high": 28},
}


class HealthAnalysisService:
    DISCLAIMER = (
        "Automated vitals screening supports clinical medical review by an authorized physician "
        "and does not replace professional diagnostic evaluation."
    )

    @classmethod
    def evaluate_reading(cls, reading_data, patient_age=None, thresholds=None):
        rules = thresholds or DEFAULT_CLINICAL_THRESHOLDS
        # Support both spo2_level and spo2_percentage keys seamlessly
        spo2_val = reading_data.get("spo2_level", reading_data.get("spo2_percentage"))
        normalized = {**reading_data, "spo2_level": spo2_val}

        per_param_status = {}
        parameter_breakdown = []
        anomalies = []
        max_severity = 0

        for key, rule in rules.items():
            val = float(normalized[key])
            level = "Normal"
            note = f"Within reference range ({rule['normal_min']}–{rule['normal_max']} {rule['unit']})"

            if val < rule["critical_low"] or val > rule["critical_high"]:
                level = "Critical"
                max_severity = max(max_severity, 2)
                direction = "critically low" if val < rule["critical_low"] else "critically high"
                note = f"{rule['label']} {direction} ({val} {rule['unit']})"
                anomalies.append(note)
            elif val < rule["normal_min"] or val > rule["normal_max"]:
                level = "Warning"
                max_severity = max(max_severity, 1)
                direction = "below normal range" if val < rule["normal_min"] else "above normal range"
                note = f"{rule['label']} {direction} ({val} {rule['unit']})"
                anomalies.append(note)

            per_param_status[key] = level
            parameter_breakdown.append(
                {
                    "parameter": key,
                    "label": rule["label"],
                    "value": normalized[key],
                    "unit": rule["unit"],
                    "reference_range": f"{rule['normal_min']}–{rule['normal_max']} {rule['unit']}",
                    "status": level,
                    "note": note,
                }
            )

        bp_status = "Normal"
        if per_param_status["systolic_bp"] == "Critical" or per_param_status["diastolic_bp"] == "Critical":
            bp_status = "Critical"
        elif per_param_status["systolic_bp"] == "Warning" or per_param_status["diastolic_bp"] == "Warning":
            bp_status = "Warning"

        age_context = ""
        if patient_age is not None and patient_age >= 65 and max_severity > 0:
            age_context = " Patient age >= 65: evaluate with age-adjusted clinical context."

        if max_severity == 2 or len(anomalies) >= 3:
            overall_status = "Critical"
            recommended_action = (
                "Medical review required immediately: verify sensor placement, reassess bedside vitals, "
                "and escalate to attending clinician." + age_context
            )
        elif max_severity == 1:
            overall_status = "Warning"
            recommended_action = (
                "Medical review recommended: repeat measurement in 15–30 minutes and notify ward doctor." + age_context
            )
        else:
            overall_status = "Normal"
            recommended_action = "Vitals within normal thresholds. Continue routine monitoring."

        return {
            "status": overall_status,
            "heart_rate_status": per_param_status["heart_rate"],
            "temperature_status": per_param_status["body_temperature"],
            "spo2_status": per_param_status["spo2_level"],
            "blood_pressure_status": bp_status,
            "respiratory_rate_status": per_param_status["respiratory_rate"],
            "parameter_status": parameter_breakdown,
            "anomalies": anomalies,
            "recommended_action": recommended_action,
            "disclaimer": cls.DISCLAIMER,
        }

    @classmethod
    def evaluate_with_ml(cls, reading_data, patient_age=None):
        result = cls.evaluate_reading(reading_data, patient_age=patient_age)
        from ml_models.health_analysis.predictor import HealthMLPredictor

        predictor = HealthMLPredictor()
        ml_input = {
            **reading_data,
            "spo2_percentage": reading_data.get("spo2_level", reading_data.get("spo2_percentage")),
        }
        ml_out = predictor.predict(ml_input, patient_age=patient_age or 45)
        result["analysis_method"] = (
            "RandomForestClassifier + Clinical Threshold Check"
            if ml_out["is_model_trained"]
            else "Configurable Clinical Threshold Screening"
        )
        result["ml_probabilities"] = ml_out.get("probabilities")
        return result

    @classmethod
    def process_and_persist_reading(cls, patient, reading_data, recorded_by=None, recorded_at=None):
        from apps.alerts.models import HealthAlert
        from apps.health_monitoring.models import HealthAnalysis
        from apps.notifications.services import NotificationService

        spo2_val = reading_data.get("spo2_level", reading_data.get("spo2_percentage"))
        analysis = cls.evaluate_with_ml({**reading_data, "spo2_level": spo2_val}, patient_age=patient.age)
        ts = recorded_at or timezone.now()
        reading_code = f"RD-{uuid.uuid4().hex[:8].upper()}"

        reading = patient.health_readings.create(
            reading_code=reading_code,
            heart_rate=reading_data["heart_rate"],
            body_temperature=reading_data["body_temperature"],
            spo2_level=spo2_val,
            systolic_bp=reading_data["systolic_bp"],
            diastolic_bp=reading_data["diastolic_bp"],
            respiratory_rate=reading_data["respiratory_rate"],
            recorded_at=ts,
            recorded_by=recorded_by,
        )

        analysis_obj = HealthAnalysis.objects.create(
            reading=reading,
            heart_rate_status=analysis["heart_rate_status"],
            temperature_status=analysis["temperature_status"],
            spo2_status=analysis["spo2_status"],
            blood_pressure_status=analysis["blood_pressure_status"],
            respiratory_rate_status=analysis["respiratory_rate_status"],
            overall_risk_level=analysis["status"],
            detected_anomalies=analysis["anomalies"],
            analysis_method=analysis["analysis_method"],
            ml_probabilities=analysis.get("ml_probabilities"),
            recommended_action=analysis["recommended_action"],
            analyzed_at=ts,
        )

        patient.health_status = analysis["status"]
        patient.last_monitored_at = ts
        patient.save(update_fields=["health_status", "last_monitored_at", "updated_at"])

        generated_alert = None
        if analysis["status"] in ("Warning", "Critical"):
            flagged_params = [p["label"] for p in analysis["parameter_status"] if p["status"] != "Normal"]
            alert_code = f"ALT-H{uuid.uuid4().hex[:6].upper()}"
            generated_alert = HealthAlert.objects.create(
                alert_code=alert_code,
                patient=patient,
                reading=reading,
                parameter_name=", ".join(flagged_params[:3]) or "Multiple Vitals",
                recorded_value=f"HR {reading.heart_rate} BPM | SpO2 {reading.spo2_level}% | {reading.body_temperature}°C",
                severity=analysis["status"],
                alert_description="; ".join(analysis["anomalies"]),
                recommended_action=analysis["recommended_action"],
                alert_status="New",
            )
            NotificationService.create_for_role_group(
                roles=("Administrator", "Doctor", "Healthcare Staff"),
                title=f"{analysis['status']} Health Alert ({patient.patient_code})",
                message=generated_alert.alert_description,
                notification_type="Critical Events" if analysis["status"] == "Critical" else "Health Alerts",
                alert_id=alert_code,
            )

        return reading, analysis_obj, analysis, generated_alert
