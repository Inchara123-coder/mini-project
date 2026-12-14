# MedShield AI — MySQL 8.0 Database Architecture & Setup Guide

Database Name: **`healthcare_security_db`**  
Storage Engine: **InnoDB** | Character Set: **`utf8mb4`** | Collation: **`utf8mb4_unicode_ci`**  
Authoritative Schema Manager: **Django ORM Migrations** (`backend/apps/*/models.py`)

---

## 1. Entity-Relationship (ER) Diagram

```mermaid
erDiagram
    roles ||--o{ users : assigns
    roles ||--o{ role_permissions : grants
    permissions ||--o{ role_permissions : maps
    users ||--o{ patients : registers
    users ||--o{ health_readings : records
    users ||--o{ security_events : triggers
    users ||--o{ notifications : receives
    users ||--o{ audit_logs : performs
    users ||--o{ user_sessions : opens
    users ||--o{ otp_verifications : verifies
    users ||--o{ reports : generates
    users ||--o{ dataset_uploads : uploads
    users ||--o{ system_settings : updates

    patients ||--o{ health_readings : has
    patients ||--o{ health_alerts : triggers
    health_readings ||--|| health_analysis : analyzed_by
    health_readings ||--o{ health_alerts : raises

    security_events ||--|| security_analysis : evaluated_by
    security_events ||--o{ security_alerts : raises
```

---

## 2. Normalized Tables Overview (19 Django ORM Tables)

| Module | Table Name | Primary Key & Key Foreign Keys | Purpose |
| :--- | :--- | :--- | :--- |
| **User Management** | `roles` | `id` | Stores `Administrator`, `Doctor`, `Healthcare Staff`, `Security Personnel` |
| **User Management** | `permissions` | `id` | Granular RBAC permissions |
| **User Management** | `role_permissions` | `id`, `role_id`, `permission_id` | Junction table mapping roles to permissions |
| **User Management** | `users` | `id`, `role_id`, `invited_by_id`, `deactivated_by_id` | Argon2id/bcrypt credentials, `account_status` (`Pending`/`Active`/`Inactive`), `email_verified`, `last_login` |
| **Invitations** | `user_invitations` | `id`, `user_id`, `role_id`, `invited_by_id` | Hashed single-use invitation `token_hash`, `status`, expiry, resend count |
| **Sessions & MFA** | `user_sessions` | `id`, `user_id` | Hashed `session_identifier_hash`, IP, user agent, `expires_at`, `session_status` (`Active`/`Closed`/`Revoked`/`Expired`) |
| **Sessions & MFA** | `otp_verifications` | `id`, `user_id` | Hashed `otp_hash`, `purpose` (`login`/`invitation`/`password_reset`), expiry, single-use `verified_at`, attempt counter |
| **System Settings** | `system_settings` | `id`, `updated_by_id` | Configurable thresholds, retention rules, and ML flags |
| **Patient Management** | `patients` | `id`, `created_by_id` | Unique `patient_code`, demographics, `health_status`, soft archival (`is_archived`) |
| **Health Monitoring** | `health_readings` | `id`, `patient_id`, `recorded_by_id` | Raw vitals (`heart_rate`, `body_temperature`, `spo2_level`, BP, resp rate) |
| **Health Analysis** | `health_analysis` | `id`, `reading_id` | Parameter statuses, `overall_risk_level`, anomalies, ML probabilities |
| **Health Alerts** | `health_alerts` | `id`, `patient_id`, `reading_id`, `acknowledged_by_id`, `resolved_by_id` | Clinical alerts (`Normal`, `Warning`, `Critical`; `New`, `Acknowledged`, `Resolved`) |
| **Cybersecurity** | `security_events` | `id`, `user_id` | Login attempts, IP, `event_type`, `request_frequency`, `activity_status` |
| **Security Analysis** | `security_analysis` | `id`, `event_id` | `risk_score`, `risk_level` (`Low`/`Medium`/`High`/`Critical`), reason & action |
| **CSV Datasets** | `dataset_uploads` | `id`, `uploaded_by_id` | Tracks CSV uploads stored in private directory (`private_uploads/`) |
| **Security Alerts** | `security_alerts` | `id`, `event_id`, `user_id`, `acknowledged_by_id`, `resolved_by_id` | Suspicious cybersecurity alerts & resolution lifecycle |
| **Notifications** | `notifications` | `id`, `user_id` | Role-targeted notifications (`Health Alerts`, `Security Alerts`, `Critical Events`, `System Notifications`) |
| **Audit Logs** | `audit_logs` | `id`, `user_id` | Append-only audit trail protected against deletion and secret leakage |
| **Reports** | `reports` | `id`, `generated_by_id` | Health, Patient Monitoring, Security, Suspicious Activity, & ML Reports |
| **ML Registry** | `ml_model_registry` | `id` | Tracks ML model versions, artifacts, and real evaluation metrics (`NULL` until trained) |

