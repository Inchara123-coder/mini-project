"""Django management command: python manage.py provision_initial_admins"""
from django.core.management.base import BaseCommand
from apps.core.seeding import ensure_initial_administrators


class Command(BaseCommand):
    help = "Provision the exact four configured initial Administrator accounts and RBAC roles/permissions."

    def add_arguments(self, parser):
        parser.add_argument(
            "--reset-admins",
            action="store_true",
            help="Update passwords/emails of the initial 4 administrator accounts from environment settings.",
        )

    def handle(self, *args, **options):
        result = ensure_initial_administrators(reset_passwords=options["reset_admins"])
        self.stdout.write(
            self.style.SUCCESS(
                f"Initial administrator provisioning complete. Admins: {result['admins']}"
            )
        )
        if result.get("generated_passwords"):
            self.stdout.write(
                self.style.WARNING(
                    "One-time bootstrap passwords generated (set INITIAL_ADMIN_*_PASSWORD in .env for custom values):"
                )
            )
            for email, pw in result["generated_passwords"].items():
                self.stdout.write(f"  {email} -> {pw}")
