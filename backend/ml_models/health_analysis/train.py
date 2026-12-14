"""
Trainable Scikit-learn Health Risk Classification Model.
Trains a RandomForestClassifier pipeline on structured clinical vitals features,
evaluates on a stratified held-out test split, and saves .joblib + real metrics JSON.
"""
import json
from pathlib import Path

import joblib
import numpy as np
import pandas as pd
from sklearn.ensemble import RandomForestClassifier
from sklearn.metrics import accuracy_score, confusion_matrix, f1_score, precision_score, recall_score
from sklearn.model_selection import train_test_split
from sklearn.pipeline import Pipeline
from sklearn.preprocessing import StandardScaler

from .preprocessor import HEALTH_FEATURE_COLUMNS

ARTIFACTS_DIR = Path(__file__).resolve().parent.parent / "artifacts"


def build_clinical_training_dataframe(n_samples=1200, seed=42):
    """Build structured training records spanning Normal, Warning, and Critical vital ranges."""
    rng = np.random.default_rng(seed)
    rows = []

    for i in range(n_samples):
        bucket = i % 3  # balanced across Normal (0), Warning (1), Critical (2)
        age = int(rng.integers(20, 86))

        if bucket == 0:  # Normal
            hr = int(rng.integers(62, 96))
            temp = round(float(rng.uniform(36.2, 37.3)), 1)
            spo2 = int(rng.integers(95, 100))
            sys_bp = int(rng.integers(96, 128))
            dia_bp = int(rng.integers(62, 83))
            resp = int(rng.integers(12, 20))
            label = "Normal"
        elif bucket == 1:  # Warning
            hr = int(rng.choice([rng.integers(48, 59), rng.integers(102, 126)]))
            temp = round(float(rng.choice([rng.uniform(35.3, 35.9), rng.uniform(37.6, 38.9)])), 1)
            spo2 = int(rng.integers(90, 95))
            sys_bp = int(rng.choice([rng.integers(82, 89), rng.integers(132, 156)]))
            dia_bp = int(min(sys_bp - 15, rng.integers(84, 100)))
            resp = int(rng.choice([rng.integers(9, 11), rng.integers(21, 27)]))
            label = "Warning"
        else:  # Critical
            hr = int(rng.choice([rng.integers(32, 45), rng.integers(131, 165)]))
            temp = round(float(rng.choice([rng.uniform(33.5, 34.9), rng.uniform(39.3, 41.2)])), 1)
            spo2 = int(rng.integers(76, 90))
            sys_bp = int(rng.choice([rng.integers(65, 80), rng.integers(162, 205)]))
            dia_bp = int(min(sys_bp - 15, rng.integers(40, 118)))
            resp = int(rng.choice([rng.integers(5, 8), rng.integers(29, 38)]))
            label = "Critical"

        rows.append(
            {
                "age": age,
                "heart_rate": hr,
                "body_temperature": temp,
                "spo2_percentage": spo2,
                "systolic_bp": sys_bp,
                "diastolic_bp": dia_bp,
                "respiratory_rate": resp,
                "pulse_pressure": max(0.0, float(sys_bp - dia_bp)),
                "label": label,
            }
        )

    return pd.DataFrame(rows)


def train_health_model(n_samples=1200):
    """Train RandomForest model, evaluate on 20% test split, and persist artifacts."""
    ARTIFACTS_DIR.mkdir(parents=True, exist_ok=True)
    df = build_clinical_training_dataframe(n_samples=n_samples)

    X = df[HEALTH_FEATURE_COLUMNS]
    y = df["label"]

    X_train, X_test, y_train, y_test = train_test_split(
        X, y, test_size=0.2, random_state=42, stratify=y
    )

    pipeline = Pipeline(
        [
            ("scaler", StandardScaler()),
            ("classifier", RandomForestClassifier(n_estimators=120, max_depth=8, random_state=42)),
        ]
    )
    pipeline.fit(X_train, y_train)

    y_pred = pipeline.predict(X_test)
    labels = ["Normal", "Warning", "Critical"]
    cm = confusion_matrix(y_test, y_pred, labels=labels)

    # Binary abnormal vs normal confusion matrix for executive dashboard compatibility
    y_test_bin = (y_test != "Normal").astype(int)
    y_pred_bin = (pd.Series(y_pred) != "Normal").astype(int)
    tn, fp, fn, tp = confusion_matrix(y_test_bin, y_pred_bin, labels=[0, 1]).ravel()

    metrics = {
        "model_name": "RandomForestClassifier (Scikit-learn Pipeline)",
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

    model_path = ARTIFACTS_DIR / "health_classifier.joblib"
    metrics_path = ARTIFACTS_DIR / "health_metrics.json"
    joblib.dump(pipeline, model_path)
    metrics_path.write_text(json.dumps(metrics, indent=2), encoding="utf-8")
    return metrics