---

## 3. MySQL 8.0 Database & Restricted User Setup

Never use MySQL `root` credentials inside Django's `.env`. Run the following as a MySQL DBA once:

```sql
CREATE DATABASE IF NOT EXISTS healthcare_security_db
  CHARACTER SET utf8mb4
  COLLATE utf8mb4_unicode_ci;

CREATE USER IF NOT EXISTS 'medshield_app'@'127.0.0.1'
  IDENTIFIED BY 'ReplaceWithStrongAppPassword#2026';

GRANT SELECT, INSERT, UPDATE, DELETE, CREATE, ALTER, INDEX, REFERENCES, DROP
  ON healthcare_security_db.*
  TO 'medshield_app'@'127.0.0.1';

FLUSH PRIVILEGES;
```

Update `backend/.env` with `DB_NAME=healthcare_security_db`, `DB_USER=medshield_app`, and `DB_PASSWORD=...`.

Then run Django migrations, model training, and seeding:

```bash
cd backend
python manage.py makemigrations
python manage.py migrate
python manage.py seed_demo_data
python manage.py train_ml_models
python manage.py test
```

---

## 4. MySQL Workbench Connection & ER Diagram Visualization

1. Open **MySQL Workbench** and click **+** next to *MySQL Connections*.
2. Set **Connection Name**: `MedShield AI Local`, **Hostname**: `127.0.0.1`, **Port**: `3306`, **Username**: `medshield_app`, **Default Schema**: `healthcare_security_db`.
3. Click **Test Connection** -> **OK**.
4. To generate the visual ER Diagram directly from the migrated schema:
   - Go to **Database** -> **Reverse Engineer...**
   - Select `MedShield AI Local` -> Next -> Select `healthcare_security_db` -> Execute.
   - MySQL Workbench generates the live EER diagram of all 19 tables and foreign key lines.

---

## 5. Backup, Restore & Retention Policies

### Create Backup (`mysqldump`)
```bash
mysqldump -u medshield_app -p --single-transaction --routines --triggers healthcare_security_db > backup_healthcare_security_db.sql
```

### Restore Backup
```bash
mysql -u medshield_app -p healthcare_security_db < backup_healthcare_security_db.sql
```

### Retention & Archival Policy
- **Patients:** Soft-archived via `is_archived = 1` and `archived_at` timestamp (clinical history preserved).
- **Audit Logs:** Immutable append-only table; `AuditLog.delete()` raises `PermissionError` for non-system calls.
- **OTP Verifications:** Expired rows older than `7` days can be pruned via `AuthService.purge_expired_otps(days=7)`.

---

## 6. Sample Verification SQL Queries

```sql
-- 1. Verify Users with Assigned Roles and Permissions
SELECT u.user_code, u.username, r.role_name, p.permission_name
FROM users u
JOIN roles r ON u.role_id = r.id
JOIN role_permissions rp ON rp.role_id = r.id
JOIN permissions p ON rp.permission_id = p.id
ORDER BY u.user_code, p.permission_name;

-- 2. Verify Patient Readings Joined with Separate Health Analysis & Alerts
SELECT p.patient_code, p.patient_name, hr.reading_code, hr.heart_rate, hr.spo2_level,
       ha.overall_risk_level, ha.analysis_method, hal.alert_code, hal.alert_status
FROM patients p
JOIN health_readings hr ON hr.patient_id = p.id
JOIN health_analysis ha ON ha.reading_id = hr.id
LEFT JOIN health_alerts hal ON hal.reading_id = hr.id
ORDER BY hr.recorded_at DESC;

-- 3. Verify Security Events Joined with Security Analysis & Security Alerts
SELECT se.event_code, se.actor_identifier, se.ip_address, se.event_type,
       sa.risk_score, sa.risk_level, sal.alert_code, sal.alert_status
FROM security_events se
JOIN security_analysis sa ON sa.event_id = se.id
LEFT JOIN security_alerts sal ON sal.event_id = se.id
ORDER BY se.login_timestamp DESC;

-- 4. Verify ML Model Registry Metrics (NULL until `train_ml_models` is executed)
SELECT model_name, model_type, model_version, algorithm_name,
       accuracy, precision, recall, f1_score, model_status, training_date
FROM ml_model_registry;
```
