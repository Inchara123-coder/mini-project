"""
Trainable Scikit-learn Cybersecurity Risk & Anomaly Detection Models.
Trains:
1. RandomForestClassifier for Risk Category (Low / Medium / High / Critical Risk)
2. IsolationForest for unsupervised anomaly detection on telemetry patterns
Saves .joblib artifacts and real evaluation metrics JSON.
"""
import json
from pathlib import Path

import joblib
import numpy as np
import pandas as pd
from sklearn.ensemble import IsolationForest, RandomForestClassifier
from sklearn.metrics import accuracy_score, confusion_matrix, f1_score, precision_score, recall_score
from sklearn.model_selection import train_test_split
from sklearn.pipeline import Pipeline
from sklearn.preprocessing import StandardScaler

from .preprocessor import SECURITY_FEATURE_COLUMNS

ARTIFACTS_DIR = Path(__file__).resolve().parent.parent / "artifacts"


def build_security_training_dataframe(n_samples=1600, seed=42):
    """Build structured hospital SOC telemetry dataset across 4 risk classes."""
    rng = np.random.default_rng(seed)
    rows = []

    for i in range(n_samples):
        cls_idx = i % 4
        if cls_idx == 0:  # Low Risk
            fails = int(rng.choice([0, 0, 0, 1]))
            freq = int(rng.integers(4, 28))
            hour = int(rng.integers(7, 22))
            is_off = 0
            is_ext = 0
            is_sens = int(rng.choice([0, 0, 1]))
            label = "Low Risk"
        elif cls_idx == 1:  # Medium Risk
            fails = int(rng.integers(1, 4))
            freq = int(rng.integers(25, 72))
            hour = int(rng.choice([rng.integers(0, 5), rng.integers(8, 22)]))
            is_off = 1 if hour <= 4 else 0
            is_ext = int(rng.choice([0, 1]))
            is_sens = 0
            label = "Medium Risk"
        elif cls_idx == 2:  # High Risk
            fails = int(rng.integers(4, 9))
            freq = int(rng.integers(65, 130))
            hour = int(rng.integers(0, 24))
            is_off = 1 if hour <= 4 else 0
            is_ext = int(rng.choice([0, 1]))
            is_sens = 1
            label = "High Risk"
        else:  # Critical Risk
            fails = int(rng.integers(6, 16))
            freq = int(rng.integers(95, 210))
            hour = int(rng.integers(0, 5))
            is_off = 1
            is_ext = 1
            is_sens = 1
            label = "Critical Risk"

        rows.append(
            {
                "failed_login_attempts": fails,
                "request_frequency": freq,
                "login_hour": hour,
                "is_off_hours": is_off,
                "is_external_ip": is_ext,
                "is_sensitive_endpoint": is_sens,
                "label": label,
            }
        )

    return pd.DataFrame(rows)


def train_security_models(n_samples=1600):
    ARTIFACTS_DIR.mkdir(parents=True, exist_ok=True)
    df = build_security_training_dataframe(n_samples=n_samples)

    X = df[SECURITY_FEATURE_COLUMNS]
    y = df["label"]

    X_train, X_test, y_train, y_test = train_test_split(
        X, y, test_size=0.2, random_state=42, stratify=y
    )

    classifier_pipeline = Pipeline(
        [
            ("scaler", StandardScaler()),
            ("classifier", RandomForestClassifier(n_estimators=140, max_depth=9, random_state=42)),
        ]
    )
    classifier_pipeline.fit(X_train, y_train)

    # Fit IsolationForest on Normal/Low Risk baseline traffic
    normal_train = X_train[y_train == "Low Risk"]
    iforest = IsolationForest(contamination=0.05, random_state=42)
    iforest.fit(normal_train)

    y_pred = classifier_pipeline.predict(X_test)
    labels = ["Low Risk", "Medium Risk", "High Risk", "Critical Risk"]
    cm = confusion_matrix(y_test, y_pred, labels=labels)

    # Binary suspicious vs normal confusion matrix
    y_test_bin = (y_test != "Low Risk").astype(int)
    y_pred_bin = (pd.Series(y_pred) != "Low Risk").astype(int)
    tn, fp, fn, tp = confusion_matrix(y_test_bin, y_pred_bin, labels=[0, 1]).ravel()

    metrics = {
        "model_name": "RandomForestClassifier + IsolationForest Ensemble",
        "dataset_size": int(len(df)),
        "train_samples": int(len(X_train)),
        "test_samples": int(len(X_test)),
        "accuracy": round(float(accuracy_score(y_test, y_pred)) * 100, 2),
        "precision": round(float(precision_score(y_test, y_pred, average="weighted", zero_division=0)) * 100, 2),
        "recall": round(float(recall_score(y_test, y_pred, average="weighted", zero_division=0)) * 100, 2),
        "f1_score": round(float(f1_score(y_test, y_pred, average="weighted", zero_division=0)) * 100, 2),
        "labels": labels,
        "multiclass_confusion_matrix": cm.tolist(),
        "confusion_matrix": {
            "true_positive": int(tp),
            "false_positive": int(fp),
            "false_negative": int(fn),
            "true_negative": int(tn),
        },
    }

    joblib.dump(classifier_pipeline, ARTIFACTS_DIR / "security_detector.joblib")
    joblib.dump(iforest, ARTIFACTS_DIR / "security_iforest.joblib")
    (ARTIFACTS_DIR / "security_metrics.json").write_text(json.dumps(metrics, indent=2), encoding="utf-8")
    return metrics
