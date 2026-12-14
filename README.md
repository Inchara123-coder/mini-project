# MedShield AI — Healthcare Cybersecurity Monitoring System

MedShield AI is a healthcare quality and cybersecurity monitoring application. The existing browser frontend is served by the Node.js backend, which provides the SQLite-backed authentication API, role-based access control, administrator invitations, email OTP, session cookies, and audit history. The `backend/` Django project is an additional REST/MySQL implementation; it is not required to run the Node.js application.

## Run the existing Node.js application

Requirements: Node.js 22 or later (the backend uses the built-in `node:sqlite` module).

1. Install the runtime dependencies with `npm install`.
2. Copy `.env.example` to `.env`.
3. Set `SMTP_USER` to the Gmail address that will send MedShield messages, and set `SMTP_PASS` to a Gmail **App Password** (not the Google account password). Gmail requires 2-Step Verification to create an App Password.
4. Keep `SMTP_HOST=smtp.gmail.com`, `SMTP_PORT=587`, and `SMTP_TLS=true`.
5. Set a distinct strong `INITIAL_ADMIN_1_PASSWORD` through `INITIAL_ADMIN_4_PASSWORD` for the four configured initial administrator accounts. Their addresses and names are controlled by the corresponding `INITIAL_ADMIN_*_EMAIL` and `INITIAL_ADMIN_*_NAME` variables.
6. Generate the local encryption key once with `node scripts/ensure-data-key.js`. It is stored only in the ignored root `.env`; keep that file protected and do not regenerate the key after data has been encrypted.
7. Set `FRONTEND_BASE_URL` in the root `.env`. Use `http://localhost:4173` only for local development; for invitations opened on another computer or phone, configure the application's public HTTPS origin (for example `https://medshield.example.org`). Do not use `localhost` or a LAN-only address for an externally accessible deployment. Invitation delivery fails rather than sending a link if the URL is missing, invalid, or loopback in a production deployment.
8. Start the server:

   ```powershell
   node server.js
   ```

   Open `http://localhost:4173`.

The Node server sends login and invitation OTP messages with Nodemailer through Gmail SMTP STARTTLS. OTPs are not returned by the authentication API, are stored as salted hashes, expire after exactly five minutes, and can be resent no more than once per minute per account. External SMTP connections require TLS; plaintext SMTP is accepted only for loopback development/test servers.

### Same-Wi-Fi phone access

`localhost` on a phone refers to the phone, not the PC. For same-Wi-Fi testing, bind `HOST` to the PC's Wi-Fi IPv4 address, set `FRONTEND_BASE_URL=https://<PC-WIFI-IP>:4173`, and configure `HTTPS_PFX_PATH` plus `HTTPS_PFX_PASSPHRASE` for a certificate whose IP subject alternative name matches that address. Install only the corresponding public CA certificate on the phone; never copy the PFX/private key. Keep the Windows firewall rule limited to the Private network and local subnet. If the Wi-Fi address changes, update the certificate and `.env` settings.

## Access and user management

- Public self-registration is disabled.
- The database is initialized with the four configured administrator accounts. Doctors, healthcare staff, security personnel, and auditors must be invited by an administrator.
- Invite links contain cryptographically random single-use tokens whose SHA-256 hashes alone are stored in SQLite. Invitations expire after 48 hours; invitees verify the invited email with an OTP and set their own password before the account and invitation are atomically marked Active and Accepted.
- Administrator-only user management controls invitations, role assignments, account activation/deactivation, and staff session revocation. Deactivation revokes active sessions.
- The Administrator sidebar includes Healthcare Staff Management for inviting staff, reviewing their assigned patients, and assigning/reassigning records. Staff IDs use the existing unique user-code field; invitation, activation, OTP, and database records use the existing account and patient tables.
- Healthcare Staff sign in to a dedicated role landing portal with their profile, assigned-patient search, patient record updates, monitoring submissions, alerts, and history. Newly created records are stored in the shared SQLite patient database and automatically assigned to their creator.
- TOTP (Google/Microsoft Authenticator) and WebAuthn passkeys are optional additional login factors; email OTP remains mandatory. Authenticator secrets are encrypted in SQLite. Passkeys require the configured origin and RP ID.
- Doctors and Healthcare Staff share access to active patient records; Administrators retain access to all patient records. Assignment management remains available to Administrators through the authenticated `PUT /api/patients/:patient_code/assignments/` API and Healthcare Staff Management view. Staff assignment list/replace and session-reset actions use admin-only `GET /api/users/:id/assigned-patients/`, `PUT /api/users/:id/patient-assignments/`, and `POST /api/users/:id/revoke-sessions/` endpoints. Auditors can read audit/security metadata only.
- Session cookies are HttpOnly and SameSite=Lax, use Secure on HTTPS, and expire after eight hours or the configured inactivity timeout. Users can revoke all their sessions.
- New and changed passwords use Argon2id. Existing scrypt hashes are verified and upgraded to Argon2id after the account's next successful password verification.
- Credentials and SMTP settings belong only in the ignored `.env` file or the deployment environment. Do not commit `.env` files or share Gmail App Passwords.

The existing database is stored at `data/medshield.db`. Do not remove it to restart the application: it contains the current users and application data.

## PHI encryption, backups, and recovery

