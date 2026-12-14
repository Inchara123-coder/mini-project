# MedShield AI — Django REST Framework & MySQL Backend

Backend for **AI-Based Model for Maintaining Good Healthcare Quality Against Cybersecurity Risks**.

## Architecture
- `config/` — Django project settings, MySQL configuration (`healthcare_security_db`), JWT, CORS, rate throttling, and OpenAPI/Swagger routing.
- `apps/core/` — `SystemSetting` model, JSON response envelopes, RBAC permissions, seeding/reset & `train_ml_models` commands, DRF tests.
- `apps/accounts/` — Normalized `Role`, `Permission`, `RolePermission`, `User`, `OTPVerification` (hashed single-use), and `UserSession` (hashed session IDs).
- `apps/patients/` — `Patient` model (`patients`) with soft archival (`is_archived`), CRUD, search, and monitoring history.
- `apps/health_monitoring/` — Separated `HealthReading` (`health_readings`) and `HealthAnalysis` (`health_analysis`) tables with ML + threshold screening.
- `apps/cybersecurity/` — Separated `SecurityEvent` (`security_events`), `SecurityAnalysis` (`security_analysis`), and `DatasetUpload` (`dataset_uploads`) tables.
- `apps/alerts/` & `apps/notifications/` — `HealthAlert`, `SecurityAlert`, and role-targeted `Notification` tables.
- `apps/audit_logs/` — Append-only `AuditLog` (`audit_logs`) protected against deletion and secret leakage.
- `apps/reports/` — `Report`, `MLModelRegistry`, database-driven `/api/dashboard/...` endpoints, CSV export, and ML evaluation API.
- `ml_models/` — Trainable Scikit-learn pipelines (`RandomForestClassifier` & `IsolationForest`) saving `.joblib` artifacts and updating `ml_model_registry`.
- See [DATABASE_README.md](DATABASE_README.md) for the full ER diagram, MySQL Workbench instructions, backup/restore commands, and SQL verification queries.

## Local Setup (Python + MySQL)

1. **Create MySQL Database**
   ```sql
   CREATE DATABASE healthcare_security_db CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
   ```

2. **Create Virtual Environment & Install Dependencies**
   ```bash
   cd backend
   python -m venv venv
   # Windows:
   venv\Scripts\activate
   pip install -r requirements.txt
   ```

3. **Configure Environment Variables**
   Copy `.env.example` to `.env` and fill in `DJANGO_SECRET_KEY`, `DB_NAME=healthcare_security_db`, `DB_USER`, and `DB_PASSWORD`.
   *(For quick local test runs without MySQL installed, set `DB_ENGINE=sqlite` in `.env`.)*

4. **Run Migrations, Seed Data & Train ML Models**
   ```bash
   python manage.py makemigrations
   python manage.py migrate
   python manage.py seed_demo_data
   python manage.py train_ml_models
   ```

5. **Run Automated Test Suite**
   ```bash
   python manage.py test
   ```

6. **Start Development Server & View Swagger Docs**
   ```bash
   python manage.py runserver 127.0.0.1:8000
   ```
   - API Base URL: `http://127.0.0.1:8000/api/`
   - Swagger UI: `http://127.0.0.1:8000/api/docs/`
   - OpenAPI Schema: `http://127.0.0.1:8000/api/schema/`

## Development Accounts

Do not use hardcoded demo credentials. Create accounts through the configured administrator provisioning and invitation workflows, and keep all passwords and email credentials in environment variables or a local ignored `.env` file.
