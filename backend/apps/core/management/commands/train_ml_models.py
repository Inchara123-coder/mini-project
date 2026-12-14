"""Django management command: python manage.py train_ml_models"""
from django.core.management.base import BaseCommand
from django.utils import timezone

from apps.reports.models import MLModelRegistry
from ml_models.health_analysis.train import train_health_model
from ml_models.security_detection.train import train_security_models


class Command(BaseCommand):
    help = "Train Scikit-learn models, evaluate on 20% test split, and update ml_model_registry."

    def handle(self, *args, **options):
        health_metrics = train_health_model()
        security_metrics = train_security_models()
        now = timezone.now()

        MLModelRegistry.objects.update_or_create(
            model_name="MedShield Health Risk Classifier",
            model_version="1.0.0",
            defaults={
                "model_type": "Health Analysis",
                "model_file_path": "ml_models/artifacts/health_classifier.joblib",
                "algorithm_name": health_metrics["model_name"],
                "training_date": now,
                "accuracy": health_metrics["accuracy"],
                "precision": health_metrics["precision"],
                "recall": health_metrics["recall"],
                "f1_score": health_metrics["f1_score"],
                "confusion_matrix": health_metrics["confusion_matrix"],
                "model_status": "Active",
            },
        )

        MLModelRegistry.objects.update_or_create(
            model_name="MedShield Cyber Risk Detector",
            model_version="1.0.0",
            defaults={
                "model_type": "Security Detection",
                "model_file_path": "ml_models/artifacts/security_detector.joblib",
                "algorithm_name": security_metrics["model_name"],
                "training_date": now,
                "accuracy": security_metrics["accuracy"],
                "precision": security_metrics["precision"],
                "recall": security_metrics["recall"],
                "f1_score": security_metrics["f1_score"],
                "confusion_matrix": security_metrics["confusion_matrix"],
                "model_status": "Active",
            },
        )

        self.stdout.write(self.style.SUCCESS(f"Health ML model trained & registered: {health_metrics}"))
        self.stdout.write(self.style.SUCCESS(f"Security ML model trained & registered: {security_metrics}"))
