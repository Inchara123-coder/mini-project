/**
 * MedShield AI — Initial Administrator Provisioning & Baseline Clinical/Security Dataset
 * ONLY the four configured initial Administrator accounts are provisioned as users.
 * Doctors, Healthcare Staff, and Security Personnel MUST be added via Admin Invitations.
 */
const { hashPassword, validateStrongPassword } = require('./security');
const { encryptValue } = require('./cryptoData');

function getConfiguredInitialAdmins() {
  return [
    {
      code: 'USR-001',
      username: 'admin1',
      email: (process.env.INITIAL_ADMIN_1_EMAIL || 'admin1@medshield.local').trim().toLowerCase(),
      fullName: (process.env.INITIAL_ADMIN_1_NAME || 'Dr. Kavya Menon').trim(),
      department: 'IT & Clinical Governance',
      passwordEnv: 'INITIAL_ADMIN_1_PASSWORD',
    },
    {
      code: 'USR-002',
      username: 'admin2',
      email: (process.env.INITIAL_ADMIN_2_EMAIL || 'admin2@medshield.local').trim().toLowerCase(),
      fullName: (process.env.INITIAL_ADMIN_2_NAME || 'Rajeshwari Rao').trim(),
      department: 'Hospital Administration',
      passwordEnv: 'INITIAL_ADMIN_2_PASSWORD',
    },
    {
      code: 'USR-003',
      username: 'admin3',
      email: (process.env.INITIAL_ADMIN_3_EMAIL || 'admin3@medshield.local').trim().toLowerCase(),
      fullName: (process.env.INITIAL_ADMIN_3_NAME || 'Suresh Kulkarni').trim(),
      department: 'Chief Information Security',
      passwordEnv: 'INITIAL_ADMIN_3_PASSWORD',
    },
    {
      code: 'USR-004',
      username: 'admin4',
      email: (process.env.INITIAL_ADMIN_4_EMAIL || 'admin4@medshield.local').trim().toLowerCase(),
      fullName: (process.env.INITIAL_ADMIN_4_NAME || 'Nandini Sharma').trim(),
      department: 'Clinical Compliance',
      passwordEnv: 'INITIAL_ADMIN_4_PASSWORD',
    },
  ];
}

