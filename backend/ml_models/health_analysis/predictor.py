"""
Health Analysis ML Predictor.
Loads trained Scikit-learn RandomForest pipeline and real evaluation metrics JSON.
Falls back to transparent rule screening only if artifacts have not yet been generated.
"""
import json
from pathlib import Path

import pandas as pd

from apps.health_monitoring.services import HealthAnalysisService
from .preprocessor import HEALTH_FEATURE_COLUMNS, extract_health_features


class HealthMLPredictor:
    ARTIFACTS_DIR = Path(__file__).resolve().parent.parent / "artifacts"
    MODEL_PATH = ARTIFACTS_DIR / "health_classifier.joblib"
    METRICS_PATH = ARTIFACTS_DIR / "health_metrics.json"

    def __init__(self):
        self.model = None
        if self.MODEL_PATH.exists():
            import joblib
            self.model = joblib.load(self.MODEL_PATH)

    @property
    def is_model_trained(self):
        return self.model is not None

    def predict(self, reading_dict, patient_age=45):
        features = extract_health_features(reading_dict, patient_age=patient_age)
        if not self.is_model_trained:
            rule_res = HealthAnalysisService.evaluate_reading(reading_dict, patient_age=patient_age)
            return {
                "engine": "rule_based_fallback",
                "is_model_trained": False,
                "features_used": HEALTH_FEATURE_COLUMNS,
                "feature_vector": features,
                "prediction": rule_res["status"],
                "probabilities": None,
                "explanation": rule_res["anomalies"] or ["All features within reference range."],
            }

        df_input = pd.DataFrame([[features[col] for col in HEALTH_FEATURE_COLUMNS]], columns=HEALTH_FEATURE_COLUMNS)
        pred = str(self.model.predict(df_input)[0])
        proba_values = self.model.predict_proba(df_input)[0]
        classes = [str(c) for c in self.model.classes_]
        probabilities = {cls: round(float(prob) * 100, 2) for cls, prob in zip(classes, proba_values)}

        clf = self.model.named_steps.get("classifier") if hasattr(self.model, "named_steps") else None
        top_features = []
        if clf is not None and hasattr(clf, "feature_importances_"):
            pairs = sorted(zip(HEALTH_FEATURE_COLUMNS, clf.feature_importances_), key=lambda x: x[1], reverse=True)[:3]
            top_features = [f"{name} (importance {round(float(imp), 3)})" for name, imp in pairs]

        return {
            "engine": "trained_ml_model",
            "is_model_trained": True,
            "features_used": HEALTH_FEATURE_COLUMNS,
            "feature_vector": features,
            "prediction": pred,
            "probabilities": probabilities,
            "explanation": top_features or ["Classified by trained RandomForest pipeline."],
        }

    def get_evaluation_status(self):
        if not self.is_model_trained or not self.METRICS_PATH.exists():
            return {
                "model_available": False,
                "status": "unavailable",
                "message": "Run `python manage.py train_ml_models` to train and evaluate the Scikit-learn health model.",
                "metrics": None,
            }
        metrics = json.loads(self.METRICS_PATH.read_text(encoding="utf-8"))
        return {
            "model_available": True,
            "status": "evaluated",
            "message": "Metrics computed from Scikit-learn 80/20 stratified test evaluation.",
            "metrics": metrics,
        }
