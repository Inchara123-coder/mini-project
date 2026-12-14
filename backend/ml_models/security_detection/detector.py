"""
Cybersecurity ML Anomaly Detector.
Loads trained RandomForestClassifier + IsolationForest artifacts and real metrics JSON.
"""
import json
from pathlib import Path

import pandas as pd

from apps.cybersecurity.services import SecurityDetectionService
from .preprocessor import SECURITY_FEATURE_COLUMNS, extract_security_features


class SecurityMLDetector:
    ARTIFACTS_DIR = Path(__file__).resolve().parent.parent / "artifacts"
    MODEL_PATH = ARTIFACTS_DIR / "security_detector.joblib"
    IFOREST_PATH = ARTIFACTS_DIR / "security_iforest.joblib"
    METRICS_PATH = ARTIFACTS_DIR / "security_metrics.json"

    def __init__(self):
        self.model = None
        self.iforest = None
        if self.MODEL_PATH.exists():
            import joblib
            self.model = joblib.load(self.MODEL_PATH)
        if self.IFOREST_PATH.exists():
            import joblib
            self.iforest = joblib.load(self.IFOREST_PATH)

    @property
    def is_model_trained(self):
        return self.model is not None

    def detect(self, event_dict):
        features = extract_security_features(event_dict)
        if not self.is_model_trained:
            heuristic = SecurityDetectionService.analyze_event_dict(event_dict)
            return {
                "engine": "rule_based_fallback",
                "is_model_trained": False,
                "features_used": SECURITY_FEATURE_COLUMNS,
                "feature_vector": features,
                "risk_category": heuristic["risk_category"],
                "risk_score": heuristic["risk_score"],
                "probabilities": None,
                "anomaly_flag": heuristic["activity_status"] == "Suspicious",
                "explanation": heuristic["detection_reason"],
            }

        df_input = pd.DataFrame([[features[col] for col in SECURITY_FEATURE_COLUMNS]], columns=SECURITY_FEATURE_COLUMNS)
        pred_class = str(self.model.predict(df_input)[0])
        proba_values = self.model.predict_proba(df_input)[0]
        classes = [str(c) for c in self.model.classes_]
        probabilities = {cls: round(float(prob) * 100, 2) for cls, prob in zip(classes, proba_values)}

        anomaly_flag = pred_class != "Low Risk"
        if self.iforest is not None:
            iso_pred = int(self.iforest.predict(df_input)[0])  # -1 = anomaly
            if iso_pred == -1:
                anomaly_flag = True

        # Risk score derived from probability-weighted severity
        weights = {"Low Risk": 10, "Medium Risk": 45, "High Risk": 75, "Critical Risk": 95}
        weighted_score = sum((probabilities.get(c, 0) / 100.0) * weights.get(c, 50) for c in classes)

        return {
            "engine": "trained_ml_model",
            "is_model_trained": True,
            "features_used": SECURITY_FEATURE_COLUMNS,
            "feature_vector": features,
            "risk_category": pred_class,
            "risk_score": int(round(weighted_score)),
            "probabilities": probabilities,
            "anomaly_flag": anomaly_flag,
            "explanation": f"Classified as {pred_class} by RandomForest + IsolationForest ensemble.",
        }

    def get_evaluation_status(self):
        if not self.is_model_trained or not self.METRICS_PATH.exists():
            return {
                "model_available": False,
                "status": "unavailable",
                "message": "Run `python manage.py train_ml_models` to train and evaluate the Scikit-learn security models.",
                "metrics": None,
            }
        metrics = json.loads(self.METRICS_PATH.read_text(encoding="utf-8"))
        return {
            "model_available": True,
            "status": "evaluated",
            "message": "Metrics computed from Scikit-learn 80/20 stratified test evaluation.",
            "metrics": metrics,
        }