function ensureProvisioned(db, options = {}) {
  const now = new Date().toISOString();
  const existingUserCount = db.prepare('SELECT COUNT(*) AS cnt FROM users').get().cnt;
  const shouldProvisionAdmins = options.exclusive || options.forceProvisionAdmins || existingUserCount === 0;
  const configs = shouldProvisionAdmins ? getConfiguredInitialAdmins() : [];
  const overrideMap = options.adminPasswords || {};
  const adminPasswords = configs.map((cfg) => {
    const password = String(overrideMap[cfg.email] || process.env[cfg.passwordEnv] || '').trim();
    const validation = validateStrongPassword(password);
    if (!validation.ok) {
      throw new Error(`Set a strong ${cfg.passwordEnv} before provisioning initial administrator accounts.`);
    }
    return password;
  });

  const rolesSpec = [
    ['Administrator', 'Full administrative access across user management, health, security, and audit logs.'],
    ['Doctor', 'View and manage patient records, vital readings, health alerts, and health reports.'],
    ['Healthcare Staff', 'Register patients, record vital readings, and view permitted patient information.'],
    ['Security Personnel', 'Monitor security events, analyze logs, and resolve security alerts (no patient access).'],
    ['Auditor', 'Read-only access to audit and security metadata; no patient health information.'],
  ];

  const insertRole = db.prepare('INSERT OR IGNORE INTO roles (role_name, description, created_at) VALUES (?, ?, ?)');
  for (const [name, desc] of rolesSpec) {
    insertRole.run(name, desc, now);
  }

  const adminRole = db.prepare('SELECT id FROM roles WHERE role_name = ?').get('Administrator');
  if (options.exclusive) {
    db.prepare('DELETE FROM otp_verifications').run();
    db.prepare('DELETE FROM user_sessions').run();
    db.prepare('DELETE FROM user_invitations').run();
    db.prepare('DELETE FROM users').run();
  }
  const userCount = db.prepare('SELECT COUNT(*) AS cnt FROM users').get().cnt;

  if (userCount === 0 || options.forceProvisionAdmins) {
    const upsertUser = db.prepare(`
      INSERT INTO users (
        user_code, username, email, full_name, password_hash, role_id,
        department, account_status, email_verified, two_factor_enabled,
        created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, 'Active', 1, 1, ?, ?)
      ON CONFLICT(user_code) DO UPDATE SET
        email = excluded.email,
        full_name = excluded.full_name,
        password_hash = excluded.password_hash,
        role_id = excluded.role_id,
        account_status = 'Active',
        email_verified = 1,
        updated_at = excluded.updated_at
    `);

    for (let i = 0; i < configs.length; i++) {
      const cfg = configs[i];
      const rawPassword = adminPasswords[i];
      const pwHash = hashPassword(rawPassword);
      upsertUser.run(
        cfg.code,
        cfg.username,
        cfg.email,
        cfg.fullName,
        pwHash,
        adminRole.id,
        cfg.department,
        now,
        now
      );
    }
  }

  // Seed baseline fictional clinical & SOC dataset (zero extra users created)
  const patientCount = db.prepare('SELECT COUNT(*) AS cnt FROM patients').get().cnt;
  if (patientCount === 0 && options.seedSampleData !== false) {
    const admin1 = db.prepare('SELECT id FROM users ORDER BY id ASC LIMIT 1').get();
    const adminId = admin1 ? admin1.id : null;

    const samplePatients = [
      ['PAT-1001', 'Aarav Sharma (Sample)', 58, 'Male', 'Cardiac ICU - Bed 04', 'Assigned Clinician', 'Critical'],
      ['PAT-1002', 'Priya Nair (Sample)', 42, 'Female', 'General Ward B - Bed 11', 'Assigned Clinician', 'Normal'],
      ['PAT-1003', 'Vikram Patel (Sample)', 67, 'Male', 'Pulmonary Unit - Bed 02', 'Assigned Clinician', 'Warning'],
      ['PAT-1004', 'Sneha Iyer (Sample)', 34, 'Female', 'Telemetry Ward - Bed 08', 'Assigned Clinician', 'Normal'],
      ['PAT-1005', 'Rajesh Verma (Sample)', 71, 'Male', 'Cardiac ICU - Bed 01', 'Assigned Clinician', 'Critical'],
    ];
    const insPatient = db.prepare(`
      INSERT OR IGNORE INTO patients (
        patient_code, patient_name, age, gender, ward, attending_physician,
        contact_number, health_status, is_archived, created_by_id, last_monitored_at, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?)
    `);
    for (const [code, name, age, gender, ward, doc, st] of samplePatients) {
      insPatient.run(
        code, encryptValue(name), encryptValue(age), encryptValue(gender), encryptValue(ward),
        encryptValue(doc), encryptValue('+91-98000-4100'), encryptValue(st), adminId, now, now, now
      );
    }

    const pat1 = db.prepare('SELECT id FROM patients WHERE patient_code = ?').get('PAT-1001');
    const pat2 = db.prepare('SELECT id FROM patients WHERE patient_code = ?').get('PAT-1002');
    const pat3 = db.prepare('SELECT id FROM patients WHERE patient_code = ?').get('PAT-1003');
    const insReading = db.prepare(`
      INSERT OR IGNORE INTO health_readings (
        reading_code, patient_id, heart_rate, body_temperature, spo2_level,
        systolic_bp, diastolic_bp, respiratory_rate, overall_risk_level,
        anomalies_json, recommended_action, recorded_by_id, recorded_at, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    if (pat1) {
      insReading.run('RD-2001', pat1.id, encryptValue(134), encryptValue(38.6), encryptValue(88), encryptValue(164), encryptValue(98), encryptValue(26), encryptValue('Critical'), encryptValue(JSON.stringify(['Heart Rate Elevated (134 BPM)', 'SpO2 Critical (88%)'])), encryptValue('Immediate clinician evaluation.'), adminId, now, now);
      db.prepare(`INSERT OR IGNORE INTO alerts (alert_code, alert_type, patient_id, source_code, source_label, parameter, recorded_value, severity, description, recommendation, alert_status, is_read, created_at) VALUES (?, 'Health Alert', ?, ?, ?, ?, ?, ?, ?, ?, 'Open', 0, ?)`)
        .run('ALT-H101', pat1.id, 'PAT-1001', encryptValue('Aarav Sharma (Sample)'), encryptValue('Heart Rate & SpO2'), encryptValue('HR 134 | SpO2 88%'), encryptValue('Critical'), encryptValue('Tachycardia and hypoxia threshold breach.'), encryptValue('Immediate cardiac/pulmonary bedside review.'), now);
    }
    if (pat2) {
      insReading.run('RD-2002', pat2.id, encryptValue(76), encryptValue(36.7), encryptValue(98), encryptValue(118), encryptValue(76), encryptValue(16), encryptValue('Normal'), encryptValue('[]'), encryptValue('Continue routine monitoring.'), adminId, now, now);
    }
    if (pat3) {
      insReading.run('RD-2003', pat3.id, encryptValue(104), encryptValue(37.9), encryptValue(92), encryptValue(138), encryptValue(86), encryptValue(22), encryptValue('Warning'), encryptValue(JSON.stringify(['SpO2 Slightly Low (92%)'])), encryptValue('Repeat pulse oximetry in 15 mins.'), adminId, now, now);
    }

    const insEvent = db.prepare(`
      INSERT OR IGNORE INTO security_events (
        event_code, user_id, actor_identifier, ip_address, event_type, login_timestamp,
        failed_attempts, access_type, request_frequency, activity_status, risk_level, activity_description, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    insEvent.run('SEC-3001', adminId, 'USR-001', '10.24.10.5', 'Successful Login', now, 0, 'Web Portal', 12, 'Normal', 'Low Risk', 'Baseline administrator portal access.', now);
    insEvent.run('SEC-3002', null, 'EXT-PROBE', '185.220.101.44', 'Multiple Failed Logins', now, 6, 'Patient EHR Export API', 92, 'Suspicious', 'Critical Risk', 'External IP exceeded failed login and rate thresholds.', now);
    const ev2 = db.prepare('SELECT id FROM security_events WHERE event_code = ?').get('SEC-3002');
    if (ev2) {
      db.prepare(`INSERT OR IGNORE INTO alerts (alert_code, alert_type, event_id, source_code, source_label, parameter, recorded_value, severity, description, recommendation, alert_status, is_read, created_at) VALUES (?, 'Security Alert', ?, ?, ?, ?, ?, ?, ?, ?, 'Open', 0, ?)`)
        .run('ALT-S201', ev2.id, 'SEC-3002', 'EXT-PROBE (185.220.101.44)', 'Multiple Failed Logins', '92 req/min | 6 fails', 'Critical', 'Blocked external brute-force probe against EHR export endpoint.', 'Keep source IP blocked at WAF.', now);
    }
  }

  return {};
}

module.exports = { ensureProvisioned, getConfiguredInitialAdmins };