- Patient identity/contact fields, health readings, analysis details, health-alert details, and TOTP secrets use AES-256-GCM encryption at the application layer. The key is `PHI_ENCRYPTION_KEY` in the ignored `.env`.
- Before the first encrypted-data migration, stop the server and run `npm run db:migrate-phi`. The command first creates an encrypted backup, migrates existing rows in a transaction, and checkpoints/vacuums SQLite. Do not run this against the separate Django/MySQL database.
- The running Node server schedules an encrypted database backup daily at 02:00 local time and removes eligible encrypted backups after 30 days. The default directory is `data/backups` (override with `BACKUP_DIR`).
- Uploaded medical report files are individually AES-256-GCM encrypted in the private `data/private-medical-reports` directory by default (override with `MEDICAL_REPORTS_DIR`). Database backups do not include this separate file directory; include it in a protected backup plan to retain uploaded reports during disaster recovery.
- Run `npm run db:backup` for a manual encrypted backup. Restore to a new, non-existing path with `npm run db:restore -- <backup-file> <new-output-db-path>`; restore validates SQLite integrity and refuses to overwrite an existing destination. For a live recovery, stop the server, validate the restored copy, preserve the current database, then perform a separately reviewed swap.
- Protect `.env` and backups with Windows ACLs and full-disk encryption (for example BitLocker). Losing the encryption key makes encrypted PHI and backups unrecoverable; preserve a protected recovery copy of the key separately from the backup files. Key rotation requires re-encrypting both live data and retained backups.

## Persistent application data

The Node.js frontend uses the existing SQLite database through the `/api` endpoints. After authentication, page navigation retrieves role-authorized records from the backend; patient and monitoring data are not hydrated from browser mock data or saved to local storage. Browser storage is limited to display preferences.

- Patients use `GET/POST /api/patients/` and `GET/PATCH/DELETE /api/patients/:patient_code/`. Deletion archives a patient so its monitoring history remains in the database.
- Health readings and threshold-based analysis use `GET/POST /api/health/readings/`. Readings, detected anomalies, recommendations, patient health status, and resulting health alerts are persisted together.
- Medical-review recommendations use the shared, configurable project screening thresholds in `js/config/clinicalThresholds.js`; the browser and backend use the same rule-based evaluator. These are existing MedShield project defaults, not thresholds claimed to come from a clinical guideline. A qualified clinician should configure/validate them for the care setting. Results are decision support only, not a diagnosis; missing or invalid values are marked incomplete and are never treated as normal.
- Security events use `/api/security/events/`; reviewed states are stored as audit entries through `/api/security/events/:event_code/review/`. Alert read/status changes are persisted through `/api/alerts/`.
- The Administrator-only Security Monitoring page reads authentication audit entries, suspicious login/MFA events, patient-access and medical-report audit entries, and stored security alerts through `GET /api/admin/security-monitoring/`. Optional `from`, `to`, and `activity` filters are validated server-side; the endpoint does not generate or write dashboard events. Known baseline sample security rows (`SEC-3001`, `SEC-3002`, and `ALT-S201`) are excluded from this dashboard without changing the stored records.
- Dashboard metrics are queried from saved patients, readings, alerts, security events, and audit history.
- Reports are generated directly from database queries at `GET /api/reports/export/`. CSV and `.xlsx` exports accept `report_type`, `start_date`, `end_date`, and (for clinical roles) `patient_code`; Healthcare Staff exports are limited to assigned patients and export activity is audited.
- Healthcare Staff can upload patient-linked PDFs through the patient details page. Files are checked for MIME type, extension, size (`MAX_MEDICAL_REPORT_BYTES`, 10 MiB default and 50 MiB maximum), PDF signatures, and parsed structure across every page. On Windows, each upload is scanned with Microsoft Defender's `MpCmdRun.exe` before storage; upload fails closed if parsing or scanning is unavailable or rejects the file. Doctors, Healthcare Staff, and Administrators can list, open, and download reports through authenticated endpoints. Upload, view, download, and rejected upload attempts are audited.

Health and security screening is rule-based and reports the configured threshold indicators. It does not claim a trained or validated ML model.

## Security operations

`SESSION_IDLE_TIMEOUT_MINUTES`, `LOGIN_RATE_LIMIT_PER_MINUTE`, `LOGIN_LOCKOUT_MINUTES`, `API_MAX_REQUESTS_PER_MINUTE`, `OTP_VERIFY_RATE_LIMIT_PER_MINUTE`, `OTP_RESEND_LIMIT_PER_15_MINUTES`, `MFA_VERIFY_RATE_LIMIT_PER_MINUTE`, and `REAUTH_WINDOW_MINUTES` are configurable in `.env`. Sensitive user administration, patient assignment, and report exports require recent reauthentication. The frontend prompts for credentials when the API requires it.

## Tests

Run the Node.js end-to-end suite:

```powershell
node --test tests\restricted_auth.test.js
```

The suite uses a temporary SQLite database and a local test SMTP server; it does not send email to Gmail or modify `data/medshield.db`. It covers administrator and staff OTP invitations, patient access controls, staff record creation and updates, PDF structure validation, malware-scan rejection handling, encrypted report upload and authorized access, rejected-upload audit events, CSV/XLSX contents, and persistence across a server restart. Integration tests inject a deterministic scanner; the Windows Defender CLI is exercised separately on Windows.

## Existing project layout

- `index.html`, `css/`, `js/` — browser frontend and page/service modules.
- `server.js` — existing Node.js static server, SMTP client, and API entry point.
- `node_backend/` — SQLite schema, provisioning, security helpers, and API routes.
- `data/medshield.db` — current Node application database (ignored by Git).
- `backend/` — separate Django REST Framework/MySQL backend and its documentation.
- `tests/` — Node.js integration tests.
