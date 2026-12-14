"""Django management command: python manage.py reset_demo_data"""
from django.conf import settings
from django.core.management.base import BaseCommand, CommandError
from apps.core.seeding import reset_and_seed_demo_data


class Command(BaseCommand):
    help = "Reset database to clean demo state (restricted to DEBUG development environments)."

    def handle(self, *args, **options):
        if not settings.DEBUG:
            raise CommandError("reset_demo_data is strictly disabled when DEBUG=False.")
        summary = reset_and_seed_demo_data()
        self.stdout.write(self.style.SUCCESS(f"Demo database reset complete: {summary}"))
