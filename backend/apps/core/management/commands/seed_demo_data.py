"""Django management command: python manage.py seed_demo_data"""
from django.core.management.base import BaseCommand
from apps.core.seeding import reset_and_seed_demo_data


class Command(BaseCommand):
    help = "Seed database with fictional demo patients, health readings, security events, alerts, and roles."

    def handle(self, *args, **options):
        summary = reset_and_seed_demo_data()
        self.stdout.write(self.style.SUCCESS(f"Demo data seeded successfully: {summary}"))
