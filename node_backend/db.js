/**
 * MedShield AI — SQLite Schema & Database Connection (node:sqlite DatabaseSync)
 * Mirrors the normalized MySQL Django schema cleanly with Foreign Keys & Indexes.
 */
const fs = require('fs');
const path = require('path');
const { DatabaseSync } = require('node:sqlite');

function createDatabase(dbPath) {
  const targetPath = dbPath || process.env.SQLITE_DB_PATH || path.join(__dirname, '..', 'data', 'medshield.db');
  if (targetPath !== ':memory:') {
    fs.mkdirSync(path.dirname(targetPath), { recursive: true });
  }

  const db = new DatabaseSync(targetPath);
  db.exec('PRAGMA foreign_keys = ON;');
  if (targetPath !== ':memory:') {
    db.exec('PRAGMA journal_mode = WAL;');
  }

  db.exec(`
    CREATE TABLE IF NOT EXISTS roles (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      role_name TEXT NOT NULL UNIQUE,
      description TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_code TEXT NOT NULL UNIQUE,
      username TEXT NOT NULL UNIQUE,
      email TEXT NOT NULL UNIQUE COLLATE NOCASE,
      full_name TEXT NOT NULL,
      password_hash TEXT NOT NULL,
      role_id INTEGER NOT NULL REFERENCES roles(id) ON DELETE RESTRICT,
      department TEXT NOT NULL DEFAULT 'General Hospital Operations',
      account_status TEXT NOT NULL DEFAULT 'Pending' CHECK (account_status IN ('Pending', 'Active', 'Inactive')),
      email_verified INTEGER NOT NULL DEFAULT 0,
      invited_by_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
      deactivated_at TEXT,
      deactivated_by_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
      avatar_color TEXT NOT NULL DEFAULT '#142D4E',
      two_factor_enabled INTEGER NOT NULL DEFAULT 1,
      notify_health_alerts INTEGER NOT NULL DEFAULT 1,
      notify_security_alerts INTEGER NOT NULL DEFAULT 1,
      notify_critical_banner INTEGER NOT NULL DEFAULT 1,
      failed_login_attempts INTEGER NOT NULL DEFAULT 0,
      locked_until TEXT,
      last_login TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_users_email ON users(email);
    CREATE INDEX IF NOT EXISTS idx_users_status ON users(account_status);

    CREATE TABLE IF NOT EXISTS user_invitations (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      invitation_code TEXT NOT NULL UNIQUE,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      email TEXT NOT NULL COLLATE NOCASE,
      role_id INTEGER NOT NULL REFERENCES roles(id) ON DELETE RESTRICT,
      invited_by_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
      token_hash TEXT NOT NULL UNIQUE,
      status TEXT NOT NULL DEFAULT 'Pending' CHECK (status IN ('Pending', 'Accepted', 'Expired', 'Revoked')),
      expires_at TEXT NOT NULL,
      accepted_at TEXT,
      is_used INTEGER NOT NULL DEFAULT 0,
      resend_count INTEGER NOT NULL DEFAULT 0,
      last_sent_at TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_inv_token ON user_invitations(token_hash);
    CREATE INDEX IF NOT EXISTS idx_inv_user ON user_invitations(user_id);

    CREATE TABLE IF NOT EXISTS otp_verifications (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      challenge_id TEXT NOT NULL UNIQUE,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      otp_salt TEXT NOT NULL,
      otp_hash TEXT NOT NULL,
      purpose TEXT NOT NULL DEFAULT 'login' CHECK (purpose IN ('login', 'invitation', 'password_reset')),
      expires_at TEXT NOT NULL,
      verified_at TEXT,
      attempts INTEGER NOT NULL DEFAULT 0,
      max_attempts INTEGER NOT NULL DEFAULT 3,
      is_used INTEGER NOT NULL DEFAULT 0,
      last_sent_at TEXT NOT NULL,
      ip_address TEXT,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_otp_user_purpose ON otp_verifications(user_id, purpose, is_used);

    CREATE TABLE IF NOT EXISTS user_sessions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      session_identifier_hash TEXT NOT NULL UNIQUE,
      csrf_token TEXT NOT NULL,
      ip_address TEXT,
      user_agent TEXT NOT NULL DEFAULT '',
      auth_method TEXT NOT NULL DEFAULT 'Password + Email OTP',
      login_time TEXT NOT NULL,
      last_activity TEXT NOT NULL,
      expires_at TEXT NOT NULL,
      last_reauth_at TEXT,
      logout_time TEXT,
      session_status TEXT NOT NULL DEFAULT 'Active' CHECK (session_status IN ('Active', 'Closed', 'Revoked', 'Expired'))
    );
    CREATE INDEX IF NOT EXISTS idx_sessions_hash ON user_sessions(session_identifier_hash);
    CREATE INDEX IF NOT EXISTS idx_sessions_user_status ON user_sessions(user_id, session_status);

    CREATE TABLE IF NOT EXISTS audit_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      log_id TEXT NOT NULL UNIQUE,
      user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
      actor_identifier TEXT NOT NULL,
      action TEXT NOT NULL,
      module_name TEXT NOT NULL,
      record_id TEXT NOT NULL DEFAULT '',
      ip_address TEXT,
      description TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'Success',
      details_json TEXT NOT NULL DEFAULT '{}',
      timestamp TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_audit_user ON audit_logs(user_id, timestamp);
    CREATE INDEX IF NOT EXISTS idx_audit_mod ON audit_logs(module_name, action);

    CREATE TABLE IF NOT EXISTS patients (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      patient_code TEXT NOT NULL UNIQUE,
      patient_name TEXT NOT NULL,
      age INTEGER NOT NULL,
      gender TEXT NOT NULL,
      ward TEXT NOT NULL DEFAULT 'General Ward A',
      attending_physician TEXT NOT NULL DEFAULT 'Assigned Clinician',
      contact_number TEXT NOT NULL DEFAULT '',
      health_status TEXT NOT NULL DEFAULT 'Normal',
      is_archived INTEGER NOT NULL DEFAULT 0,
      created_by_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
      last_monitored_at TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS patient_medical_reports (
      id TEXT PRIMARY KEY,
      patient_id INTEGER NOT NULL REFERENCES patients(id) ON DELETE CASCADE,
      title TEXT NOT NULL,
      category TEXT NOT NULL,
      report_date TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      original_file_name TEXT NOT NULL,
      storage_key TEXT NOT NULL UNIQUE,
      file_size_bytes INTEGER NOT NULL,
      uploaded_by_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
      uploaded_by_name TEXT NOT NULL,
      uploaded_by_role TEXT NOT NULL,
      uploaded_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_patient_medical_reports_patient
      ON patient_medical_reports(patient_id, report_date DESC, uploaded_at DESC);

    CREATE TABLE IF NOT EXISTS health_readings (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      reading_code TEXT NOT NULL UNIQUE,
      patient_id INTEGER NOT NULL REFERENCES patients(id) ON DELETE CASCADE,
      heart_rate INTEGER NOT NULL,
      body_temperature REAL NOT NULL,
      spo2_level INTEGER NOT NULL,
      systolic_bp INTEGER NOT NULL,
      diastolic_bp INTEGER NOT NULL,
      respiratory_rate INTEGER NOT NULL,
      overall_risk_level TEXT NOT NULL,
      anomalies_json TEXT NOT NULL DEFAULT '[]',
      recommended_action TEXT NOT NULL DEFAULT '',
      recorded_by_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
      recorded_at TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS security_events (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      event_code TEXT NOT NULL UNIQUE,
      user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
      actor_identifier TEXT NOT NULL,
      ip_address TEXT NOT NULL,
      event_type TEXT NOT NULL,
      login_timestamp TEXT NOT NULL,
      failed_attempts INTEGER NOT NULL DEFAULT 0,
      access_type TEXT NOT NULL DEFAULT 'Web Portal',
      request_frequency INTEGER NOT NULL DEFAULT 10,
      activity_status TEXT NOT NULL DEFAULT 'Normal',
      risk_level TEXT NOT NULL DEFAULT 'Low Risk',
      activity_description TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS alerts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      alert_code TEXT NOT NULL UNIQUE,
      alert_type TEXT NOT NULL CHECK (alert_type IN ('Health Alert', 'Security Alert')),
      patient_id INTEGER REFERENCES patients(id) ON DELETE SET NULL,
      event_id INTEGER REFERENCES security_events(id) ON DELETE SET NULL,
      source_code TEXT NOT NULL,
      source_label TEXT NOT NULL,
      parameter TEXT NOT NULL,
      recorded_value TEXT NOT NULL DEFAULT '',
      severity TEXT NOT NULL,
      description TEXT NOT NULL,
      recommendation TEXT NOT NULL DEFAULT '',
      alert_status TEXT NOT NULL DEFAULT 'Open' CHECK (alert_status IN ('Open', 'Acknowledged', 'Resolved')),
      is_read INTEGER NOT NULL DEFAULT 0,
      acknowledged_by_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
      resolved_by_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
      resolution_notes TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      resolved_at TEXT
    );

    CREATE TABLE IF NOT EXISTS system_settings (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      setting_key TEXT NOT NULL UNIQUE,
      setting_value_json TEXT NOT NULL DEFAULT '{}',
      category TEXT NOT NULL DEFAULT 'Security Policy',
      updated_by_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS patient_assignments (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      patient_id INTEGER NOT NULL REFERENCES patients(id) ON DELETE CASCADE,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      assigned_by_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
      created_at TEXT NOT NULL,
      UNIQUE (patient_id, user_id)
    );
    CREATE INDEX IF NOT EXISTS idx_patient_assignments_user ON patient_assignments(user_id, patient_id);

    CREATE TABLE IF NOT EXISTS totp_factors (
      user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
      secret_ciphertext TEXT NOT NULL,
      enabled INTEGER NOT NULL DEFAULT 0,
      last_counter INTEGER NOT NULL DEFAULT -1,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS passkey_credentials (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      credential_id TEXT NOT NULL UNIQUE,
      public_key TEXT NOT NULL,
      counter INTEGER NOT NULL DEFAULT 0,
      transports_json TEXT NOT NULL DEFAULT '[]',
      device_type TEXT NOT NULL DEFAULT '',
      backed_up INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      last_used_at TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_passkeys_user ON passkey_credentials(user_id);

    CREATE TABLE IF NOT EXISTS webauthn_challenges (
      challenge_id TEXT PRIMARY KEY,
      challenge TEXT NOT NULL,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      purpose TEXT NOT NULL CHECK (purpose IN ('register', 'login')),
      expires_at TEXT NOT NULL,
      session_identifier_hash TEXT,
      created_at TEXT NOT NULL
    );
  `);

  const sessionColumns = db.prepare('PRAGMA table_info(user_sessions)').all().map((column) => column.name);
  if (!sessionColumns.includes('last_reauth_at')) {
    db.exec('ALTER TABLE user_sessions ADD COLUMN last_reauth_at TEXT');
  }

  const reportColumns = db.prepare('PRAGMA table_info(patient_medical_reports)').all().map((column) => column.name);
  const reportColumnMigrations = [
    ['original_file_name', "TEXT NOT NULL DEFAULT ''"],
    ['uploaded_by_name', "TEXT NOT NULL DEFAULT ''"],
    ['uploaded_by_role', "TEXT NOT NULL DEFAULT ''"],
  ];
  for (const [columnName, columnDefinition] of reportColumnMigrations) {
    if (!reportColumns.includes(columnName)) {
      db.exec(`ALTER TABLE patient_medical_reports ADD COLUMN ${columnName} ${columnDefinition}`);
    }
  }

  return db;
}

module.exports = { createDatabase };
