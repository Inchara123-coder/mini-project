/**
 * MedShield AI — Real HTTP-Only Cookie + CSRF + RBAC Backend API Router (SQLite-backed)
 * Implements complete Restricted Registration, 4 Initial Admins, Invitation + Email OTP Onboarding,
 * Mandatory Login Email OTP, Session Revocation, Role-Based Access Control, and Immutable Audit Logs.
 */
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const ExcelJS = require('exceljs');
const {
  decryptFields,
  getDataEncryptionKey,
  encryptValue,
  decryptValue,
} = require('./cryptoData');
const {
  generateAuthenticationOptions,
  generateRegistrationOptions,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
} = require('@simplewebauthn/server');
const { generateTotpSecret, verifyTotpToken, totpUri } = require('./totp');
const { validatePdfBuffer } = require('./medicalReportSecurity');
const { evaluateReading: evaluateHealthReading } = require('../js/services/healthEngine');
const {
  generateOtpCode,
  generateSecureToken,
  hashOtp,
  hashPasswordArgon2,
  hashSha256,
  isLoopbackHost,
  isSecureRequest,
  maskEmail,
  parseCookies,
  sanitizeAuditDetails,
  validateStrongPassword,
  verifyOtpHash,
  verifyPasswordAndUpgrade,
} = require('./security');

const RESTRICTED_MSG = 'Registration is restricted. Contact your system administrator.';
const AUTH_COOKIE = 'medshield_session';
const CSRF_COOKIE = 'medshield_csrf';
const OTP_EXPIRY_SECONDS = 2 * 60;
const OTP_RESEND_COOLDOWN_SECONDS = 60;
const PATIENT_PHI_FIELDS = [
  'patient_name', 'age', 'gender', 'ward', 'attending_physician', 'contact_number', 'health_status',
];
const READING_PHI_FIELDS = [
  'heart_rate', 'body_temperature', 'spo2_level', 'systolic_bp', 'diastolic_bp',
  'respiratory_rate', 'overall_risk_level', 'anomalies_json', 'recommended_action',
];
const HEALTH_ALERT_PHI_FIELDS = [
  'source_label', 'parameter', 'recorded_value', 'severity', 'description',
  'recommendation', 'resolution_notes',
];
const MEDICAL_REPORT_FILE_MAGIC = Buffer.from('MSR1');

function encryptMedicalReportFile(pdfBuffer) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', getDataEncryptionKey(), iv);
  const ciphertext = Buffer.concat([cipher.update(pdfBuffer), cipher.final()]);
  return Buffer.concat([MEDICAL_REPORT_FILE_MAGIC, iv, ciphertext, cipher.getAuthTag()]);
}

function decryptMedicalReportFile(encryptedBuffer) {
  const headerLength = MEDICAL_REPORT_FILE_MAGIC.length + 12;
  const tagLength = 16;
  if (encryptedBuffer.length < headerLength + tagLength ||
      !encryptedBuffer.subarray(0, MEDICAL_REPORT_FILE_MAGIC.length).equals(MEDICAL_REPORT_FILE_MAGIC)) {
    throw new Error('Stored medical report is invalid or corrupted.');
  }
  const iv = encryptedBuffer.subarray(MEDICAL_REPORT_FILE_MAGIC.length, headerLength);
  const tag = encryptedBuffer.subarray(encryptedBuffer.length - tagLength);
  const ciphertext = encryptedBuffer.subarray(headerLength, encryptedBuffer.length - tagLength);
  const decipher = crypto.createDecipheriv('aes-256-gcm', getDataEncryptionKey(), iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(ciphertext), decipher.final()]);
}

async function readMedicalReportFile(filePath) {
  try {
    return decryptMedicalReportFile(await fs.promises.readFile(filePath));
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }

  const legacyPath = filePath.slice(0, -'.enc'.length) + '.pdf';
  let legacyPdf;
  try {
    legacyPdf = await fs.promises.readFile(legacyPath);
  } catch (error) {
    if (error.code === 'ENOENT') throw Object.assign(new Error('Medical report file is unavailable.'), { code: 'ENOENT' });
    throw error;
  }

  const encryptedFile = encryptMedicalReportFile(legacyPdf);
  try {
    await fs.promises.writeFile(filePath, encryptedFile, { flag: 'wx', mode: 0o600 });
  } catch (error) {
    if (error.code !== 'EEXIST') throw error;
    const savedPdf = decryptMedicalReportFile(await fs.promises.readFile(filePath));
    if (!savedPdf.equals(legacyPdf)) throw new Error('Stored medical report migration could not be verified.');
  }
  await fs.promises.unlink(legacyPath).catch((error) => {
    if (error.code !== 'ENOENT') throw error;
  });
  return legacyPdf;
}

const ROLE_LANDING = {
  Administrator: 'dashboard',
  Doctor: 'health-analysis',
  'Healthcare Staff': 'staff-portal',
  'Security Personnel': 'security-analysis',
  Auditor: 'security-logs',
};

function evaluateHealthVitals(reading, timestamp) {
  return evaluateHealthReading({
    heartRate: reading.heart_rate,
    temperature: reading.body_temperature,
    spo2: reading.spo2_level,
    systolicBP: reading.systolic_bp,
    diastolicBP: reading.diastolic_bp,
    respiratoryRate: reading.respiratory_rate,
    timestamp: timestamp,
  });
}

function csvEscape(value) {
  let text = value === null || value === undefined ? '' : String(value);
  if (/^[=+\-@]/.test(text)) text = "'" + text;
  return /[",\r\n]/.test(text) ? '"' + text.replace(/"/g, '""') + '"' : text;
}

function isIsoDate(value) {
  if (!value) return true;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  return new Date(value + 'T00:00:00Z').toISOString().slice(0, 10) === value;
}

function decryptPatient(row) {
  const patient = decryptFields(row, PATIENT_PHI_FIELDS);
  if (patient && patient.age !== null && patient.age !== undefined) patient.age = Number(patient.age);
  return patient;
}

function decryptReading(row) {
  const reading = decryptFields(row, READING_PHI_FIELDS);
  if (!reading) return reading;
  for (const field of ['heart_rate', 'spo2_level', 'systolic_bp', 'diastolic_bp', 'respiratory_rate']) {
    if (reading[field] !== null && reading[field] !== undefined) reading[field] = Number(reading[field]);
  }
  if (reading.body_temperature !== null && reading.body_temperature !== undefined) {
    reading.body_temperature = Number(reading.body_temperature);
  }
  reading.anomalies = JSON.parse(reading.anomalies_json || '[]');
  return reading;
}

function decryptAlert(row) {
  if (!row || row.alert_type !== 'Health Alert') return row;
  return decryptFields(row, HEALTH_ALERT_PHI_FIELDS);
}

function createApiHandler({ db, sendEmail, getFrontendUrl, medicalReportsDir, scanMedicalReport }) {
  const rateBuckets = new Map();
  const medicalReportColumns = new Set(
    db.prepare('PRAGMA table_info(patient_medical_reports)').all().map((column) => column.name)
  );
  const medicalReportIdColumn = medicalReportColumns.has('report_code') ? 'report_code' : 'id';
  const medicalReportUploaderColumn = medicalReportColumns.has('uploader_id') ? 'uploader_id' : 'uploaded_by_id';
  const medicalReportSizeColumn = medicalReportColumns.has('file_size') ? 'file_size' : 'file_size_bytes';

  function checkRateLimit(bucketKey, maxHits, windowMs) {
    const now = Date.now();
    const list = (rateBuckets.get(bucketKey) || []).filter((ts) => now - ts < windowMs);
    if (!list.length) rateBuckets.delete(bucketKey);
    if (list.length >= maxHits) {
      return false;
    }
    list.push(now);
    rateBuckets.set(bucketKey, list);
    if (rateBuckets.size > 5000) {
      for (const [key, timestamps] of rateBuckets.entries()) {
        if (!timestamps.some((timestamp) => now - timestamp < windowMs)) rateBuckets.delete(key);
      }
    }
    return true;
  }

  function getOtpResendCooldown(userId, purpose) {
    const lastOtp = db.prepare(
      'SELECT last_sent_at FROM otp_verifications WHERE user_id = ? AND purpose = ? ORDER BY id DESC LIMIT 1'
    ).get(userId, purpose);
    if (!lastOtp) return 0;
    const elapsedSeconds = (Date.now() - Date.parse(lastOtp.last_sent_at)) / 1000;
    return Math.max(0, Math.ceil(OTP_RESEND_COOLDOWN_SECONDS - elapsedSeconds));
  }

  function emailDeliveryFailure(res, err) {
    if (err && err.code === 'INVITATION_URL_CONFIGURATION') {
      return fail(res, 'Invitation links are not configured. Set FRONTEND_BASE_URL to the application URL before sending invitations.', 503);
    }
    if (err && err.code === 'SMTP_NOT_CONFIGURED') {
      return fail(res, 'Email delivery is not configured. Contact your system administrator.', 503);
    }
    return fail(res, 'Email delivery failed. Please try again later.', 503);
  }

  function getClientIp(req) {
    const xff = req.headers['x-forwarded-for'];
    const trustedProxyIp = String(process.env.TRUSTED_PROXY_IP || '').trim();
    if (xff && trustedProxyIp && req.socket && req.socket.remoteAddress === trustedProxyIp) {
      return String(xff).split(',')[0].trim();
    }
    return (req.socket && req.socket.remoteAddress) || '127.0.0.1';
  }

  function logDeniedPatientAccess(auth, req) {
    const ipAddress = getClientIp(req);
    recordSecurityEvent({
      userId: auth.user.id,
      actorIdentifier: auth.user.user_code,
      ipAddress,
      eventType: 'Unauthorized Patient Access',
      accessType: 'Clinical API',
      suspicious: true,
      riskLevel: 'Medium Risk',
      description: 'Access to an unavailable patient resource or a role-restricted clinical resource was denied.',
    });
    writeAudit({
      action: 'Patient Access Denied',
      moduleName: 'RBAC',
      recordId: 'patient resource',
      user: auth.user,
      ipAddress,
      status: 'Failed',
      details: { method: req.method },
    });
  }

  function canAccessPatient(auth, patientId, req) {
    const permitted = ['Administrator', 'Doctor', 'Healthcare Staff'].includes(auth.user.role_name);
    if (!permitted && req) logDeniedPatientAccess(auth, req);
    return permitted;
  }

  function recordFailedMfa(user, ipAddress, description) {
    const failedAttempts = user.failed_login_attempts + 1;
    const maximum = Math.max(1, Number(process.env.MAX_FAILED_LOGIN_ATTEMPTS || 5));
    const lockoutMinutes = Math.max(1, Number(process.env.LOGIN_LOCKOUT_MINUTES || 15));
    const lockedUntil = failedAttempts >= maximum
      ? new Date(Date.now() + lockoutMinutes * 60 * 1000).toISOString()
      : null;
    db.prepare('UPDATE users SET failed_login_attempts = ?, locked_until = ?, updated_at = ? WHERE id = ?')
      .run(failedAttempts, lockedUntil, new Date().toISOString(), user.id);
    recordSecurityEvent({
      userId: user.id,
      actorIdentifier: user.user_code,
      ipAddress,
      eventType: lockedUntil ? 'Repeated MFA Failures' : 'Failed MFA Verification',
      failedAttempts,
      suspicious: Boolean(lockedUntil) || failedAttempts >= 3,
      riskLevel: lockedUntil ? 'Critical Risk' : 'Medium Risk',
      description: lockedUntil ? `Account locked after repeated additional-factor failures.` : description,
      createAlert: Boolean(lockedUntil),
      alertSeverity: lockedUntil ? 'Critical' : 'Warning',
    });
  }

  function sendJson(res, statusCode, payload, extraHeaders = {}) {
    res.writeHead(statusCode, {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      'X-Frame-Options': 'DENY',
      ...extraHeaders,
    });
    res.end(JSON.stringify(payload));
  }

  function ok(res, message, data = {}, statusCode = 200, extraHeaders = {}) {
    return sendJson(res, statusCode, { success: true, message, data }, extraHeaders);
  }

  function fail(res, message, statusCode = 400, errors = null, extraHeaders = {}) {
    const body = { success: false, message };
    if (errors) body.errors = errors;
    return sendJson(res, statusCode, body, extraHeaders);
  }

  function rejectMedicalReportUpload(auth, req, res, statusCode, message, reason) {
    writeAudit({
      action: 'Medical Report Upload Rejected',
      moduleName: 'Patient Medical Reports',
      user: auth ? auth.user : null,
      actorIdentifier: auth ? auth.user.user_code : 'UNAUTHENTICATED',
      ipAddress: getClientIp(req),
      status: statusCode === 403 ? 'Forbidden' : 'Failed',
      details: { reason, http_status: statusCode },
    });
    if (res.headersSent) return;
    return fail(res, message, statusCode);
  }

  function setAuthCookies(req, sessionToken, csrfToken) {
    const isHttps = isSecureRequest(req);
    const secFlag = isHttps ? '; Secure' : '';
    const maxAge = 8 * 3600;
    return [
      `${AUTH_COOKIE}=${encodeURIComponent(sessionToken)}; HttpOnly; Path=/; SameSite=Lax; Max-Age=${maxAge}${secFlag}`,
      `${CSRF_COOKIE}=${encodeURIComponent(csrfToken)}; Path=/; SameSite=Lax; Max-Age=${maxAge}${secFlag}`,
    ];
  }

  function clearAuthCookies() {
    return [
      `${AUTH_COOKIE}=; HttpOnly; Path=/; SameSite=Lax; Max-Age=0`,
      `${CSRF_COOKIE}=; Path=/; SameSite=Lax; Max-Age=0`,
    ];
  }

  function formatUser(row) {
    if (!row) return null;
    const latestInv = db
      .prepare('SELECT id, status, expires_at FROM user_invitations WHERE user_id = ? ORDER BY id DESC LIMIT 1')
      .get(row.id);
    if (latestInv && latestInv.status === 'Pending' && Date.parse(latestInv.expires_at) <= Date.now()) {
      db.prepare("UPDATE user_invitations SET status = 'Expired', is_used = 1 WHERE id = ? AND status = 'Pending' AND is_used = 0")
        .run(latestInv.id);
      latestInv.status = 'Expired';
    }
    return {
      id: row.id,
      user_code: row.user_code,
      username: row.username,
      email: row.email,
      full_name: row.full_name,
      role: row.role_name,
      department: row.department,
      account_status: row.account_status,
      status: row.account_status,
      is_active: row.account_status === 'Active',
      email_verified: Boolean(row.email_verified),
      invitation_status: latestInv ? latestInv.status : (row.email_verified ? 'Provisioned' : 'None'),
      invitation_expires_at: latestInv ? latestInv.expires_at : null,
      avatar_color: row.avatar_color,
      two_factor_enabled: Boolean(row.two_factor_enabled),
      notify_health_alerts: Boolean(row.notify_health_alerts),
      notify_security_alerts: Boolean(row.notify_security_alerts),
      notify_critical_banner: Boolean(row.notify_critical_banner),
      assigned_patient_count: Number(row.assigned_patient_count || 0),
      last_login: row.last_login,
      deactivated_at: row.deactivated_at,
      created_at: row.created_at,
      role_redirect: ROLE_LANDING[row.role_name] || 'dashboard',
    };
  }

  function writeAudit({ action, moduleName, recordId = '', user = null, actorIdentifier = '', ipAddress = '127.0.0.1', status = 'Success', description = '', details = {} }) {
    const logId = 'AUD-' + crypto.randomBytes(4).toString('hex').toUpperCase();
    const actor = actorIdentifier || (user ? `${user.full_name} (${user.role_name})` : 'System');
    const now = new Date().toISOString();
    const cleanDetails = sanitizeAuditDetails(details);
    db.prepare(`
      INSERT INTO audit_logs (log_id, user_id, actor_identifier, action, module_name, record_id, ip_address, description, status, details_json, timestamp)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      logId,
      user ? user.id : null,
      actor.slice(0, 120),
      action.slice(0, 120),
      moduleName.slice(0, 64),
      String(recordId).slice(0, 64),
      ipAddress,
      description || `${action} on ${moduleName} (${recordId})`.trim(),
      status.slice(0, 32),
      JSON.stringify(cleanDetails),
      now
    );
  }

  function recordSecurityEvent({ userId = null, actorIdentifier = 'UNKNOWN', ipAddress = '127.0.0.1', eventType, failedAttempts = 0, accessType = 'Auth Gateway', requestFrequency = 12, suspicious = false, riskLevel = 'Low Risk', description = '', createAlert = false, alertSeverity = 'Warning' }) {
    const now = new Date().toISOString();
    const eventCode = 'SEC-' + (3100 + db.prepare('SELECT COUNT(*) AS c FROM security_events').get().c + 1) + '-' + crypto.randomBytes(2).toString('hex').toUpperCase();
    const info = db.prepare(`
      INSERT INTO security_events (event_code, user_id, actor_identifier, ip_address, event_type, login_timestamp, failed_attempts, access_type, request_frequency, activity_status, risk_level, activity_description, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      eventCode,
      userId,
      actorIdentifier,
      ipAddress,
      eventType,
      now,
      failedAttempts,
      accessType,
      requestFrequency,
      suspicious ? 'Suspicious' : 'Normal',
      riskLevel,
      description,
      now
    );
    if (createAlert) {
      const alertCode = 'ALT-S' + crypto.randomBytes(3).toString('hex').toUpperCase();
      db.prepare(`
        INSERT INTO alerts (alert_code, alert_type, event_id, source_code, source_label, parameter, recorded_value, severity, description, recommendation, alert_status, is_read, created_at)
        VALUES (?, 'Security Alert', ?, ?, ?, ?, ?, ?, ?, ?, 'Open', 0, ?)
      `).run(
        alertCode,
        info.lastInsertRowid,
        eventCode,
        `${actorIdentifier} (${ipAddress})`,
        eventType,
        `${failedAttempts} fails | ${requestFrequency} req/min`,
        alertSeverity,
        description,
        'Investigate source IP and review account session history.',
        now
      );
    }
  }

  function revokeUserSessions(userId, nextStatus = 'Revoked') {
    const now = new Date().toISOString();
    const res = db
      .prepare("UPDATE user_sessions SET session_status = ?, logout_time = ? WHERE user_id = ? AND session_status = 'Active'")
      .run(nextStatus, now, userId);
    return res.changes;
  }

  function authenticateRequest(req, res, { requireCsrf = true } = {}) {
    const cookies = parseCookies(req.headers.cookie);
    const sessionToken = cookies[AUTH_COOKIE];
    if (!sessionToken) {
      fail(res, 'Authentication required. Please sign in.', 401);
      return null;
    }

    const sessionHash = hashSha256(sessionToken);
    const session = db.prepare('SELECT * FROM user_sessions WHERE session_identifier_hash = ?').get(sessionHash);
    if (!session || session.session_status !== 'Active') {
      fail(res, 'Session has been revoked or closed. Please sign in again.', 401);
      return null;
    }

    if (Date.now() > Date.parse(session.expires_at)) {
      db.prepare("UPDATE user_sessions SET session_status = 'Expired' WHERE id = ?").run(session.id);
      fail(res, 'Session expired. Please sign in again.', 401);
      return null;
    }
    const idleMinutes = Math.max(1, Number(process.env.SESSION_IDLE_TIMEOUT_MINUTES || 30));
    const lastActivity = Date.parse(session.last_activity);
    if (!Number.isFinite(lastActivity) || Date.now() - lastActivity > idleMinutes * 60 * 1000) {
      db.prepare("UPDATE user_sessions SET session_status = 'Expired' WHERE id = ?").run(session.id);
      fail(res, 'Session expired due to inactivity. Please sign in again.', 401, null, { 'Set-Cookie': clearAuthCookies() });
      return null;
    }

    if (requireCsrf && !['GET', 'HEAD', 'OPTIONS'].includes(req.method)) {
      const headerCsrf = String(req.headers['x-csrftoken'] || req.headers['x-csrf-token'] || '');
      const cookieCsrf = String(cookies[CSRF_COOKIE] || '');
      if (!headerCsrf || headerCsrf !== session.csrf_token || (cookieCsrf && headerCsrf !== cookieCsrf)) {
        fail(res, 'CSRF verification failed.', 403);
        return null;
      }
    }

    const user = db
      .prepare('SELECT u.*, r.role_name FROM users u JOIN roles r ON r.id = u.role_id WHERE u.id = ?')
      .get(session.user_id);

    if (!user || user.account_status !== 'Active') {
      revokeUserSessions(session.user_id, 'Revoked');
      fail(res, 'Account is deactivated. Contact your system administrator.', 401);
      return null;
    }

    db.prepare('UPDATE user_sessions SET last_activity = ? WHERE id = ?').run(new Date().toISOString(), session.id);
    return { user, session };
  }

  function requireRecentReauth(auth, res) {
    const reauthMinutes = Math.max(1, Number(process.env.REAUTH_WINDOW_MINUTES || 5));
    const lastReauth = Date.parse(auth.session.last_reauth_at || '');
    if (!Number.isFinite(lastReauth) || Date.now() - lastReauth > reauthMinutes * 60 * 1000) {
      fail(res, 'Reauthentication required before this sensitive action.', 428, { reauthentication_required: true });
      return false;
    }
    return true;
  }

  function establishAuthenticatedSession(req, res, user, authMethod) {
    const rawSessionToken = generateSecureToken(32);
    const csrfToken = generateSecureToken(24);
    const now = new Date();
    const nowIso = now.toISOString();
    const expiresAt = new Date(now.getTime() + 8 * 3600 * 1000).toISOString();
    const ua = String(req.headers['user-agent'] || '').slice(0, 250);
    db.prepare(`
      INSERT INTO user_sessions (
        user_id, session_identifier_hash, csrf_token, ip_address, user_agent,
        auth_method, login_time, last_activity, expires_at, last_reauth_at, session_status
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'Active')
    `).run(user.id, hashSha256(rawSessionToken), csrfToken, getClientIp(req), ua, authMethod,
      nowIso, nowIso, expiresAt, nowIso);
    db.prepare('UPDATE users SET last_login = ?, failed_login_attempts = 0, locked_until = NULL, updated_at = ? WHERE id = ?')
      .run(nowIso, nowIso, user.id);
    recordSecurityEvent({
      userId: user.id,
      actorIdentifier: user.user_code,
      ipAddress: getClientIp(req),
      eventType: 'Successful Login',
      failedAttempts: 0,
      accessType: 'Web Portal',
      riskLevel: 'Low Risk',
      description: `Multi-factor verified login for ${user.user_code} (${user.role_name}).`,
    });
    writeAudit({ action: 'User Logged In (MFA Verified)', moduleName: 'Authentication', recordId: user.user_code, user, ipAddress: getClientIp(req) });
    const freshUser = db.prepare('SELECT u.*, r.role_name FROM users u JOIN roles r ON r.id = u.role_id WHERE u.id = ?').get(user.id);
    const userData = formatUser(freshUser);
    return ok(res, 'Authentication verified successfully.', {
      user: userData,
      role_redirect: userData.role_redirect,
      csrf_token: csrfToken,
    }, 200, { 'Set-Cookie': setAuthCookies(req, rawSessionToken, csrfToken) });
  }

  function requireRoles(auth, res, allowedRoles, auditAction, req) {
    if (!allowedRoles.includes(auth.user.role_name)) {
      writeAudit({
        action: 'Unauthorized Access Denied',
        moduleName: 'RBAC',
        recordId: auditAction,
        user: auth.user,
        ipAddress: getClientIp(req),
        status: 'Forbidden',
        details: { role: auth.user.role_name, endpoint: req.url },
      });
      fail(res, 'Access denied. Insufficient role permissions.', 403);
      return false;
    }
    return true;
  }

  async function issueAndSendOtp(user, purpose, ipAddress) {
    db.prepare('UPDATE otp_verifications SET is_used = 1 WHERE user_id = ? AND purpose = ? AND is_used = 0').run(user.id, purpose);
    const rawOtp = generateOtpCode();
    const salt = crypto.randomBytes(12).toString('hex');
    const challengeId = 'OTP-' + crypto.randomBytes(5).toString('hex').toUpperCase();
    const now = new Date();
    const createdAt = now.toISOString();
    const expiresAt = new Date(now.getTime() + OTP_EXPIRY_SECONDS * 1000).toISOString();

    db.prepare(`
      INSERT INTO otp_verifications (challenge_id, user_id, otp_salt, otp_hash, purpose, expires_at, attempts, max_attempts, is_used, last_sent_at, ip_address, created_at)
      VALUES (?, ?, ?, ?, ?, ?, 0, 3, 0, ?, ?, ?)
    `).run(challengeId, user.id, salt, hashOtp(salt, rawOtp), purpose, expiresAt, createdAt, ipAddress, createdAt);

    const purposeLabel = purpose === 'invitation'
      ? 'Email Verification & Account Activation'
      : (purpose === 'password_reset' ? 'Password Reset Verification' : 'Login Verification');

    try {
      await sendEmail({
        to: user.email,
        subject: `MedShield AI — Your 6-Digit ${purposeLabel} Code`,
        text: `Hello ${user.full_name},\n\nYour 6-digit verification code for ${purposeLabel} is: ${rawOtp}\nThis code expires in 2 minutes and is strictly single-use.\n\n— MedShield AI Security Operations`,
        html: `<div style="font-family:Arial,sans-serif;max-width:520px;margin:auto;padding:24px;border:1px solid #e2e8f0;border-radius:12px;"><h2 style="color:#142D4E;margin-top:0;">MedShield AI Verification</h2><p>Hello <strong>${user.full_name}</strong>,</p><p>Your single-use verification code for <strong>${purposeLabel}</strong> is:</p><div style="font-size:32px;font-weight:800;letter-spacing:8px;color:#2878C7;background:#F4F7FB;padding:16px;text-align:center;border-radius:8px;margin:20px 0;">${rawOtp}</div><p style="color:#64748B;font-size:13px;">Expires in 2 minutes. Never share this code.</p></div>`,
      });
    } catch (err) {
      db.prepare('UPDATE otp_verifications SET is_used = 1 WHERE challenge_id = ?').run(challengeId);
      throw err;
    }

    return { challengeId, createdAt, expiresAt, expiresInSeconds: OTP_EXPIRY_SECONDS };
  }

  function otpResponseData(issued) {
    const serverTime = new Date();
    return {
      challenge_id: issued.challengeId,
      expires_at: issued.expiresAt,
      server_time: serverTime.toISOString(),
      expires_in_seconds: Math.max(0, Math.ceil((Date.parse(issued.expiresAt) - serverTime.getTime()) / 1000)),
    };
  }

  function verifyOtpRecord(challengeId, rawOtp, purpose, expectedUserId = null) {
    const row = db
      .prepare('SELECT * FROM otp_verifications WHERE challenge_id = ? AND purpose = ?')
      .get(challengeId, purpose);
    if (!row || (expectedUserId && row.user_id !== expectedUserId)) {
      return { ok: false, message: 'Invalid or unknown verification challenge.' };
    }
    if (row.is_used || row.verified_at) {
      return { ok: false, message: 'This OTP has already been used or invalidated.' };
    }
    if (Date.now() >= Date.parse(row.expires_at)) {
      db.prepare('UPDATE otp_verifications SET is_used = 1 WHERE id = ?').run(row.id);
      return { ok: false, message: 'OTP expired. Please request a new OTP.' };
    }
    if (row.attempts >= row.max_attempts) {
      db.prepare('UPDATE otp_verifications SET is_used = 1 WHERE id = ?').run(row.id);
      return { ok: false, message: 'Maximum OTP verification attempts exceeded.' };
    }

    if (!verifyOtpHash(row.otp_salt, String(rawOtp || '').trim(), row.otp_hash)) {
      const nextAttempts = row.attempts + 1;
      const exhausted = nextAttempts >= row.max_attempts ? 1 : 0;
      db.prepare('UPDATE otp_verifications SET attempts = ?, is_used = ? WHERE id = ?').run(nextAttempts, exhausted, row.id);
      return { ok: false, message: 'Invalid 6-digit OTP code.' };
    }

    db.prepare('UPDATE otp_verifications SET is_used = 1, verified_at = ? WHERE id = ?').run(new Date().toISOString(), row.id);
    return { ok: true, row };
  }

  function validateInvitation(rawToken) {
    if (!rawToken) return { ok: false, message: 'Invitation token is required.' };
    const inv = db
      .prepare(`
        SELECT i.*, u.full_name, u.user_code, u.department, u.account_status,
          u.email AS account_email, u.role_id AS account_role_id, u.email_verified,
          r.role_name
        FROM user_invitations i
        JOIN users u ON u.id = i.user_id
        JOIN roles r ON r.id = i.role_id
        WHERE i.token_hash = ?
      `)
      .get(hashSha256(rawToken));
    if (!inv) return { ok: false, message: 'Invalid invitation link.' };
    if (inv.is_used || inv.status === 'Accepted') return { ok: false, message: 'This invitation link has already been used.' };
    if (inv.status === 'Revoked' || inv.account_status === 'Inactive') return { ok: false, message: 'This invitation has been revoked.' };
    if (Date.now() > Date.parse(inv.expires_at) || inv.status === 'Expired') {
      db.prepare("UPDATE user_invitations SET status = 'Expired', is_used = 1 WHERE id = ?").run(inv.id);
      return { ok: false, message: 'This invitation link has expired. Contact an administrator.' };
    }
    if (inv.account_status !== 'Pending' || inv.email_verified) {
      return { ok: false, message: 'This invitation is no longer available.' };
    }
    if (inv.email.toLowerCase() !== inv.account_email.toLowerCase() || inv.role_id !== inv.account_role_id) {
      return { ok: false, message: 'Invitation details changed. Contact an administrator for a new invitation.' };
    }
    if (!['Doctor', 'Healthcare Staff', 'Security Personnel', 'Auditor'].includes(inv.role_name)) {
      return { ok: false, message: 'This invitation does not authorize an eligible account role.' };
    }
    return { ok: true, inv };
  }

  function invitationEmailMatches(invitation, submittedEmail) {
    const email = String(submittedEmail || '').trim().toLowerCase();
    return email !== '' && email === String(invitation.email || '').trim().toLowerCase();
  }

  function getInvitationBaseUrl() {
    const configuredUrl = String(
      typeof getFrontendUrl === 'function'
        ? getFrontendUrl() || ''
        : process.env.FRONTEND_BASE_URL || ''
    ).trim();
    const backendHost = process.env.HOST || '127.0.0.1';
    const productionDeployment = process.env.NODE_ENV === 'production' || !isLoopbackHost(backendHost);
    if (!configuredUrl) {
      const error = new Error('FRONTEND_BASE_URL must be configured for invitation delivery.');
      error.code = 'INVITATION_URL_CONFIGURATION';
      throw error;
    }

    let url;
    try {
      url = new URL(configuredUrl);
    } catch (cause) {
      const error = new Error('FRONTEND_BASE_URL must be a valid absolute URL.');
      error.code = 'INVITATION_URL_CONFIGURATION';
      throw error;
    }
    const hostname = url.hostname.toLowerCase().replace(/^\[|\]$/g, '');
    const isLoopbackUrl = isLoopbackHost(hostname) || /^127\./.test(hostname);
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password ||
        url.pathname !== '/' || url.search || url.hash) {
      const error = new Error('FRONTEND_BASE_URL must be an application origin without credentials, path, query, or fragment.');
      error.code = 'INVITATION_URL_CONFIGURATION';
      throw error;
    }
    if (isLoopbackUrl && productionDeployment) {
      const error = new Error('FRONTEND_BASE_URL must not point to localhost in a production deployment.');
      error.code = 'INVITATION_URL_CONFIGURATION';
      throw error;
    }
    if (!isLoopbackUrl && url.protocol !== 'https:') {
      const error = new Error('FRONTEND_BASE_URL must use HTTPS for non-local hosts.');
      error.code = 'INVITATION_URL_CONFIGURATION';
      throw error;
    }
    return url.origin;
  }

  async function issueInvitationEmail(userRow, roleRow, invitedByUser, { resend = false } = {}) {
    const baseUrl = getInvitationBaseUrl();
    db.prepare("UPDATE user_invitations SET status = 'Revoked', is_used = 1 WHERE user_id = ? AND is_used = 0 AND status = 'Pending'").run(userRow.id);
    const rawToken = generateSecureToken(32);
    const invCode = 'INV-' + crypto.randomBytes(4).toString('hex').toUpperCase();
    const expiryHours = Number(process.env.INVITATION_EXPIRY_HOURS || 48);
    const now = new Date();
    const expiresAt = new Date(now.getTime() + expiryHours * 3600 * 1000).toISOString();
    const countRow = db.prepare('SELECT COUNT(*) AS c FROM user_invitations WHERE user_id = ?').get(userRow.id);
    const resendCount = resend ? countRow.c : 0;

    db.prepare(`
      INSERT INTO user_invitations (invitation_code, user_id, email, role_id, invited_by_id, token_hash, status, expires_at, is_used, resend_count, last_sent_at, created_at)
      VALUES (?, ?, ?, ?, ?, ?, 'Pending', ?, 0, ?, ?, ?)
    `).run(invCode, userRow.id, userRow.email, roleRow.id, invitedByUser.id, hashSha256(rawToken), expiresAt, resendCount, now.toISOString(), now.toISOString());

    const activationUrl = `${baseUrl}/#accept-invitation?token=${encodeURIComponent(rawToken)}`;

    try {
      await sendEmail({
        to: userRow.email,
        subject: 'MedShield AI — Authorized Account Invitation',
        text: `Hello ${userRow.full_name},\n\nYou have been invited by an Administrator to access MedShield AI as: ${roleRow.role_name}.\n\nActivate your account using this single-use link (expires in ${expiryHours} hours):\n${activationUrl}\n\nYou will verify your email with a 6-digit OTP and create your password.\n\n— MedShield AI Administration`,
        html: `<div style="font-family:Arial,sans-serif;max-width:560px;margin:auto;padding:24px;border:1px solid #e2e8f0;border-radius:12px;"><h2 style="color:#142D4E;margin-top:0;">MedShield AI Authorized Invitation</h2><p>Hello <strong>${userRow.full_name}</strong>,</p><p>An administrator has provisioned access for you with the role <strong>${roleRow.role_name}</strong>.</p><p>Click the button below to verify your email via OTP and set your password:</p><p style="margin:24px 0;"><a href="${activationUrl}" style="background:#2878C7;color:#fff;padding:12px 20px;border-radius:8px;text-decoration:none;font-weight:bold;">Verify Email &amp; Activate Account</a></p><p style="font-size:12px;color:#64748B;">Or copy this link: ${activationUrl}</p><p style="font-size:12px;color:#64748B;">This invitation is single-use and expires in ${expiryHours} hours.</p></div>`,
      });
    } catch (error) {
      db.prepare("UPDATE user_invitations SET status = 'Revoked', is_used = 1 WHERE invitation_code = ? AND status = 'Pending'")
        .run(invCode);
      throw error;
    }

    return { invitationCode: invCode, expiresAt };
  }

  return async function handleApi(req, res, urlObj, readJsonBody, readPdfBody) {
    const pathname = urlObj.pathname;
    const ip = getClientIp(req);
    const apiLimit = Math.max(60, Number(process.env.API_MAX_REQUESTS_PER_MINUTE || 300));
    if (!checkRateLimit(`api:${ip}`, apiLimit, 60000)) {
      recordSecurityEvent({
        actorIdentifier: 'API-RATE-LIMIT',
        ipAddress: ip,
        eventType: 'Suspicious API Request Volume',
        failedAttempts: 1,
        suspicious: true,
        riskLevel: 'High Risk',
        description: 'API request rate exceeded the configured per-IP limit.',
        createAlert: true,
        alertSeverity: 'Warning',
      });
      return fail(res, 'Request rate limit exceeded. Please try again later.', 429);
    }

    // 1. CSRF bootstrap
    if (req.method === 'GET' && pathname === '/api/auth/csrf/') {
      const csrf = generateSecureToken(24);
      const isHttps = isSecureRequest(req);
      return ok(res, 'CSRF token issued.', { csrf_token: csrf }, 200, {
        'Set-Cookie': `${CSRF_COOKIE}=${encodeURIComponent(csrf)}; Path=/; SameSite=Lax; Max-Age=28800${isHttps ? '; Secure' : ''}`,
      });
    }

    // 2. Public Registration Strictly Disabled
    if (pathname === '/api/auth/register/' || pathname === '/api/auth/register') {
      let attemptedEmail = 'anonymous';
      if (req.method === 'POST') {
        const body = await readJsonBody(req).catch(() => ({}));
        attemptedEmail = String(body.email || 'anonymous').slice(0, 64);
      }
      writeAudit({
        action: 'Public Registration Blocked',
        moduleName: 'Authentication',
        recordId: attemptedEmail,
        ipAddress: ip,
        status: 'Blocked',
        details: { attempted_email: attemptedEmail },
      });
      recordSecurityEvent({
        actorIdentifier: 'RESTRICTED-REG',
        ipAddress: ip,
        eventType: 'Unauthorized Access',
        failedAttempts: 1,
        accessType: 'Public Signup Endpoint',
        suspicious: true,
        riskLevel: 'Medium Risk',
        description: `Blocked unauthorized registration request for ${attemptedEmail}.`,
        createAlert: true,
        alertSeverity: 'Warning',
      });
      return fail(res, RESTRICTED_MSG, 403, { registration_restricted: true });
    }

    // 3. Invitation Validation & Email OTP Activation
    if (req.method === 'GET' && pathname === '/api/auth/invitation/') {
      const token = (urlObj.searchParams.get('token') || '').trim();
      const check = validateInvitation(token);
      if (!check.ok) return fail(res, check.message, 400);
      return ok(res, 'Valid invitation found.', {
        invitation_code: check.inv.invitation_code,
        full_name: check.inv.full_name,
        email: check.inv.email,
        role: check.inv.role_name,
        department: check.inv.department,
        status: check.inv.status,
        expires_at: check.inv.expires_at,
      });
    }

    if (req.method === 'POST' && pathname === '/api/auth/invitation/send-otp/') {
      if (!checkRateLimit(`inv_otp:${ip}`, 20, 60000)) {
        return fail(res, 'Too many OTP requests. Please try again shortly.', 429);
      }
      const body = await readJsonBody(req);
      const check = validateInvitation(String(body.token || '').trim());
      if (!check.ok) return fail(res, check.message, 400);
      if (!invitationEmailMatches(check.inv, body.email)) {
        return fail(res, 'Enter the email address used for this invitation.', 400);
      }
      const user = db.prepare('SELECT u.*, r.role_name FROM users u JOIN roles r ON r.id = u.role_id WHERE u.id = ?').get(check.inv.user_id);

      const cooldown = getOtpResendCooldown(user.id, 'invitation');
      if (cooldown > 0) return fail(res, `Please wait ${cooldown}s before requesting another OTP.`, 429);

      try {
        const issued = await issueAndSendOtp(user, 'invitation', ip);
        writeAudit({ action: 'Invitation Email OTP Sent', moduleName: 'User Management', recordId: user.user_code, user, ipAddress: ip });
        return ok(res, 'A 6-digit verification OTP has been sent to your registered email.', {
          ...otpResponseData(issued),
          email_hint: maskEmail(user.email),
        });
      } catch (err) {
        return emailDeliveryFailure(res, err);
      }
    }

    if (req.method === 'POST' && pathname === '/api/auth/invitation/accept/') {
      const body = await readJsonBody(req);
      const token = String(body.token || '').trim();
      const challengeId = String(body.challenge_id || '').trim();
      const otp = String(body.otp || '').trim();
      const password = String(body.password || '');
      const confirmPassword = String(body.confirm_password || '');

      const check = validateInvitation(token);
      if (!check.ok) return fail(res, check.message, 400);
      if (!invitationEmailMatches(check.inv, body.email)) {
        return fail(res, 'Enter the email address used for this invitation.', 400);
      }

      if (password !== confirmPassword) {
        return fail(res, 'Password confirmation does not match.', 400);
      }
      const pwCheck = validateStrongPassword(password);
      if (!pwCheck.ok) return fail(res, pwCheck.message, 400);

      const otpCheck = verifyOtpRecord(challengeId, otp, 'invitation', check.inv.user_id);
      if (!otpCheck.ok) {
        writeAudit({ action: 'Invitation OTP Failed', moduleName: 'Authentication', recordId: check.inv.user_code, ipAddress: ip, status: 'Failed' });
        return fail(res, otpCheck.message, 400);
      }

      const now = new Date().toISOString();
      const pwHash = await hashPasswordArgon2(password);
      db.exec('BEGIN IMMEDIATE');
      try {
        const accepted = db.prepare(`
          UPDATE user_invitations SET status = 'Accepted', is_used = 1, accepted_at = ?
          WHERE id = ? AND token_hash = ? AND status = 'Pending' AND is_used = 0 AND expires_at > ?
        `).run(now, check.inv.id, hashSha256(token), now);
        const activated = accepted.changes === 1
          ? db.prepare(`
              UPDATE users SET password_hash = ?, account_status = 'Active', email_verified = 1,
                failed_login_attempts = 0, locked_until = NULL, updated_at = ?
              WHERE id = ? AND account_status = 'Pending' AND email_verified = 0 AND role_id = ?
            `).run(pwHash, now, check.inv.user_id, check.inv.role_id)
          : { changes: 0 };
        if (accepted.changes !== 1 || activated.changes !== 1) {
          db.exec('ROLLBACK');
          return fail(res, 'This invitation is no longer valid. Request a new invitation from an administrator.', 400);
        }
        db.prepare("UPDATE user_invitations SET status = 'Revoked', is_used = 1 WHERE user_id = ? AND id != ? AND is_used = 0")
          .run(check.inv.user_id, check.inv.id);
        db.exec('COMMIT');
      } catch (error) {
        db.exec('ROLLBACK');
        throw error;
      }

      const activatedUser = db.prepare('SELECT u.*, r.role_name FROM users u JOIN roles r ON r.id = u.role_id WHERE u.id = ?').get(check.inv.user_id);
      writeAudit({
        action: 'Invitation Accepted & Account Activated',
        moduleName: 'User Management',
        recordId: activatedUser.user_code,
        user: activatedUser,
        ipAddress: ip,
        details: { role: activatedUser.role_name, invitation_code: check.inv.invitation_code },
      });
      return ok(res, 'Email verified and account activated successfully. You may now sign in.', { user: formatUser(activatedUser) });
    }

    // 4. Login Step 1 -> Verify Email + Password + Active -> Send Real Email OTP
    if (req.method === 'POST' && pathname === '/api/auth/login/') {
      if (!checkRateLimit(`login:${ip}`, Math.max(1, Number(process.env.LOGIN_RATE_LIMIT_PER_MINUTE || 30)), 60000)) {
        return fail(res, 'Too many login requests from this IP. Please try again later.', 429);
      }
      const body = await readJsonBody(req);
      const ident = String(body.email || body.identifier || body.username || '').trim().toLowerCase();
      const password = String(body.password || '');
      if (!ident || !password) return fail(res, 'Email and password are required.', 400);

      const user = db
        .prepare('SELECT u.*, r.role_name FROM users u JOIN roles r ON r.id = u.role_id WHERE LOWER(u.email) = ? OR LOWER(u.username) = ?')
        .get(ident, ident);

      if (user && user.locked_until && Date.now() < Date.parse(user.locked_until)) {
        const rem = Math.ceil((Date.parse(user.locked_until) - Date.now()) / 1000);
        return fail(res, `Account temporarily locked due to repeated failed attempts. Try again in ${rem}s.`, 423, { lockout_seconds: rem });
      }

      const passwordCheck = user
        ? await verifyPasswordAndUpgrade(password, user.password_hash)
        : { valid: false, upgradedHash: null };
      if (!user || !passwordCheck.valid) {
        if (user) {
          const fails = user.failed_login_attempts + 1;
          const maxFails = Number(process.env.MAX_FAILED_LOGIN_ATTEMPTS || 5);
          const lockoutMinutes = Math.max(1, Number(process.env.LOGIN_LOCKOUT_MINUTES || 15));
          const lockedUntil = fails >= maxFails ? new Date(Date.now() + lockoutMinutes * 60 * 1000).toISOString() : null;
          db.prepare('UPDATE users SET failed_login_attempts = ?, locked_until = ?, updated_at = ? WHERE id = ?')
            .run(fails, lockedUntil, new Date().toISOString(), user.id);
          recordSecurityEvent({
            userId: user.id,
            actorIdentifier: user.user_code,
            ipAddress: ip,
            eventType: lockedUntil ? 'Multiple Failed Logins' : 'Failed Login',
            failedAttempts: fails,
            suspicious: Boolean(lockedUntil),
            riskLevel: lockedUntil ? 'Critical Risk' : 'Medium Risk',
            description: lockedUntil ? `Account locked after ${fails} failed logins.` : `Invalid password attempt (${fails}/${maxFails}).`,
            createAlert: Boolean(lockedUntil),
            alertSeverity: lockedUntil ? 'Critical' : 'Warning',
          });
        } else {
          recordSecurityEvent({
            actorIdentifier: ident.slice(0, 32),
            ipAddress: ip,
            eventType: 'Failed Login',
            failedAttempts: 1,
            suspicious: true,
            riskLevel: 'Medium Risk',
            description: `Unauthorized email login attempt for '${ident.slice(0, 48)}'.`,
          });
        }
        writeAudit({ action: 'Login Failed', moduleName: 'Authentication', recordId: ident.slice(0, 64), ipAddress: ip, status: 'Failed' });
        return fail(res, 'Invalid email or password.', 401);
      }

      if (passwordCheck.upgradedHash) {
        db.prepare('UPDATE users SET password_hash = ?, updated_at = ? WHERE id = ?')
          .run(passwordCheck.upgradedHash, new Date().toISOString(), user.id);
      }

      if (user.account_status === 'Pending') {
        writeAudit({ action: 'Pending Account Login Blocked', moduleName: 'Authentication', recordId: user.user_code, user, ipAddress: ip, status: 'Blocked' });
        return fail(res, 'Account is pending invitation verification. Complete email verification using your invitation link.', 403);
      }

      if (user.account_status !== 'Active') {
        writeAudit({ action: 'Deactivated Account Login Blocked', moduleName: 'Authentication', recordId: user.user_code, user, ipAddress: ip, status: 'Blocked' });
        return fail(res, 'Account is deactivated. Contact your system administrator.', 403);
      }

      db.prepare('UPDATE users SET failed_login_attempts = 0, locked_until = NULL, updated_at = ? WHERE id = ?').run(new Date().toISOString(), user.id);

      try {
        const issued = await issueAndSendOtp(user, 'login', ip);
        writeAudit({ action: 'Login Step 1 Verified (OTP Sent via Email)', moduleName: 'Authentication', recordId: user.user_code, user, ipAddress: ip });
        return ok(res, 'Credentials verified. A 6-digit OTP has been sent to your registered email.', {
          requires_otp: true,
          ...otpResponseData(issued),
          email_hint: maskEmail(user.email),
        });
      } catch (err) {
        return emailDeliveryFailure(res, err);
      }
    }

    // 5. Login Step 2 -> Verify Email OTP -> Issue HTTP-Only Session Cookie + Redirect Role
    if (req.method === 'POST' && pathname === '/api/auth/verify-otp/') {
      if (!checkRateLimit(`verify_otp:${ip}`, Math.max(1, Number(process.env.OTP_VERIFY_RATE_LIMIT_PER_MINUTE || 25)), 60000)) {
        return fail(res, 'Too many OTP verification attempts.', 429);
      }
      const body = await readJsonBody(req);
      const otpCheck = verifyOtpRecord(String(body.challenge_id || '').trim(), String(body.otp || '').trim(), 'login');
      if (!otpCheck.ok) {
        recordSecurityEvent({
          actorIdentifier: 'OTP-VERIFY',
          ipAddress: ip,
          eventType: 'Unauthorized Access',
          failedAttempts: 1,
          suspicious: true,
          riskLevel: 'Medium Risk',
          description: `OTP verification failed: ${otpCheck.message}`,
        });
        return fail(res, otpCheck.message, 400);
      }

      const user = db.prepare('SELECT u.*, r.role_name FROM users u JOIN roles r ON r.id = u.role_id WHERE u.id = ?').get(otpCheck.row.user_id);
      if (!user || user.account_status !== 'Active') {
        return fail(res, 'Account is deactivated. Contact your system administrator.', 403);
      }

      const totpFactor = db.prepare('SELECT * FROM totp_factors WHERE user_id = ? AND enabled = 1').get(user.id);
      const passkeys = db.prepare('SELECT credential_id, transports_json FROM passkey_credentials WHERE user_id = ?').all(user.id);
      if (totpFactor || passkeys.length) {
        const mfaChallengeId = generateSecureToken(24);
        let passkeyOptions = null;
        if (passkeys.length) {
          passkeyOptions = await generateAuthenticationOptions({
            rpID: String(process.env.PASSKEY_RP_ID || 'localhost'),
            timeout: 120000,
            allowCredentials: passkeys.map((item) => ({
              id: item.credential_id,
              transports: JSON.parse(item.transports_json || '[]'),
            })),
            userVerification: 'required',
          });
          passkeyOptions.hints = ['client-device'];
        }
        db.prepare(`
          INSERT INTO webauthn_challenges (challenge_id, challenge, user_id, purpose, expires_at, created_at)
          VALUES (?, ?, ?, 'login', ?, ?)
        `).run(
          mfaChallengeId,
          passkeyOptions ? passkeyOptions.challenge : generateSecureToken(32),
          user.id,
          new Date(Date.now() + 5 * 60 * 1000).toISOString(),
          new Date().toISOString()
        );
        return ok(res, 'Email OTP verified. Complete your additional authentication factor.', {
          requires_mfa: true,
          challenge_id: mfaChallengeId,
          factors: [totpFactor ? 'totp' : null, passkeys.length ? 'passkey' : null].filter(Boolean),
          passkey_options: passkeyOptions,
          expires_in_seconds: 300,
        });
      }

      return establishAuthenticatedSession(req, res, user, 'Password + Email OTP');
    }

    if (req.method === 'POST' && pathname === '/api/auth/mfa/login/verify/') {
      if (!checkRateLimit(`login_mfa:${ip}`, Math.max(1, Number(process.env.MFA_VERIFY_RATE_LIMIT_PER_MINUTE || 10)), 60000)) {
        return fail(res, 'Too many additional-factor attempts. Please try again later.', 429);
      }
      const body = await readJsonBody(req);
      const challengeId = String(body.challenge_id || '').trim();
      const challenge = db.prepare(`
        SELECT * FROM webauthn_challenges
        WHERE challenge_id = ? AND purpose = 'login'
      `).get(challengeId);
      if (!challenge || Date.now() > Date.parse(challenge.expires_at)) {
        if (challenge) db.prepare('DELETE FROM webauthn_challenges WHERE challenge_id = ?').run(challengeId);
        return fail(res, 'Additional authentication challenge expired. Sign in again.', 400);
      }
      const user = db.prepare('SELECT u.*, r.role_name FROM users u JOIN roles r ON r.id = u.role_id WHERE u.id = ?')
        .get(challenge.user_id);
      if (!user || user.account_status !== 'Active') {
        db.prepare('DELETE FROM webauthn_challenges WHERE challenge_id = ?').run(challengeId);
        return fail(res, 'Account is deactivated. Contact your system administrator.', 403);
      }
      if (user.locked_until && Date.now() < Date.parse(user.locked_until)) {
        return fail(res, 'Account temporarily locked due to repeated failed authentication attempts.', 423);
      }

      let verifiedFactor = '';
      if (body.totp !== undefined) {
        const factor = db.prepare('SELECT * FROM totp_factors WHERE user_id = ? AND enabled = 1').get(user.id);
        if (!factor) return fail(res, 'TOTP is not enabled for this account.', 400);
        const acceptedCounter = verifyTotpToken(decryptValue(factor.secret_ciphertext), body.totp, factor.last_counter);
        if (acceptedCounter === null) {
          recordFailedMfa(user, ip, 'Additional TOTP factor verification failed.');
          return fail(res, 'Invalid or already-used authenticator code.', 400);
        }
        db.prepare('UPDATE totp_factors SET last_counter = ?, updated_at = ? WHERE user_id = ?')
          .run(acceptedCounter, new Date().toISOString(), user.id);
        verifiedFactor = 'TOTP';
      } else if (body.passkey_response) {
        const response = body.passkey_response;
        const credentialRow = db.prepare('SELECT * FROM passkey_credentials WHERE user_id = ? AND credential_id = ?')
          .get(user.id, String(response.id || ''));
        if (!credentialRow) {
          recordFailedMfa(user, ip, 'An unregistered passkey was submitted for this account.');
          return fail(res, 'Passkey is not registered to this account.', 400);
        }
        let verification;
        try {
          verification = await verifyAuthenticationResponse({
            response,
            expectedChallenge: challenge.challenge,
            expectedOrigin: String(process.env.PASSKEY_ORIGIN || `http://localhost:${process.env.PORT || 4173}`),
            expectedRPID: String(process.env.PASSKEY_RP_ID || 'localhost'),
            credential: {
              id: credentialRow.credential_id,
              publicKey: Buffer.from(credentialRow.public_key, 'base64url'),
              counter: credentialRow.counter,
              transports: JSON.parse(credentialRow.transports_json || '[]'),
            },
            requireUserVerification: true,
          });
        } catch (_) {
          recordFailedMfa(user, ip, 'Passkey assertion verification failed.');
          return fail(res, 'Passkey verification failed.', 400);
        }
        if (!verification.verified) {
          recordFailedMfa(user, ip, 'Passkey assertion verification failed.');
          return fail(res, 'Passkey verification failed.', 400);
        }
        db.prepare('UPDATE passkey_credentials SET counter = ?, backed_up = ?, last_used_at = ? WHERE id = ?')
          .run(verification.authenticationInfo.newCounter, verification.authenticationInfo.credentialBackedUp ? 1 : 0, new Date().toISOString(), credentialRow.id);
        verifiedFactor = 'Passkey';
      } else {
        return fail(res, 'A TOTP code or passkey response is required.', 400);
      }

      db.prepare('DELETE FROM webauthn_challenges WHERE challenge_id = ?').run(challengeId);
      return establishAuthenticatedSession(req, res, user, `Password + Email OTP + ${verifiedFactor}`);
    }

    if (req.method === 'POST' && pathname === '/api/auth/resend-otp/') {
      if (!checkRateLimit(`otp_resend_ip:${ip}`, Math.max(1, Number(process.env.OTP_RESEND_LIMIT_PER_15_MINUTES || 10)), 15 * 60 * 1000)) {
        return fail(res, 'Too many OTP resend requests. Please try again later.', 429);
      }
      const body = await readJsonBody(req);
      const challengeId = String(body.challenge_id || '').trim();
      const prev = db.prepare('SELECT * FROM otp_verifications WHERE challenge_id = ?').get(challengeId);
      if (!prev) return fail(res, 'Verification challenge not found.', 404);
      const user = db.prepare('SELECT u.*, r.role_name FROM users u JOIN roles r ON r.id = u.role_id WHERE u.id = ?').get(prev.user_id);
      if (!user || user.account_status === 'Inactive') return fail(res, 'Account is deactivated.', 403);
      const cooldown = getOtpResendCooldown(user.id, prev.purpose);
      if (cooldown > 0) return fail(res, `Please wait ${cooldown}s before requesting another OTP.`, 429);

      try {
        const issued = await issueAndSendOtp(user, prev.purpose, ip);
        return ok(res, 'A new 6-digit OTP has been sent to your email.', {
          ...otpResponseData(issued),
        });
      } catch (err) {
        return fail(res, err.message || 'Failed to resend OTP email.', 503);
      }
    }

    if (req.method === 'POST' && pathname === '/api/auth/forgot-password/') {
      const body = await readJsonBody(req);
      const email = String(body.email || '').trim().toLowerCase();
      const user = db.prepare("SELECT u.*, r.role_name FROM users u JOIN roles r ON r.id = u.role_id WHERE LOWER(u.email) = ? AND u.account_status = 'Active'").get(email);
      let payload = {};
      if (user) {
        try {
          const issued = await issueAndSendOtp(user, 'password_reset', ip);
          writeAudit({ action: 'Password Reset OTP Sent', moduleName: 'Authentication', recordId: user.user_code, user, ipAddress: ip });
          payload = otpResponseData(issued);
        } catch (err) {
          return emailDeliveryFailure(res, err);
        }
      }
      return ok(res, 'If that email is registered and active, a password reset OTP has been sent.', payload);
    }

    if (req.method === 'POST' && pathname === '/api/auth/reset-password/') {
      const body = await readJsonBody(req);
      if (body.new_password !== body.confirm_password) return fail(res, 'Password confirmation does not match.', 400);
      const pwCheck = validateStrongPassword(body.new_password);
      if (!pwCheck.ok) return fail(res, pwCheck.message, 400);

      const otpCheck = verifyOtpRecord(String(body.challenge_id || '').trim(), String(body.otp || '').trim(), 'password_reset');
      if (!otpCheck.ok) return fail(res, otpCheck.message, 400);

      const user = db.prepare('SELECT u.*, r.role_name FROM users u JOIN roles r ON r.id = u.role_id WHERE u.id = ?').get(otpCheck.row.user_id);
      if (!user || user.account_status !== 'Active') return fail(res, 'Account is deactivated.', 403);

      db.prepare('UPDATE users SET password_hash = ?, failed_login_attempts = 0, locked_until = NULL, updated_at = ? WHERE id = ?')
        .run(await hashPasswordArgon2(body.new_password), new Date().toISOString(), user.id);
      revokeUserSessions(user.id, 'Revoked');
      writeAudit({ action: 'Password Reset Completed', moduleName: 'Authentication', recordId: user.user_code, user, ipAddress: ip });
      return ok(res, 'Password reset successful. Please sign in.');
    }

    // 6. Authenticated Routes
    if (req.method === 'POST' && pathname === '/api/auth/logout/') {
      const auth = authenticateRequest(req, res, { requireCsrf: true });
      if (!auth) return;
      db.prepare("UPDATE user_sessions SET session_status = 'Closed', logout_time = ? WHERE id = ?").run(new Date().toISOString(), auth.session.id);
      writeAudit({ action: 'User Logged Out', moduleName: 'Authentication', recordId: auth.user.user_code, user: auth.user, ipAddress: ip });
      return ok(res, 'Logged out successfully.', {}, 200, { 'Set-Cookie': clearAuthCookies() });
    }

    if (req.method === 'POST' && pathname === '/api/auth/logout-all/') {
      const auth = authenticateRequest(req, res, { requireCsrf: true });
      if (!auth) return;
      if (!requireRecentReauth(auth, res)) return;
      const revoked = revokeUserSessions(auth.user.id, 'Revoked');
      writeAudit({ action: 'All Sessions Revoked', moduleName: 'Authentication', recordId: auth.user.user_code, user: auth.user, ipAddress: ip, details: { revoked_sessions: revoked } });
      return ok(res, 'All active sessions were revoked.', { revoked_sessions: revoked }, 200, { 'Set-Cookie': clearAuthCookies() });
    }

    if (req.method === 'POST' && pathname === '/api/auth/reauth/') {
      const auth = authenticateRequest(req, res);
      if (!auth) return;
      const body = await readJsonBody(req);
      const verification = await verifyPasswordAndUpgrade(String(body.password || ''), auth.user.password_hash);
      if (!verification.valid) return fail(res, 'Password verification failed.', 403);
      const factor = db.prepare('SELECT * FROM totp_factors WHERE user_id = ? AND enabled = 1').get(auth.user.id);
      if (factor) {
        const counter = verifyTotpToken(decryptValue(factor.secret_ciphertext), body.totp, factor.last_counter);
        if (counter === null) return fail(res, 'A valid, unused authenticator code is required.', 403);
        db.prepare('UPDATE totp_factors SET last_counter = ?, updated_at = ? WHERE user_id = ?')
          .run(counter, new Date().toISOString(), auth.user.id);
      }
      const now = new Date().toISOString();
      db.prepare('UPDATE user_sessions SET last_reauth_at = ? WHERE id = ?').run(now, auth.session.id);
      if (verification.upgradedHash) {
        db.prepare('UPDATE users SET password_hash = ?, updated_at = ? WHERE id = ?')
          .run(verification.upgradedHash, now, auth.user.id);
      }
      writeAudit({ action: 'Sensitive Action Reauthenticated', moduleName: 'Authentication', recordId: auth.user.user_code, user: auth.user, ipAddress: ip });
      return ok(res, 'Reauthentication successful.', { reauthenticated_at: now });
    }

    if (req.method === 'GET' && pathname === '/api/auth/reauth/status/') {
      const auth = authenticateRequest(req, res);
      if (!auth) return;
      const reauthMinutes = Math.max(1, Number(process.env.REAUTH_WINDOW_MINUTES || 5));
      const lastReauth = Date.parse(auth.session.last_reauth_at || '');
      return ok(res, 'Reauthentication status retrieved.', {
        required: !Number.isFinite(lastReauth) || Date.now() - lastReauth > reauthMinutes * 60 * 1000,
      });
    }

    if (req.method === 'GET' && pathname === '/api/auth/mfa/status/') {
      const auth = authenticateRequest(req, res);
      if (!auth) return;
      return ok(res, 'Multi-factor status retrieved.', {
        totp_enabled: Boolean(db.prepare('SELECT 1 FROM totp_factors WHERE user_id = ? AND enabled = 1').get(auth.user.id)),
        passkeys: db.prepare('SELECT id, created_at, last_used_at, device_type, backed_up FROM passkey_credentials WHERE user_id = ? ORDER BY id').all(auth.user.id),
      });
    }

    if (req.method === 'POST' && pathname === '/api/auth/mfa/totp/setup/') {
      const auth = authenticateRequest(req, res);
      if (!auth) return;
      const body = await readJsonBody(req);
      const verification = await verifyPasswordAndUpgrade(String(body.password || ''), auth.user.password_hash);
      if (!verification.valid) return fail(res, 'Password verification failed.', 403);
      const currentFactor = db.prepare('SELECT * FROM totp_factors WHERE user_id = ? AND enabled = 1').get(auth.user.id);
      if (currentFactor) {
        const counter = verifyTotpToken(decryptValue(currentFactor.secret_ciphertext), body.totp, currentFactor.last_counter);
        if (counter === null) return fail(res, 'A valid, unused authenticator code is required.', 403);
        db.prepare('UPDATE totp_factors SET last_counter = ?, updated_at = ? WHERE user_id = ?')
          .run(counter, new Date().toISOString(), auth.user.id);
      }
      const secret = generateTotpSecret();
      const now = new Date().toISOString();
      db.prepare(`
        INSERT INTO totp_factors (user_id, secret_ciphertext, enabled, last_counter, created_at, updated_at)
        VALUES (?, ?, 0, -1, ?, ?)
        ON CONFLICT(user_id) DO UPDATE SET secret_ciphertext = excluded.secret_ciphertext,
          enabled = 0, last_counter = -1, updated_at = excluded.updated_at
      `).run(auth.user.id, encryptValue(secret), now, now);
      db.prepare('UPDATE user_sessions SET last_reauth_at = ? WHERE id = ?').run(now, auth.session.id);
      if (verification.upgradedHash) {
        db.prepare('UPDATE users SET password_hash = ?, updated_at = ? WHERE id = ?').run(verification.upgradedHash, now, auth.user.id);
      }
      writeAudit({ action: 'TOTP Enrollment Started', moduleName: 'Authentication', recordId: auth.user.user_code, user: auth.user, ipAddress: ip });
      return ok(res, 'Scan or enter the authenticator setup details, then verify a code.', {
        secret,
        otpauth_uri: totpUri(secret, auth.user.email),
      });
    }

    if (req.method === 'POST' && pathname === '/api/auth/mfa/totp/verify/') {
      const auth = authenticateRequest(req, res);
      if (!auth) return;
      const body = await readJsonBody(req);
      const factor = db.prepare('SELECT * FROM totp_factors WHERE user_id = ?').get(auth.user.id);
      if (!factor) return fail(res, 'No pending authenticator setup was found.', 404);
      const counter = verifyTotpToken(decryptValue(factor.secret_ciphertext), body.totp, factor.last_counter);
      if (counter === null) return fail(res, 'Invalid or already-used authenticator code.', 400);
      const now = new Date().toISOString();
      db.prepare('UPDATE totp_factors SET enabled = 1, last_counter = ?, updated_at = ? WHERE user_id = ?')
        .run(counter, now, auth.user.id);
      db.prepare('UPDATE user_sessions SET last_reauth_at = ? WHERE id = ?').run(now, auth.session.id);
      writeAudit({ action: 'TOTP Enabled', moduleName: 'Authentication', recordId: auth.user.user_code, user: auth.user, ipAddress: ip });
      return ok(res, 'Authenticator-based MFA enabled. It will be required after email OTP on future logins.');
    }

    if (req.method === 'POST' && pathname === '/api/auth/mfa/totp/disable/') {
      const auth = authenticateRequest(req, res);
      if (!auth) return;
      const body = await readJsonBody(req);
      const verification = await verifyPasswordAndUpgrade(String(body.password || ''), auth.user.password_hash);
      if (!verification.valid) return fail(res, 'Password verification failed.', 403);
      const factor = db.prepare('SELECT * FROM totp_factors WHERE user_id = ? AND enabled = 1').get(auth.user.id);
      if (factor) {
        const counter = verifyTotpToken(decryptValue(factor.secret_ciphertext), body.totp, factor.last_counter);
        if (counter === null) return fail(res, 'A valid, unused authenticator code is required.', 403);
      }
      db.prepare('DELETE FROM totp_factors WHERE user_id = ?').run(auth.user.id);
      const now = new Date().toISOString();
      db.prepare('UPDATE user_sessions SET last_reauth_at = ? WHERE id = ?').run(now, auth.session.id);
      if (verification.upgradedHash) {
        db.prepare('UPDATE users SET password_hash = ?, updated_at = ? WHERE id = ?').run(verification.upgradedHash, now, auth.user.id);
      }
      writeAudit({ action: 'TOTP Disabled', moduleName: 'Authentication', recordId: auth.user.user_code, user: auth.user, ipAddress: ip });
      return ok(res, 'Authenticator-based MFA disabled.');
    }

    if (req.method === 'POST' && pathname === '/api/auth/passkeys/register/options/') {
      const auth = authenticateRequest(req, res);
      if (!auth) return;
      if (!requireRecentReauth(auth, res)) return;
      const rpID = String(process.env.PASSKEY_RP_ID || 'localhost');
      const options = await generateRegistrationOptions({
        rpName: 'MedShield AI',
        rpID,
        userID: Buffer.from(String(auth.user.id)),
        userName: auth.user.email,
        userDisplayName: auth.user.full_name,
        attestationType: 'none',
        excludeCredentials: db.prepare('SELECT credential_id, transports_json FROM passkey_credentials WHERE user_id = ?')
          .all(auth.user.id).map((row) => ({ id: row.credential_id, transports: JSON.parse(row.transports_json || '[]') })),
        authenticatorSelection: {
          authenticatorAttachment: 'platform',
          residentKey: 'preferred',
          userVerification: 'required',
        },
      });
      const challengeId = generateSecureToken(24);
      db.prepare(`
        INSERT INTO webauthn_challenges (challenge_id, challenge, user_id, purpose, expires_at, session_identifier_hash, created_at)
        VALUES (?, ?, ?, 'register', ?, ?, ?)
      `).run(challengeId, options.challenge, auth.user.id, new Date(Date.now() + 5 * 60 * 1000).toISOString(),
        auth.session.session_identifier_hash, new Date().toISOString());
      return ok(res, 'Passkey registration options created.', { challenge_id: challengeId, options });
    }

    if (req.method === 'POST' && pathname === '/api/auth/passkeys/register/verify/') {
      const auth = authenticateRequest(req, res);
      if (!auth) return;
      if (!requireRecentReauth(auth, res)) return;
      const body = await readJsonBody(req);
      const challenge = db.prepare(`
        SELECT * FROM webauthn_challenges
        WHERE challenge_id = ? AND user_id = ? AND purpose = 'register' AND session_identifier_hash = ?
      `).get(String(body.challenge_id || ''), auth.user.id, auth.session.session_identifier_hash);
      if (!challenge || Date.now() > Date.parse(challenge.expires_at)) {
        if (challenge) db.prepare('DELETE FROM webauthn_challenges WHERE challenge_id = ?').run(challenge.challenge_id);
        return fail(res, 'Passkey registration challenge expired. Start again.', 400);
      }
      let verification;
      try {
        verification = await verifyRegistrationResponse({
          response: body.response,
          expectedChallenge: challenge.challenge,
          expectedOrigin: String(process.env.PASSKEY_ORIGIN || `http://localhost:${process.env.PORT || 4173}`),
          expectedRPID: String(process.env.PASSKEY_RP_ID || 'localhost'),
          requireUserVerification: true,
        });
      } catch (_) {
        return fail(res, 'Passkey registration verification failed.', 400);
      }
      if (!verification.verified) return fail(res, 'Passkey registration verification failed.', 400);
      const info = verification.registrationInfo;
      const credential = info.credential;
      try {
        db.prepare(`
          INSERT INTO passkey_credentials (
            user_id, credential_id, public_key, counter, transports_json, device_type, backed_up, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        `).run(
          auth.user.id,
          credential.id,
          Buffer.from(credential.publicKey).toString('base64url'),
          credential.counter,
          JSON.stringify(credential.transports || body.response.response.transports || []),
          info.credentialDeviceType,
          info.credentialBackedUp ? 1 : 0,
          new Date().toISOString()
        );
      } catch (error) {
        if (String(error.message).includes('UNIQUE')) return fail(res, 'This passkey is already registered.', 409);
        throw error;
      }
      db.prepare('DELETE FROM webauthn_challenges WHERE challenge_id = ?').run(challenge.challenge_id);
      writeAudit({ action: 'Passkey Registered', moduleName: 'Authentication', recordId: auth.user.user_code, user: auth.user, ipAddress: ip });
      return ok(res, 'Passkey registered successfully.');
    }

    if (req.method === 'DELETE' && pathname.startsWith('/api/auth/passkeys/')) {
      const auth = authenticateRequest(req, res);
      if (!auth) return;
      if (!requireRecentReauth(auth, res)) return;
      const id = Number(pathname.split('/').filter(Boolean).pop());
      if (!Number.isInteger(id) || id < 1) return fail(res, 'Invalid passkey identifier.', 400);
      const result = db.prepare('DELETE FROM passkey_credentials WHERE id = ? AND user_id = ?').run(id, auth.user.id);
      if (!result.changes) return fail(res, 'Passkey not found.', 404);
      writeAudit({ action: 'Passkey Removed', moduleName: 'Authentication', recordId: auth.user.user_code, user: auth.user, ipAddress: ip });
      return ok(res, 'Passkey removed.');
    }

    if (req.method === 'GET' && pathname === '/api/auth/profile/') {
      const auth = authenticateRequest(req, res);
      if (!auth) return;
      return ok(res, 'Profile fetched.', { ...formatUser(auth.user), csrf_token: auth.session.csrf_token });
    }

    if (req.method === 'PUT' && pathname === '/api/auth/profile/update/') {
      const auth = authenticateRequest(req, res);
      if (!auth) return;
      const body = await readJsonBody(req);
      const fullName = String(body.full_name || auth.user.full_name).trim();
      const dept = String(body.department || auth.user.department).trim();
      const avatarColor = String(body.avatar_color || auth.user.avatar_color);
      db.prepare(`
        UPDATE users SET full_name = ?, department = ?, avatar_color = ?,
          notify_health_alerts = ?, notify_security_alerts = ?, notify_critical_banner = ?, updated_at = ?
        WHERE id = ?
      `).run(
        fullName,
        dept,
        avatarColor,
        body.notify_health_alerts === false ? 0 : 1,
        body.notify_security_alerts === false ? 0 : 1,
        body.notify_critical_banner === false ? 0 : 1,
        new Date().toISOString(),
        auth.user.id
      );
      const updated = db.prepare('SELECT u.*, r.role_name FROM users u JOIN roles r ON r.id = u.role_id WHERE u.id = ?').get(auth.user.id);
      writeAudit({ action: 'Profile Updated', moduleName: 'User Management', recordId: auth.user.user_code, user: updated, ipAddress: ip });
      return ok(res, 'Profile updated successfully.', formatUser(updated));
    }

    if (req.method === 'POST' && pathname === '/api/auth/change-password/') {
      const auth = authenticateRequest(req, res);
      if (!auth) return;
      const body = await readJsonBody(req);
      if (!(await verifyPasswordAndUpgrade(String(body.current_password || ''), auth.user.password_hash)).valid) {
        return fail(res, 'Current password is incorrect.', 400);
      }
      if (body.new_password !== body.confirm_password) return fail(res, 'Password confirmation does not match.', 400);
      const pwCheck = validateStrongPassword(body.new_password);
      if (!pwCheck.ok) return fail(res, pwCheck.message, 400);

      const sessionToken = generateSecureToken(32);
      const csrfToken = generateSecureToken(24);
      const now = new Date().toISOString();
      db.exec('BEGIN IMMEDIATE');
      try {
        db.prepare('UPDATE users SET password_hash = ?, updated_at = ? WHERE id = ?')
          .run(await hashPasswordArgon2(body.new_password), now, auth.user.id);
        db.prepare("UPDATE user_sessions SET session_status = 'Revoked', logout_time = ? WHERE user_id = ? AND id != ? AND session_status = 'Active'")
          .run(now, auth.user.id, auth.session.id);
        db.prepare("UPDATE user_sessions SET session_identifier_hash = ?, csrf_token = ?, last_activity = ? WHERE id = ? AND user_id = ? AND session_status = 'Active'")
          .run(hashSha256(sessionToken), csrfToken, now, auth.session.id, auth.user.id);
        writeAudit({ action: 'Password Changed', moduleName: 'Authentication', recordId: auth.user.user_code, user: auth.user, ipAddress: ip });
        db.exec('COMMIT');
      } catch (err) {
        db.exec('ROLLBACK');
        throw err;
      }

      return ok(res, 'Password updated successfully. Other active sessions were revoked.', {}, 200, {
        'Set-Cookie': setAuthCookies(req, sessionToken, csrfToken),
      });
    }

    if (req.method === 'GET' && pathname === '/api/auth/sessions/') {
      const auth = authenticateRequest(req, res);
      if (!auth) return;
      const rows = db.prepare('SELECT id, ip_address, user_agent, auth_method, session_status, login_time, last_activity, expires_at, logout_time FROM user_sessions WHERE user_id = ? ORDER BY id DESC LIMIT 20').all(auth.user.id);
      return ok(res, 'Sessions retrieved.', rows);
    }

    // 7. Administrator-Controlled User Management (/api/users/)
    if (pathname.startsWith('/api/users')) {
      const auth = authenticateRequest(req, res);
      if (!auth) return;
      if (!requireRoles(auth, res, ['Administrator'], 'USER-MANAGEMENT', req)) return;
      if (req.method !== 'GET' && !requireRecentReauth(auth, res)) return;

      if (req.method === 'GET' && (pathname === '/api/users/' || pathname === '/api/users')) {
        const roleFilter = (urlObj.searchParams.get('role') || '').trim();
        const statusFilter = (urlObj.searchParams.get('status') || '').trim();
        const search = (urlObj.searchParams.get('search') || '').trim().toLowerCase();

        let sql = `SELECT u.*, r.role_name,
          (SELECT COUNT(*) FROM patient_assignments pa JOIN patients p ON p.id = pa.patient_id WHERE pa.user_id = u.id AND p.is_archived = 0) AS assigned_patient_count
          FROM users u JOIN roles r ON r.id = u.role_id WHERE 1=1`;
        const params = [];
        if (roleFilter && roleFilter.toLowerCase() !== 'all') {
          sql += ' AND r.role_name = ?';
          params.push(roleFilter);
        }
        if (statusFilter && statusFilter.toLowerCase() !== 'all') {
          sql += ' AND LOWER(u.account_status) = LOWER(?)';
          params.push(statusFilter);
        }
        if (search) {
          sql += ' AND (LOWER(u.user_code) LIKE ? OR LOWER(u.full_name) LIKE ? OR LOWER(u.email) LIKE ? OR LOWER(u.department) LIKE ?)';
          const pat = `%${search}%`;
          params.push(pat, pat, pat, pat);
        }
        sql += ' ORDER BY u.id DESC';
        const rows = db.prepare(sql).all(...params).map(formatUser);
        return ok(res, 'Users retrieved.', { count: rows.length, results: rows });
      }

      if (req.method === 'POST' && (pathname === '/api/users/' || pathname === '/api/users')) {
        const body = await readJsonBody(req);
        const fullName = String(body.full_name || '').trim();
        const email = String(body.email || '').trim().toLowerCase();
        const roleName = String(body.role || '').trim();
        const department = String(body.department || 'General Hospital Operations').trim();

        if (fullName.length < 2 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
          return fail(res, 'Valid full name and email address are required.', 400);
        }
        if (!['Doctor', 'Healthcare Staff', 'Security Personnel', 'Auditor'].includes(roleName)) {
          return fail(res, 'Invited role must be Doctor, Healthcare Staff, Security Personnel, or Auditor.', 400);
        }
        if (db.prepare('SELECT id FROM users WHERE LOWER(email) = ?').get(email)) {
          return fail(res, 'A user account with this email address already exists.', 400);
        }

        const roleRow = db.prepare('SELECT * FROM roles WHERE role_name = ?').get(roleName);
        if (!roleRow) return fail(res, 'Invalid role.', 400);

        const baseUser = email.split('@')[0].replace(/[^a-zA-Z0-9_.-]/g, '').slice(0, 18) || 'user';
        let uname = baseUser;
        let idx = 1;
        while (db.prepare('SELECT id FROM users WHERE LOWER(username) = LOWER(?)').get(uname)) {
          idx += 1;
          uname = `${baseUser.slice(0, 14)}_${idx}`;
        }
        let codeNum = db.prepare('SELECT COUNT(*) AS c FROM users').get().c + 1;
        let userCode = 'USR-' + String(codeNum).padStart(3, '0');
        while (db.prepare('SELECT id FROM users WHERE user_code = ?').get(userCode)) {
          codeNum += 1;
          userCode = 'USR-' + String(codeNum).padStart(3, '0');
        }

        const now = new Date().toISOString();
        const unusablePw = await hashPasswordArgon2(generateSecureToken(32));
        const inserted = db.prepare(`
          INSERT INTO users (user_code, username, email, full_name, password_hash, role_id, department, account_status, email_verified, invited_by_id, two_factor_enabled, created_at, updated_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, 'Pending', 0, ?, 1, ?, ?)
        `).run(userCode, uname, email, fullName, unusablePw, roleRow.id, department, auth.user.id, now, now);

        const createdRow = db.prepare('SELECT u.*, r.role_name FROM users u JOIN roles r ON r.id = u.role_id WHERE u.id = ?').get(inserted.lastInsertRowid);
        let invInfo;
        try {
          invInfo = await issueInvitationEmail(createdRow, roleRow, auth.user, { resend: false });
        } catch (err) {
          db.prepare('DELETE FROM users WHERE id = ?').run(createdRow.id);
          return emailDeliveryFailure(res, err);
        }

        writeAudit({
          action: 'User Invited',
          moduleName: 'User Management',
          recordId: createdRow.user_code,
          user: auth.user,
          ipAddress: ip,
          details: { invited_email: createdRow.email, assigned_role: roleRow.role_name, invitation_code: invInfo.invitationCode },
        });
        return ok(
          res,
          `Invitation sent to ${createdRow.email}. Account stays Pending until email OTP verification.`,
          { user: formatUser(createdRow), invitation: invInfo },
          201
        );
      }

      const staffPatientsMatch = pathname.match(/^\/api\/users\/(\d+)\/assigned-patients\/?$/);
      if (staffPatientsMatch && req.method === 'GET') {
        if (!requireRecentReauth(auth, res)) return;
        const target = db.prepare(`
          SELECT u.*, r.role_name,
            (SELECT COUNT(*) FROM patient_assignments pa JOIN patients p ON p.id = pa.patient_id WHERE pa.user_id = u.id AND p.is_archived = 0) AS assigned_patient_count
          FROM users u JOIN roles r ON r.id = u.role_id WHERE u.id = ?
        `).get(Number(staffPatientsMatch[1]));
        if (!target || target.role_name !== 'Healthcare Staff') return fail(res, 'Healthcare staff member not found.', 404);
        const patients = db.prepare(`
          SELECT p.* FROM patient_assignments pa
          JOIN patients p ON p.id = pa.patient_id
          WHERE pa.user_id = ? AND p.is_archived = 0
          ORDER BY p.patient_name, p.patient_code
        `).all(target.id).map(decryptPatient);
        writeAudit({
          action: 'Staff Patient Assignments Viewed',
          moduleName: 'User Management',
          recordId: target.user_code,
          user: auth.user,
          ipAddress: ip,
          details: { patient_count: patients.length },
        });
        return ok(res, 'Assigned staff patients retrieved.', {
          staff: formatUser(target),
          count: patients.length,
          results: patients,
        });
      }

      const staffAssignmentsMatch = pathname.match(/^\/api\/users\/(\d+)\/patient-assignments\/?$/);
      if (staffAssignmentsMatch && req.method === 'PUT') {
        const target = db.prepare('SELECT u.id, u.user_code, u.account_status, r.role_name FROM users u JOIN roles r ON r.id = u.role_id WHERE u.id = ?')
          .get(Number(staffAssignmentsMatch[1]));
        if (!target || target.role_name !== 'Healthcare Staff') return fail(res, 'Healthcare staff member not found.', 404);
        if (target.account_status !== 'Active') return fail(res, 'Patient assignments can only be changed for active staff accounts.', 400);
        const body = await readJsonBody(req);
        if (!Array.isArray(body.patient_codes) || body.patient_codes.length > 500 ||
            body.patient_codes.some((code) => typeof code !== 'string' || !/^[A-Za-z0-9_-]{1,24}$/.test(code))) {
          return fail(res, 'patient_codes must be an array of up to 500 valid patient IDs.', 400);
        }
        const patientCodes = Array.from(new Set(body.patient_codes));
        const findPatient = db.prepare('SELECT id, patient_code FROM patients WHERE patient_code = ? AND is_archived = 0');
        const patients = patientCodes.map((code) => findPatient.get(code));
        if (patients.some((patient) => !patient)) return fail(res, 'One or more patients are unavailable.', 404);
        const now = new Date().toISOString();
        db.exec('BEGIN IMMEDIATE');
        try {
          db.prepare('DELETE FROM patient_assignments WHERE user_id = ?').run(target.id);
          const insertAssignment = db.prepare(`
            INSERT INTO patient_assignments (patient_id, user_id, assigned_by_id, created_at)
            VALUES (?, ?, ?, ?)
          `);
          for (const patient of patients) insertAssignment.run(patient.id, target.id, auth.user.id, now);
          db.exec('COMMIT');
        } catch (error) {
          db.exec('ROLLBACK');
          throw error;
        }
        writeAudit({
          action: 'Staff Patient Assignments Updated',
          moduleName: 'User Management',
          recordId: target.user_code,
          user: auth.user,
          ipAddress: ip,
          details: { assigned_patient_count: patients.length },
        });
        return ok(res, 'Healthcare staff patient assignments updated.', {
          user_code: target.user_code,
          assigned_patient_count: patients.length,
        });
      }

      const revokeStaffSessionsMatch = pathname.match(/^\/api\/users\/(\d+)\/revoke-sessions\/?$/);
      if (revokeStaffSessionsMatch && req.method === 'POST') {
        const target = db.prepare('SELECT u.id, u.user_code, r.role_name FROM users u JOIN roles r ON r.id = u.role_id WHERE u.id = ?')
          .get(Number(revokeStaffSessionsMatch[1]));
        if (!target || target.role_name !== 'Healthcare Staff') return fail(res, 'Healthcare staff member not found.', 404);
        const revokedSessions = revokeUserSessions(target.id, 'Revoked');
        writeAudit({
          action: 'Healthcare Staff Sessions Revoked',
          moduleName: 'User Management',
          recordId: target.user_code,
          user: auth.user,
          ipAddress: ip,
          details: { revoked_sessions: revokedSessions },
        });
        return ok(res, 'Healthcare staff sessions revoked.', {
          user_code: target.user_code,
          revoked_sessions: revokedSessions,
        });
      }

      const matchResend = pathname.match(/^\/api\/users\/([^/]+)\/resend-invitation\/?$/);
      if (req.method === 'POST' && matchResend) {
        const lookup = matchResend[1];
        const target = db.prepare('SELECT u.*, r.role_name FROM users u JOIN roles r ON r.id = u.role_id WHERE u.id = ? OR UPPER(u.user_code) = UPPER(?)').get(lookup, lookup);
        if (!target) return fail(res, 'User not found.', 404);
        if (target.account_status !== 'Pending') return fail(res, 'Only Pending accounts can receive a new invitation link.', 400);
        const roleRow = db.prepare('SELECT * FROM roles WHERE id = ?').get(target.role_id);
        try {
          const invInfo = await issueInvitationEmail(target, roleRow, auth.user, { resend: true });
          writeAudit({
            action: 'Invitation Resent',
            moduleName: 'User Management',
            recordId: target.user_code,
            user: auth.user,
            ipAddress: ip,
            details: { invited_email: target.email, invitation_code: invInfo.invitationCode },
          });
          return ok(res, `Invitation resent to ${target.email}.`, invInfo);
        } catch (err) {
          return emailDeliveryFailure(res, err);
        }
      }

      const matchStatus = pathname.match(/^\/api\/users\/([^/]+)\/status\/?$/);
      if (req.method === 'PATCH' && matchStatus) {
        const lookup = matchStatus[1];
        const target = db.prepare('SELECT u.*, r.role_name FROM users u JOIN roles r ON r.id = u.role_id WHERE u.id = ? OR UPPER(u.user_code) = UPPER(?)').get(lookup, lookup);
        if (!target) return fail(res, 'User not found.', 404);
        if (target.id === auth.user.id) return fail(res, 'Cannot deactivate your own active account.', 400);

        const body = await readJsonBody(req);
        let nextStatus = body.account_status;
        if (!['Active', 'Inactive'].includes(nextStatus)) {
          nextStatus = target.account_status === 'Active' ? 'Inactive' : 'Active';
        }
        if (nextStatus === 'Active' && !target.email_verified) {
          return fail(res, 'Cannot manually activate an account before invited email OTP verification.', 400);
        }
        if (target.role_name === 'Administrator' && nextStatus === 'Inactive') {
          const activeAdmins = db.prepare("SELECT COUNT(*) AS c FROM users u JOIN roles r ON r.id = u.role_id WHERE r.role_name = 'Administrator' AND u.account_status = 'Active' AND u.id != ?").get(target.id).c;
          if (activeAdmins === 0) return fail(res, 'Cannot deactivate the last active Administrator.', 400);
        }

        const now = new Date().toISOString();
        let revoked = 0;
        if (nextStatus === 'Inactive') {
          db.prepare('UPDATE users SET account_status = ?, deactivated_at = ?, deactivated_by_id = ?, updated_at = ? WHERE id = ?').run('Inactive', now, auth.user.id, now, target.id);
          revoked = revokeUserSessions(target.id, 'Revoked');
          db.prepare("UPDATE user_invitations SET status = 'Revoked', is_used = 1 WHERE user_id = ? AND is_used = 0").run(target.id);
          db.prepare('UPDATE otp_verifications SET is_used = 1 WHERE user_id = ? AND is_used = 0').run(target.id);
        } else {
          db.prepare('UPDATE users SET account_status = ?, deactivated_at = NULL, deactivated_by_id = NULL, updated_at = ? WHERE id = ?').run('Active', now, target.id);
        }

        const updated = db.prepare('SELECT u.*, r.role_name FROM users u JOIN roles r ON r.id = u.role_id WHERE u.id = ?').get(target.id);
        writeAudit({
          action: nextStatus === 'Inactive' ? 'User Account Deactivated' : 'User Account Activated',
          moduleName: 'User Management',
          recordId: target.user_code,
          user: auth.user,
          ipAddress: ip,
          details: { target_user_code: target.user_code, target_email: target.email, account_status: nextStatus, revoked_sessions: revoked },
        });
        return ok(res, 'User account status updated.', formatUser(updated));
      }

      const matchAct = pathname.match(/^\/api\/users\/([^/]+)\/activity\/?$/);
      if (req.method === 'GET' && matchAct) {
        const lookup = matchAct[1];
        const target = db.prepare('SELECT u.*, r.role_name FROM users u JOIN roles r ON r.id = u.role_id WHERE u.id = ? OR UPPER(u.user_code) = UPPER(?)').get(lookup, lookup);
        if (!target) return fail(res, 'User not found.', 404);
        const sessions = db.prepare('SELECT id, ip_address, user_agent, auth_method, session_status, login_time, last_activity, expires_at, logout_time FROM user_sessions WHERE user_id = ? ORDER BY id DESC LIMIT 20').all(target.id);
        const invitations = db.prepare('SELECT i.id, i.invitation_code, i.email, r.role_name, i.status, i.expires_at, i.accepted_at, i.resend_count, i.created_at FROM user_invitations i JOIN roles r ON r.id = i.role_id WHERE i.user_id = ? ORDER BY i.id DESC LIMIT 10').all(target.id);
        const audits = db.prepare('SELECT * FROM audit_logs WHERE user_id = ? OR record_id = ? ORDER BY id DESC LIMIT 40').all(target.id, target.user_code).map((a) => ({
          ...a,
          details: JSON.parse(a.details_json || '{}'),
        }));
        return ok(res, 'User activity and audit history retrieved.', {
          user: formatUser(target),
          sessions,
          invitations,
          audit_logs: audits,
        });
      }

      const matchDetail = pathname.match(/^\/api\/users\/([^/]+)\/?$/);
      if (matchDetail) {
        const lookup = matchDetail[1];
        const target = db.prepare('SELECT u.*, r.role_name FROM users u JOIN roles r ON r.id = u.role_id WHERE u.id = ? OR UPPER(u.user_code) = UPPER(?)').get(lookup, lookup);
        if (!target) return fail(res, 'User not found.', 404);

        if (req.method === 'GET') {
          return ok(res, 'User retrieved.', formatUser(target));
        }

        if (req.method === 'PUT' || req.method === 'PATCH') {
          const body = await readJsonBody(req);
          const nextName = String(body.full_name || target.full_name).trim();
          const nextDept = String(body.department || target.department).trim();
          const nextRoleName = body.role || target.role_name;

          if (target.id === auth.user.id && nextRoleName !== target.role_name) {
            return fail(res, 'Administrators cannot change their own active role.', 400);
          }
          if (target.role_name === 'Administrator' && nextRoleName !== 'Administrator') {
            const activeAdmins = db.prepare("SELECT COUNT(*) AS c FROM users u JOIN roles r ON r.id = u.role_id WHERE r.role_name = 'Administrator' AND u.account_status = 'Active' AND u.id != ?").get(target.id).c;
            if (activeAdmins === 0) return fail(res, 'Cannot demote the last active Administrator.', 400);
          }
          const roleRow = db.prepare('SELECT * FROM roles WHERE role_name = ?').get(nextRoleName);
          if (!roleRow) return fail(res, 'Invalid role.', 400);

          db.prepare('UPDATE users SET full_name = ?, department = ?, role_id = ?, updated_at = ? WHERE id = ?').run(nextName, nextDept, roleRow.id, new Date().toISOString(), target.id);
          const updated = db.prepare('SELECT u.*, r.role_name FROM users u JOIN roles r ON r.id = u.role_id WHERE u.id = ?').get(target.id);
          writeAudit({
            action: nextRoleName !== target.role_name ? 'User Role Changed' : 'User Profile Updated',
            moduleName: 'User Management',
            recordId: target.user_code,
            user: auth.user,
            ipAddress: ip,
            details: { previous_role: target.role_name, new_role: nextRoleName },
          });
          return ok(res, 'User updated successfully.', formatUser(updated));
        }
      }
    }

    // 8. Audit Logs API (Admin sees all; Security Personnel sees Security/Auth only; Doctor/Staff 403)
    if (pathname === '/api/audit-logs/' || pathname === '/api/audit-logs') {
      const auth = authenticateRequest(req, res);
      if (!auth) return;
      if (!requireRoles(auth, res, ['Administrator', 'Security Personnel', 'Auditor'], 'AUDIT-LOGS', req)) return;

      let sql = 'SELECT * FROM audit_logs WHERE 1=1';
      const params = [];
      if (auth.user.role_name === 'Security Personnel') {
        sql += " AND module_name IN ('Authentication', 'Cybersecurity Analysis', 'Security Alerts')";
      } else if (auth.user.role_name === 'Auditor') {
        sql += " AND module_name IN ('Authentication', 'Cybersecurity Analysis', 'Security Alerts', 'RBAC')";
      }
      const mod = (urlObj.searchParams.get('module_name') || '').trim();
      const q = (urlObj.searchParams.get('search') || '').trim().toLowerCase();
      if (mod && mod.toLowerCase() !== 'all') {
        sql += ' AND module_name = ?';
        params.push(mod);
      }
      if (q) {
        sql += ' AND (LOWER(log_id) LIKE ? OR LOWER(actor_identifier) LIKE ? OR LOWER(action) LIKE ? OR LOWER(record_id) LIKE ?)';
        const pat = `%${q}%`;
        params.push(pat, pat, pat, pat);
      }
      sql += ' ORDER BY id DESC LIMIT 100';
      const rows = db.prepare(sql).all(...params).map((r) => ({ ...r, details: JSON.parse(r.details_json || '{}') }));
      return ok(res, 'Audit logs retrieved.', { count: rows.length, results: rows });
    }

    // 9. Patient Records API (Administrator, Doctor, Healthcare Staff ONLY — Security Personnel Forbidden 403)
    if (pathname.startsWith('/api/patients')) {
      const patientReportsMatch = pathname.match(/^\/api\/patients\/([^/]+)\/reports\/?$/);
      const isMedicalReportUpload = Boolean(patientReportsMatch && req.method === 'POST');
      const auth = authenticateRequest(req, res);
      if (!auth) {
        if (isMedicalReportUpload) {
          rejectMedicalReportUpload(null, req, res, 401, 'Authentication required. Please sign in.', 'authentication_required');
        }
        return;
      }
      if (!requireRoles(auth, res, ['Administrator', 'Doctor', 'Healthcare Staff'], 'PATIENT-RECORDS', req)) return;

      if (patientReportsMatch) {
        const patientCode = patientReportsMatch[1];
        const patient = db.prepare('SELECT id FROM patients WHERE patient_code = ? AND is_archived = 0')
          .get(patientCode);
        if (!patient) {
          logDeniedPatientAccess(auth, req);
          if (isMedicalReportUpload) {
            return rejectMedicalReportUpload(auth, req, res, 404, 'Patient not found.', 'patient_not_found');
          }
          return fail(res, 'Patient not found.', 404);
        }
        if (!canAccessPatient(auth, patient.id, req)) {
          if (isMedicalReportUpload) {
            return rejectMedicalReportUpload(auth, req, res, 404, 'Patient not found.', 'patient_access_denied');
          }
          return fail(res, 'Patient not found.', 404);
        }

        if (req.method === 'GET') {
          const reports = db.prepare(`
            SELECT ${medicalReportIdColumn} AS id, patient_id, title, category, report_date, description,
              original_file_name, ${medicalReportSizeColumn} AS file_size_bytes,
              ${medicalReportUploaderColumn} AS uploaded_by_id, uploaded_by_name, uploaded_by_role, uploaded_at
            FROM patient_medical_reports
            WHERE patient_id = ?
            ORDER BY report_date DESC, uploaded_at DESC
          `).all(patient.id);
          writeAudit({
            action: 'Medical Reports Viewed',
            moduleName: 'Patient Medical Reports',
            recordId: patientCode,
            user: auth.user,
            ipAddress: ip,
            details: { report_count: reports.length },
          });
          return ok(res, 'Patient medical reports retrieved.', { count: reports.length, results: reports });
        }

        if (req.method === 'POST') {
          if (!requireRoles(auth, res, ['Healthcare Staff'], 'MEDICAL-REPORT-UPLOAD', req)) return;
          if (!checkRateLimit(`medical-report-upload:${auth.user.id}`, 20, 15 * 60 * 1000)) {
            return rejectMedicalReportUpload(auth, req, res, 429, 'Medical report upload limit reached. Try again later.', 'rate_limit');
          }

          const maxBytes = process.env.MAX_MEDICAL_REPORT_BYTES === undefined
            ? 10 * 1024 * 1024
            : Number(process.env.MAX_MEDICAL_REPORT_BYTES);
          if (!Number.isSafeInteger(maxBytes) || maxBytes < 1024 || maxBytes > 50 * 1024 * 1024) {
            console.error('MAX_MEDICAL_REPORT_BYTES must be an integer between 1024 and 52428800.');
            return rejectMedicalReportUpload(auth, req, res, 500, 'Medical report upload is not configured correctly.', 'invalid_upload_configuration');
          }
          const contentType = String(req.headers['content-type'] || '').split(';')[0].trim().toLowerCase();
          if (contentType !== 'application/pdf') {
            return rejectMedicalReportUpload(auth, req, res, 415, 'Only PDF files are allowed.', 'invalid_mime_type');
          }

          let originalFileName;
          try {
            originalFileName = decodeURIComponent(String(req.headers['x-upload-filename'] || ''));
          } catch (_) {
            return rejectMedicalReportUpload(auth, req, res, 400, 'The uploaded file name is invalid.', 'invalid_file_name_encoding');
          }
          originalFileName = path.basename(originalFileName.replace(/[\\/]/g, '/'))
            .replace(/[\u0000-\u001f\u007f]/g, '').trim();
          if (!originalFileName || originalFileName.length > 200 ||
              path.extname(originalFileName).toLowerCase() !== '.pdf') {
            return rejectMedicalReportUpload(auth, req, res, 400, 'Choose a PDF file with a valid .pdf file name.', 'invalid_file_name');
          }

          let metadata;
          try {
            const encodedMetadata = String(req.headers['x-report-metadata'] || '');
            if (!/^[A-Za-z0-9_-]+$/.test(encodedMetadata)) throw new Error('Invalid metadata encoding.');
            metadata = JSON.parse(Buffer.from(encodedMetadata, 'base64url').toString('utf8'));
            if (!metadata || Array.isArray(metadata) || typeof metadata !== 'object' ||
                typeof metadata.title !== 'string' || typeof metadata.category !== 'string' ||
                typeof metadata.report_date !== 'string' ||
                (metadata.description !== undefined && typeof metadata.description !== 'string')) {
              throw new Error('Invalid metadata shape.');
            }
          } catch (_) {
            return rejectMedicalReportUpload(auth, req, res, 400, 'Provide valid medical report metadata.', 'invalid_metadata');
          }
          const title = metadata.title.trim();
          const category = metadata.category.trim();
          const reportDate = metadata.report_date.trim();
          const description = String(metadata.description || '').trim();
          const allowedCategories = ['Lab Results', 'Imaging', 'Discharge Summary', 'Clinical Notes', 'Other'];
          const parsedReportDate = /^\d{4}-\d{2}-\d{2}$/.test(reportDate)
            ? new Date(`${reportDate}T00:00:00.000Z`)
            : null;
          if (title.length < 1 || title.length > 160 || /[\u0000-\u001f\u007f]/.test(title) ||
              !allowedCategories.includes(category) ||
              !parsedReportDate || !Number.isFinite(parsedReportDate.getTime()) ||
              parsedReportDate.toISOString().slice(0, 10) !== reportDate ||
              description.length > 1000 || /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(description)) {
            return rejectMedicalReportUpload(auth, req, res, 400, 'Provide a valid report title, category, date, and optional description.', 'invalid_metadata');
          }

          let pdfBuffer;
          try {
            pdfBuffer = await readPdfBody(req, maxBytes);
          } catch (error) {
            if (error.code === 'UPLOAD_TOO_LARGE') {
              return rejectMedicalReportUpload(auth, req, res, 413, `PDF exceeds the ${Math.floor(maxBytes / (1024 * 1024))} MB upload limit.`, 'file_too_large');
            }
            throw error;
          }
          const pdfHeader = pdfBuffer.subarray(0, 8).toString('ascii');
          const pdfTail = pdfBuffer.subarray(Math.max(0, pdfBuffer.length - 2048)).toString('latin1');
          if (pdfBuffer.length < 12 || !pdfHeader.startsWith('%PDF-') || !pdfTail.includes('%%EOF')) {
            return rejectMedicalReportUpload(auth, req, res, 415, 'The uploaded file does not have a valid PDF signature.', 'invalid_pdf_signature');
          }

          const reportId = crypto.randomUUID();
          const storageKey = crypto.randomUUID();
          const filePath = path.resolve(medicalReportsDir, `${storageKey}.enc`);
          if (!filePath.startsWith(path.resolve(medicalReportsDir) + path.sep)) {
            return fail(res, 'Medical report storage path is invalid.', 500);
          }
          await fs.promises.mkdir(medicalReportsDir, { recursive: true, mode: 0o700 });
          const scanFilePath = path.resolve(medicalReportsDir, `${crypto.randomUUID()}.scan.pdf`);
          if (!scanFilePath.startsWith(path.resolve(medicalReportsDir) + path.sep)) {
            return rejectMedicalReportUpload(auth, req, res, 500, 'Medical report storage path is invalid.', 'invalid_scanner_path');
          }
          try {
            await fs.promises.writeFile(scanFilePath, pdfBuffer, { flag: 'wx', mode: 0o600 });
            try {
              await scanMedicalReport(scanFilePath);
              const scannedPdf = await fs.promises.readFile(scanFilePath);
              if (!scannedPdf.equals(pdfBuffer)) {
                const error = new Error('The malware scanner changed or removed the uploaded file.');
                error.code = 'MEDICAL_REPORT_SCAN_REJECTED';
                throw error;
              }
            } catch (error) {
              const unavailable = error.code === 'MEDICAL_REPORT_SCANNER_UNAVAILABLE' ||
                error.code === 'MEDICAL_REPORT_SCANNER_FAILED';
              return rejectMedicalReportUpload(
                auth,
                req,
                res,
                unavailable ? 503 : 422,
                unavailable
                  ? 'The malware scanner is unavailable. The report was not uploaded.'
                  : 'The file could not pass malware scanning and was not uploaded.',
                unavailable ? 'malware_scanner_unavailable' : 'malware_scan_rejected'
              );
            }
          } finally {
            try {
              await fs.promises.unlink(scanFilePath);
            } catch (error) {
              if (error.code !== 'ENOENT') throw error;
            }
          }
          try {
            await validatePdfBuffer(pdfBuffer);
          } catch (error) {
            const unavailable = error.code === 'MEDICAL_REPORT_PARSER_UNAVAILABLE';
            return rejectMedicalReportUpload(
              auth,
              req,
              res,
              unavailable ? 503 : 415,
              unavailable ? 'PDF structural validation is unavailable. Contact your system administrator.' : 'The uploaded file is not a structurally valid PDF.',
              unavailable ? 'pdf_parser_unavailable' : 'invalid_pdf_structure'
            );
          }
          try {
            await fs.promises.writeFile(filePath, encryptMedicalReportFile(pdfBuffer), { flag: 'wx', mode: 0o600 });
          } catch (error) {
            await fs.promises.unlink(filePath).catch(() => {});
            throw error;
          }

          const uploadedAt = new Date().toISOString();
          try {
            db.prepare(`
              INSERT INTO patient_medical_reports (
                ${medicalReportIdColumn}, patient_id, title, category, report_date, description, original_file_name,
                storage_key, ${medicalReportSizeColumn}, ${medicalReportUploaderColumn},
                uploaded_by_name, uploaded_by_role, uploaded_at
              ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            `).run(
              reportId, patient.id, title, category, reportDate, description, originalFileName,
              storageKey, pdfBuffer.length, auth.user.id, auth.user.full_name, auth.user.role_name, uploadedAt
            );
          } catch (error) {
            await fs.promises.unlink(filePath).catch(() => {});
            throw error;
          }

          writeAudit({
            action: 'Medical Report Uploaded',
            moduleName: 'Patient Medical Reports',
            recordId: reportId,
            user: auth.user,
            ipAddress: ip,
            details: { patient_code: patientCode, category, file_size_bytes: pdfBuffer.length },
          });
          return ok(res, 'Medical report uploaded successfully.', {
            id: reportId,
            patient_id: patient.id,
            title,
            category,
            report_date: reportDate,
            description,
            original_file_name: originalFileName,
            file_size_bytes: pdfBuffer.length,
            uploaded_by_id: auth.user.id,
            uploaded_by_name: auth.user.full_name,
            uploaded_by_role: auth.user.role_name,
            uploaded_at: uploadedAt,
          }, 201);
        }
      }

      const patientMatch = pathname.match(/^\/api\/patients\/([^/]+)\/?$/);
      if (req.method === 'GET' && pathname === '/api/patients/assignable-users/') {
        if (!requireRoles(auth, res, ['Administrator'], 'PATIENT-ASSIGNMENTS', req)) return;
        const patientCode = String(urlObj.searchParams.get('patient_code') || '').trim();
        const patient = db.prepare('SELECT id FROM patients WHERE patient_code = ?').get(patientCode);
        if (!patient) return fail(res, 'Patient not found.', 404);
        const users = db.prepare(`
          SELECT u.id, u.user_code, u.full_name, u.email, r.role_name,
            CASE WHEN pa.user_id IS NULL THEN 0 ELSE 1 END AS is_assigned
          FROM users u JOIN roles r ON r.id = u.role_id
          LEFT JOIN patient_assignments pa ON pa.user_id = u.id AND pa.patient_id = ?
          WHERE u.account_status = 'Active' AND r.role_name IN ('Doctor', 'Healthcare Staff')
          ORDER BY u.full_name
        `).all(patient.id);
        return ok(res, 'Eligible patient assignees retrieved.', users);
      }
      const assignmentMatch = pathname.match(/^\/api\/patients\/([^/]+)\/assignments\/?$/);
      if (req.method === 'PUT' && assignmentMatch) {
        if (!requireRoles(auth, res, ['Administrator'], 'PATIENT-ASSIGNMENTS', req)) return;
        if (!requireRecentReauth(auth, res)) return;
        const patient = db.prepare('SELECT id FROM patients WHERE patient_code = ? AND is_archived = 0').get(assignmentMatch[1]);
        if (!patient) return fail(res, 'Patient not found.', 404);
        const body = await readJsonBody(req);
        if (!Array.isArray(body.user_ids) || body.user_ids.some((id) => !Number.isInteger(id))) {
          return fail(res, 'user_ids must be an array of active Doctor or Healthcare Staff IDs.', 400);
        }
        const userIds = Array.from(new Set(body.user_ids));
        for (const userId of userIds) {
          const eligible = db.prepare(`
            SELECT u.id FROM users u JOIN roles r ON r.id = u.role_id
            WHERE u.id = ? AND u.account_status = 'Active' AND r.role_name IN ('Doctor', 'Healthcare Staff')
          `).get(userId);
          if (!eligible) return fail(res, 'Assignments are limited to active Doctors and Healthcare Staff.', 400);
        }
        const now = new Date().toISOString();
        db.exec('BEGIN IMMEDIATE');
        try {
          db.prepare('DELETE FROM patient_assignments WHERE patient_id = ?').run(patient.id);
          const insertAssignment = db.prepare(`
            INSERT INTO patient_assignments (patient_id, user_id, assigned_by_id, created_at)
            VALUES (?, ?, ?, ?)
          `);
          for (const userId of userIds) insertAssignment.run(patient.id, userId, auth.user.id, now);
          db.exec('COMMIT');
        } catch (error) {
          db.exec('ROLLBACK');
          throw error;
        }
        writeAudit({ action: 'Patient Access Assignments Updated', moduleName: 'Patient Management', recordId: assignmentMatch[1], user: auth.user, ipAddress: ip, details: { assigned_user_count: userIds.length } });
        return ok(res, 'Patient access assignments updated.', { patient_code: assignmentMatch[1], assigned_user_count: userIds.length });
      }
      if (req.method === 'GET' && (pathname === '/api/patients/' || pathname === '/api/patients')) {
        const rows = db.prepare('SELECT * FROM patients WHERE is_archived = 0 ORDER BY id DESC')
          .all().map(decryptPatient);
        writeAudit({ action: 'Patient Records Viewed', moduleName: 'Patient Management', recordId: String(rows.length), user: auth.user, ipAddress: ip });
        return ok(res, 'Patients retrieved.', { count: rows.length, results: rows });
      }
      if (req.method === 'POST' && (pathname === '/api/patients/' || pathname === '/api/patients')) {
        const body = await readJsonBody(req);
        const nameInput = body.patient_name === undefined ? body.name : body.patient_name;
        const name = typeof nameInput === 'string' ? nameInput.trim() : '';
        const age = Number(body.age);
        const gender = typeof body.gender === 'string' ? body.gender.trim() : 'Other';
        const statusInput = body.health_status === undefined ? body.status : body.health_status;
        const status = typeof statusInput === 'string' ? statusInput : 'Normal';
        const ward = body.ward === undefined ? '' : body.ward;
        const physician = body.attending_physician === undefined ? body.physician : body.attending_physician;
        const contactNumber = body.contact_number === undefined ? '' : body.contact_number;
        if (typeof ward !== 'string' || typeof contactNumber !== 'string' ||
            (physician !== undefined && typeof physician !== 'string')) {
          return fail(res, 'Ward, clinician, and contact number must be text.', 400);
        }
        const cleanWard = ward.trim();
        const cleanPhysician = String(physician || '').trim();
        const cleanContactNumber = contactNumber.trim();
        const hasControlCharacters = (value) => /[\u0000-\u001f\u007f]/.test(value);
        if (name.length < 2 || name.length > 120 || hasControlCharacters(name) ||
            !Number.isInteger(age) || age < 1 || age > 120 ||
            !['Male', 'Female', 'Other'].includes(gender) || !['Normal', 'Warning', 'Critical'].includes(status)) {
          return fail(res, 'Valid patient name, age, and gender are required.', 400);
        }
        if (cleanWard.length > 120 || cleanPhysician.length > 120 || cleanContactNumber.length > 32 ||
            [cleanWard, cleanPhysician, cleanContactNumber].some(hasControlCharacters)) {
          return fail(res, 'Ward, clinician, or contact details exceed the allowed format.', 400);
        }
        const maxId = db.prepare('SELECT COALESCE(MAX(id), 0) AS max_id FROM patients').get().max_id;
        const code = String(body.patient_code || `PAT-${1001 + maxId}`).trim();
        if (!/^[A-Za-z0-9_-]{1,24}$/.test(code)) return fail(res, 'Patient ID has an invalid format.', 400);
        if (db.prepare('SELECT id FROM patients WHERE patient_code = ?').get(code)) {
          return fail(res, 'Patient ID already exists.', 409);
        }
        const now = new Date().toISOString();
        db.prepare(`
          INSERT INTO patients (patient_code, patient_name, age, gender, ward, attending_physician, contact_number, health_status, is_archived, created_by_id, last_monitored_at, created_at, updated_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?)
        `).run(
          code,
          encryptValue(name),
          encryptValue(age),
          encryptValue(gender),
          encryptValue(cleanWard),
          encryptValue(cleanPhysician),
          encryptValue(cleanContactNumber),
          encryptValue(status),
          auth.user.id,
          now,
          now,
          now
        );
        const createdPatient = db.prepare('SELECT * FROM patients WHERE patient_code = ?').get(code);
        if (auth.user.role_name !== 'Administrator') {
          db.prepare('INSERT INTO patient_assignments (patient_id, user_id, assigned_by_id, created_at) VALUES (?, ?, ?, ?)')
            .run(createdPatient.id, auth.user.id, auth.user.id, now);
        }
        const patient = decryptPatient(createdPatient);
        writeAudit({ action: 'Patient Registered', moduleName: 'Patient Management', recordId: code, user: auth.user, ipAddress: ip });
        return ok(res, 'Patient registered successfully.', patient, 201);
      }
      if (patientMatch) {
        const patientRow = db.prepare('SELECT * FROM patients WHERE patient_code = ? AND is_archived = 0').get(patientMatch[1]);
        if (!patientRow) {
          logDeniedPatientAccess(auth, req);
          return fail(res, 'Patient not found.', 404);
        }
        if (!canAccessPatient(auth, patientRow.id, req)) return fail(res, 'Patient not found.', 404);
        const patient = decryptPatient(patientRow);
        writeAudit({ action: 'Patient Record Accessed', moduleName: 'Patient Management', recordId: patient.patient_code, user: auth.user, ipAddress: ip });

        if (req.method === 'GET') return ok(res, 'Patient retrieved.', patient);

        if (req.method === 'PUT' || req.method === 'PATCH') {
          const body = await readJsonBody(req);
          const nameInput = body.patient_name === undefined ? body.name : body.patient_name;
          const name = nameInput === undefined ? patient.patient_name : (typeof nameInput === 'string' ? nameInput.trim() : '');
          const age = body.age === undefined ? patient.age : Number(body.age);
          const gender = body.gender === undefined ? patient.gender : (typeof body.gender === 'string' ? body.gender.trim() : '');
          const statusInput = body.health_status === undefined ? body.status : body.health_status;
          const status = statusInput === undefined ? patient.health_status : (typeof statusInput === 'string' ? statusInput : '');
          const wardInput = body.ward === undefined ? patient.ward : body.ward;
          const physicianInput = body.attending_physician === undefined
            ? (body.physician === undefined ? patient.attending_physician : body.physician)
            : body.attending_physician;
          const contactInput = body.contact_number === undefined ? patient.contact_number : body.contact_number;
          if (typeof wardInput !== 'string' || typeof physicianInput !== 'string' || typeof contactInput !== 'string') {
            return fail(res, 'Ward, clinician, and contact number must be text.', 400);
          }
          const cleanWard = wardInput.trim();
          const cleanPhysician = physicianInput.trim();
          const cleanContactNumber = contactInput.trim();
          const hasControlCharacters = (value) => /[\u0000-\u001f\u007f]/.test(value);
          if (name.length < 2 || name.length > 120 || hasControlCharacters(name) ||
              !Number.isInteger(age) || age < 1 || age > 120 ||
              !['Male', 'Female', 'Other'].includes(gender) || !['Normal', 'Warning', 'Critical'].includes(status)) {
            return fail(res, 'Patient details contain invalid values.', 400);
          }
          if (cleanWard.length > 120 || cleanPhysician.length > 120 || cleanContactNumber.length > 32 ||
              [cleanWard, cleanPhysician, cleanContactNumber].some(hasControlCharacters)) {
            return fail(res, 'Ward, clinician, or contact details exceed the allowed format.', 400);
          }
          const now = new Date().toISOString();
          db.prepare(`
            UPDATE patients SET patient_name = ?, age = ?, gender = ?, ward = ?, attending_physician = ?,
              contact_number = ?, health_status = ?, updated_at = ? WHERE id = ?
          `).run(
            encryptValue(name), encryptValue(age), encryptValue(gender),
            encryptValue(cleanWard),
            encryptValue(cleanPhysician),
            encryptValue(cleanContactNumber),
            encryptValue(status), now, patient.id
          );
          const updated = decryptPatient(db.prepare('SELECT * FROM patients WHERE id = ?').get(patient.id));
          writeAudit({ action: 'Patient Updated', moduleName: 'Patient Management', recordId: patient.patient_code, user: auth.user, ipAddress: ip });
          return ok(res, 'Patient updated successfully.', updated);
        }
        if (req.method === 'DELETE') {
          const now = new Date().toISOString();
          db.prepare('UPDATE patients SET is_archived = 1, updated_at = ? WHERE id = ?').run(now, patient.id);
          writeAudit({ action: 'Patient Archived', moduleName: 'Patient Management', recordId: patient.patient_code, user: auth.user, ipAddress: ip });
          return ok(res, 'Patient archived. Monitoring history has been retained.', { patient_code: patient.patient_code });
        }
      }
    }

    const medicalReportFileMatch = pathname.match(/^\/api\/medical-reports\/([a-f0-9-]{36})\/(view|download)\/?$/i);
    if (medicalReportFileMatch && req.method === 'GET') {
      const auth = authenticateRequest(req, res);
      if (!auth) return;
      if (!requireRoles(auth, res, ['Administrator', 'Doctor', 'Healthcare Staff'], 'MEDICAL-REPORT-VIEW', req)) return;

      const report = db.prepare(`
        SELECT mr.*, mr.${medicalReportIdColumn} AS report_public_id,
          mr.${medicalReportUploaderColumn} AS uploaded_by_id, p.patient_code, p.is_archived
        FROM patient_medical_reports mr
        JOIN patients p ON p.id = mr.patient_id
        WHERE mr.${medicalReportIdColumn} = ?
      `).get(medicalReportFileMatch[1]);
      if (!report || report.is_archived) {
        logDeniedPatientAccess(auth, req);
        return fail(res, 'Medical report not found.', 404);
      }
      if (!canAccessPatient(auth, report.patient_id, req)) return fail(res, 'Medical report not found.', 404);

      const filePath = path.resolve(medicalReportsDir, `${report.storage_key}.enc`);
      if (!filePath.startsWith(path.resolve(medicalReportsDir) + path.sep)) {
        return fail(res, 'Medical report file is unavailable.', 404);
      }
      let pdfBuffer;
      try {
        pdfBuffer = await readMedicalReportFile(filePath);
      } catch (error) {
        if (error.code === 'ENOENT') return fail(res, 'Medical report file is unavailable.', 404);
        throw error;
      }

      const action = medicalReportFileMatch[2] === 'download'
        ? 'Medical Report Downloaded'
        : 'Medical Report Opened';
      writeAudit({
        action,
        moduleName: 'Patient Medical Reports',
        recordId: report.report_public_id,
        user: auth.user,
        ipAddress: ip,
        details: { patient_code: report.patient_code, uploaded_by_id: report.uploaded_by_id },
      });
      res.writeHead(200, {
        'Content-Type': 'application/pdf',
        'Content-Length': pdfBuffer.length,
        'Content-Disposition': `${medicalReportFileMatch[2] === 'download' ? 'attachment' : 'inline'}; filename="medical-report.pdf"`,
        'Cache-Control': 'private, no-store',
        'X-Content-Type-Options': 'nosniff',
        'X-Frame-Options': 'DENY',
        'Referrer-Policy': 'no-referrer',
        'Cross-Origin-Resource-Policy': 'same-origin',
      });
      return res.end(pdfBuffer);
    }

    // 10. Health Monitoring API (Administrator, Doctor, Healthcare Staff ONLY — Security Personnel Forbidden 403)
    if (pathname.startsWith('/api/health')) {
      const auth = authenticateRequest(req, res);
      if (!auth) return;
      if (!requireRoles(auth, res, ['Administrator', 'Doctor', 'Healthcare Staff'], 'HEALTH-READINGS', req)) return;

      if (req.method === 'GET' && pathname === '/api/health/readings/') {
        let sql = `
          SELECT hr.*, p.patient_code, p.patient_name, p.age, p.gender
          FROM health_readings hr JOIN patients p ON p.id = hr.patient_id
          WHERE p.is_archived = 0
        `;
        const params = [];
        const patientCode = String(urlObj.searchParams.get('patient_code') || '').trim();
        if (patientCode) {
          const targetPatient = db.prepare('SELECT id FROM patients WHERE patient_code = ? AND is_archived = 0').get(patientCode);
          if (!targetPatient) {
            logDeniedPatientAccess(auth, req);
            return fail(res, 'Patient not found.', 404);
          }
          if (!canAccessPatient(auth, targetPatient.id, req)) return fail(res, 'Patient not found.', 404);
          sql += ' AND p.patient_code = ?';
          params.push(patientCode);
        }
        sql += ' ORDER BY hr.recorded_at DESC, hr.id DESC';
        const rows = db.prepare(sql).all(...params)
          .map((row) => decryptReading(decryptPatient(row)));
        writeAudit({ action: 'Health Records Viewed', moduleName: 'Health Monitoring', recordId: patientCode || String(rows.length), user: auth.user, ipAddress: ip });
        return ok(res, 'Health readings retrieved.', { count: rows.length, results: rows });
      }
      if (req.method === 'POST' && pathname === '/api/health/readings/') {
        const body = await readJsonBody(req);
        const patientCode = String(body.patient_code || body.patientId || '').trim();
        const patientRow = db.prepare('SELECT * FROM patients WHERE patient_code = ? AND is_archived = 0').get(patientCode);
        if (!patientRow) {
          logDeniedPatientAccess(auth, req);
          return fail(res, 'Select an active patient before recording readings.', 404);
        }
        if (!canAccessPatient(auth, patientRow.id, req)) return fail(res, 'Select an active patient before recording readings.', 404);
        const patient = decryptPatient(patientRow);

        const reading = {
          heart_rate: Number(body.heart_rate === undefined ? body.heartRate : body.heart_rate),
          body_temperature: Number(body.body_temperature === undefined ? body.temperature : body.body_temperature),
          spo2_level: Number(body.spo2_level === undefined ? body.spo2 : body.spo2_level),
          systolic_bp: Number(body.systolic_bp === undefined ? body.systolicBP : body.systolic_bp),
          diastolic_bp: Number(body.diastolic_bp === undefined ? body.diastolicBP : body.diastolic_bp),
          respiratory_rate: Number(body.respiratory_rate === undefined ? body.respiratoryRate : body.respiratory_rate),
        };
        const ranges = {
          heart_rate: [20, 250],
          body_temperature: [30, 45],
          spo2_level: [40, 100],
          systolic_bp: [50, 280],
          diastolic_bp: [30, 180],
          respiratory_rate: [4, 70],
        };
        for (const [key, [min, max]] of Object.entries(ranges)) {
          if (!Number.isFinite(reading[key]) || reading[key] < min || reading[key] > max) {
            return fail(res, `Invalid ${key.replace(/_/g, ' ')} value.`, 400);
          }
        }
        if (reading.diastolic_bp >= reading.systolic_bp) {
          return fail(res, 'Systolic blood pressure must exceed diastolic pressure.', 400);
        }

        const now = new Date().toISOString();
        const analysis = evaluateHealthVitals(reading, now);
        const readingCode = `RD-${Date.now()}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
        db.exec('BEGIN IMMEDIATE');
        try {
          db.prepare(`
            INSERT INTO health_readings (reading_code, patient_id, heart_rate, body_temperature, spo2_level, systolic_bp, diastolic_bp, respiratory_rate, overall_risk_level, anomalies_json, recommended_action, recorded_by_id, recorded_at, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          `).run(
            readingCode, patient.id, encryptValue(reading.heart_rate), encryptValue(reading.body_temperature), encryptValue(reading.spo2_level),
            encryptValue(reading.systolic_bp), encryptValue(reading.diastolic_bp), encryptValue(reading.respiratory_rate), encryptValue(analysis.overall_risk_level),
            encryptValue(JSON.stringify(analysis.anomalies)), encryptValue(analysis.recommended_action), auth.user.id, now, now
          );
          db.prepare('UPDATE patients SET health_status = ?, last_monitored_at = ?, updated_at = ? WHERE id = ?')
            .run(encryptValue(analysis.overall_risk_level), now, now, patient.id);
          if (analysis.overall_risk_level !== 'Normal') {
            const alertCode = `ALT-H-${crypto.randomBytes(5).toString('hex').toUpperCase()}`;
            const values = `HR ${reading.heart_rate} BPM | Temp ${reading.body_temperature} °C | SpO2 ${reading.spo2_level}% | BP ${reading.systolic_bp}/${reading.diastolic_bp}`;
            db.prepare(`
              INSERT INTO alerts (alert_code, alert_type, patient_id, source_code, source_label, parameter, recorded_value, severity, description, recommendation, alert_status, is_read, created_at)
              VALUES (?, 'Health Alert', ?, ?, ?, ?, ?, ?, ?, ?, 'Open', 0, ?)
            `).run(
              alertCode, patient.id, readingCode, encryptValue(patient.patient_name), encryptValue(analysis.anomalies.join(', ')),
              encryptValue(values), encryptValue(analysis.overall_risk_level), encryptValue(`Clinical threshold analysis identified: ${analysis.anomalies.join('; ')}.`),
              encryptValue(analysis.recommended_action), now
            );
          }
          writeAudit({
            action: 'Health Reading Submitted',
            moduleName: 'Health Monitoring',
            recordId: readingCode,
            user: auth.user,
            ipAddress: ip,
            details: { patient_code: patient.patient_code, risk: analysis.overall_risk_level },
          });
          db.exec('COMMIT');
        } catch (err) {
          db.exec('ROLLBACK');
          throw err;
        }

        const saved = db.prepare(`
          SELECT hr.*, p.patient_code, p.patient_name, p.age, p.gender
          FROM health_readings hr JOIN patients p ON p.id = hr.patient_id
          WHERE hr.reading_code = ?
        `).get(readingCode);
        const decryptedSaved = decryptReading(decryptPatient(saved));
        return ok(res, 'Health reading analyzed and saved.', { reading: decryptedSaved, analysis }, 201);
      }
    }

    if (pathname === '/api/admin/security-monitoring/' || pathname === '/api/admin/security-monitoring') {
      const auth = authenticateRequest(req, res);
      if (!auth) return;
      if (!requireRoles(auth, res, ['Administrator'], 'ADMIN-SECURITY-MONITORING', req)) return;
      if (req.method !== 'GET') return fail(res, 'Method not allowed.', 405);

      const fromDate = String(urlObj.searchParams.get('from') || '').trim();
      const toDate = String(urlObj.searchParams.get('to') || '').trim();
      const activity = String(urlObj.searchParams.get('activity') || 'all').trim().toLowerCase();
      const validDate = (value) => /^\d{4}-\d{2}-\d{2}$/.test(value) &&
        Number.isFinite(Date.parse(`${value}T00:00:00.000Z`)) &&
        new Date(`${value}T00:00:00.000Z`).toISOString().slice(0, 10) === value;
      if ((fromDate && !validDate(fromDate)) || (toDate && !validDate(toDate))) {
        return fail(res, 'Date filters must use a valid YYYY-MM-DD date.', 400);
      }
      if (fromDate && toDate && fromDate > toDate) {
        return fail(res, 'The start date must not be after the end date.', 400);
      }
      const activityTypes = new Set(['all', 'login', 'patient', 'medical-report', 'alert']);
      if (!activityTypes.has(activity)) {
        return fail(res, 'Invalid activity filter.', 400);
      }

      const dateFilter = (column) => {
        let clause = '';
        const params = [];
        if (fromDate) {
          clause += ` AND date(${column}) >= date(?)`;
          params.push(fromDate);
        }
        if (toDate) {
          clause += ` AND date(${column}) <= date(?)`;
          params.push(toDate);
        }
        return { clause, params };
      };
      const loginEventTypes = [
        'Successful Login',
        'Failed Login',
        'Multiple Failed Logins',
        'Multiple Failed Login Attempts',
        'Failed MFA Verification',
        'Repeated MFA Failures',
        'Unusual Login Time',
        'Unusual Login Location',
      ];
      const loginAttemptActions = [
        'Login Step 1 Verified (OTP Sent via Email)',
        'Login Failed',
        'Pending Account Login Blocked',
        'Deactivated Account Login Blocked',
      ];
      const loginActivityActions = [...loginAttemptActions, 'User Logged In (MFA Verified)'];
      const eventPlaceholders = loginEventTypes.map(() => '?').join(', ');
      const attemptPlaceholders = loginAttemptActions.map(() => '?').join(', ');
      const loginActivityPlaceholders = loginActivityActions.map(() => '?').join(', ');
      const loginEventPredicate = `(event_type IN (${eventPlaceholders}) OR (event_type = 'Unauthorized Access' AND actor_identifier = 'OTP-VERIFY'))`;
      const securityDate = dateFilter('created_at');
      const loginAuditDate = dateFilter('timestamp');
      const loginSummary = db.prepare(`
        SELECT
          COUNT(CASE WHEN action IN (${attemptPlaceholders}) THEN 1 END) AS total_login_attempts,
          COUNT(CASE WHEN action = 'Login Failed' THEN 1 END) AS failed_login_attempts
        FROM audit_logs
        WHERE module_name = 'Authentication'
          AND action IN (${loginActivityPlaceholders})${loginAuditDate.clause}
      `).get(...loginAttemptActions, ...loginActivityActions, ...loginAuditDate.params);
      const suspiciousLoginSummary = db.prepare(`
        SELECT COUNT(*) AS count
        FROM security_events
        WHERE event_code NOT IN ('SEC-3001', 'SEC-3002')
          AND activity_status = 'Suspicious'
          AND ${loginEventPredicate}${securityDate.clause}
      `).get(...loginEventTypes, ...securityDate.params);

      const patientDate = dateFilter('timestamp');
      const patientAccess = db.prepare(`
        SELECT log_id AS id, actor_identifier AS actor, action, record_id, ip_address,
          status, timestamp, description
        FROM audit_logs
        WHERE module_name = 'Patient Management'
          AND action IN ('Patient Records Viewed', 'Patient Record Accessed')${patientDate.clause}
        ORDER BY audit_logs.id DESC
        LIMIT 100
      `).all(...patientDate.params);

      const reportDate = dateFilter('timestamp');
      const reportActivity = db.prepare(`
        SELECT log_id AS id, actor_identifier AS actor, action, record_id, ip_address,
          status, timestamp, description
        FROM audit_logs
        WHERE module_name = 'Patient Medical Reports'
          AND action IN ('Medical Report Uploaded', 'Medical Report Opened', 'Medical Report Downloaded')${reportDate.clause}
        ORDER BY audit_logs.id DESC
        LIMIT 100
      `).all(...reportDate.params);

      const alertDate = dateFilter('a.created_at');
      const recentAlerts = db.prepare(`
        SELECT a.alert_code AS id, a.source_label AS actor, a.source_code AS record_id,
          a.severity, a.description, a.alert_status AS status, a.created_at AS timestamp,
          se.ip_address
        FROM alerts a
        LEFT JOIN security_events se ON se.id = a.event_id
        WHERE a.alert_type = 'Security Alert' AND a.alert_code <> 'ALT-S201'${alertDate.clause}
        ORDER BY a.id DESC
        LIMIT 10
      `).all(...alertDate.params);

      const loginDate = dateFilter('timestamp');
      const loginActivities = db.prepare(`
        SELECT log_id AS id, actor_identifier AS actor, action, record_id,
          ip_address, status, timestamp, description
        FROM audit_logs
        WHERE module_name = 'Authentication'
          AND action IN (${loginActivityPlaceholders})${loginDate.clause}
        ORDER BY audit_logs.id DESC
        LIMIT 100
      `).all(...loginActivityActions, ...loginDate.params)
        .map((row) => ({ ...row, category: 'login' }));
      const suspiciousLogins = db.prepare(`
        SELECT event_code AS id, actor_identifier AS actor, event_type AS action, '' AS record_id,
          ip_address, activity_status AS status, risk_level AS severity,
          created_at AS timestamp, activity_description AS description
        FROM security_events
        WHERE event_code NOT IN ('SEC-3001', 'SEC-3002')
          AND activity_status = 'Suspicious'
          AND ${loginEventPredicate}${securityDate.clause}
        ORDER BY security_events.id DESC
        LIMIT 100
      `).all(...loginEventTypes, ...securityDate.params)
        .map((row) => ({ ...row, category: 'login' }));
      const patientActivities = patientAccess.map((row) => ({ ...row, category: 'patient' }));
      const reportActivities = reportActivity.map((row) => ({ ...row, category: 'medical-report' }));
      const alertActivities = recentAlerts.map((row) => ({
        ...row,
        action: `${row.severity} Security Alert`,
        category: 'alert',
      }));
      const activities = [...loginActivities, ...patientActivities, ...reportActivities, ...alertActivities]
        .sort((a, b) => Date.parse(b.timestamp) - Date.parse(a.timestamp))
        .filter((row) => activity === 'all' || row.category === activity)
        .slice(0, 100);

      const patientCount = db.prepare(`
        SELECT COUNT(*) AS count FROM audit_logs
        WHERE module_name = 'Patient Management'
          AND action IN ('Patient Records Viewed', 'Patient Record Accessed')${patientDate.clause}
      `).get(...patientDate.params).count;
      const reportCount = db.prepare(`
        SELECT COUNT(*) AS count FROM audit_logs
        WHERE module_name = 'Patient Medical Reports'
          AND action IN ('Medical Report Uploaded', 'Medical Report Opened', 'Medical Report Downloaded')${reportDate.clause}
      `).get(...reportDate.params).count;
      const alertCount = db.prepare(`
        SELECT COUNT(*) AS count FROM alerts a
        WHERE a.alert_type = 'Security Alert' AND a.alert_code <> 'ALT-S201'${alertDate.clause}
      `).get(...alertDate.params).count;

      return ok(res, 'Administrator security monitoring data retrieved.', {
        period: { from: fromDate || null, to: toDate || null },
        summary: {
          total_login_attempts: loginSummary.total_login_attempts,
          failed_login_attempts: loginSummary.failed_login_attempts,
          suspicious_login_activities: suspiciousLoginSummary.count,
          patient_record_accesses: patientCount,
          medical_report_actions: reportCount,
          security_alerts: alertCount,
        },
        suspicious_logins: suspiciousLogins,
        patient_access: patientAccess,
        medical_report_activity: reportActivity,
        recent_alerts: recentAlerts,
        activities,
      });
    }

    // 11. Security Monitoring API (Administrator & Security Personnel ONLY — Doctor/Staff Forbidden 403)
    if (pathname.startsWith('/api/security')) {
      const auth = authenticateRequest(req, res);
      if (!auth) return;
      const securityRoles = req.method === 'GET'
        ? ['Administrator', 'Security Personnel', 'Auditor']
        : ['Administrator', 'Security Personnel'];
      if (!requireRoles(auth, res, securityRoles, 'SECURITY-EVENTS', req)) return;

      if (req.method === 'GET' && pathname === '/api/security/events/') {
        const rows = db.prepare(`
          SELECT se.*,
            COALESCE((
              SELECT json_extract(al.details_json, '$.review_status')
              FROM audit_logs al
              WHERE al.record_id = se.event_code AND al.action = 'Security Event Reviewed'
              ORDER BY al.id DESC LIMIT 1
            ), CASE WHEN se.activity_status = 'Suspicious' THEN 'Review Pending' ELSE 'Verified' END) AS review_status
          FROM security_events se ORDER BY se.id DESC
        `).all();
        return ok(res, 'Security events retrieved.', { count: rows.length, results: rows });
      }
      if (req.method === 'POST' && pathname === '/api/security/events/analyze/') {
        const body = await readJsonBody(req);
        if (!Array.isArray(body.events) || !body.events.length || body.events.length > 500) {
          return fail(res, 'Provide between 1 and 500 security events for analysis.', 400);
        }
        const imported = [];
        const now = new Date().toISOString();
        db.exec('BEGIN IMMEDIATE');
        try {
          for (const event of body.events) {
            const userId = String(event.userId || event.actor_identifier || 'UNKNOWN').trim().slice(0, 120);
            const ipAddress = String(event.ipAddress || '').trim();
            const accessType = String(event.accessType || 'Web Portal').trim().slice(0, 80);
            const timestamp = String(event.timestamp || '').trim();
            const failedAttempts = Number(event.failedAttempts);
            const requestFrequency = Number(event.requestFrequency);
            if (!userId || !ipAddress || ipAddress.length > 45 || /[\r\n]/.test(ipAddress) ||
                !Number.isFinite(Date.parse(timestamp)) || !Number.isInteger(failedAttempts) || failedAttempts < 0 ||
                failedAttempts > 10000 || !Number.isFinite(requestFrequency) || requestFrequency < 0 || requestFrequency > 100000) {
              throw Object.assign(new Error('One or more uploaded security events contain invalid values.'), { code: 'SECURITY_EVENT_INVALID' });
            }

            const hourMatch = timestamp.match(/\b(\d{2}):\d{2}/);
            const hour = hourMatch ? Number(hourMatch[1]) : 12;
            const offHours = hour <= 4;
            const isExternal = !/^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(ipAddress);
            const sensitiveResource = /admin|ehr|export|role|ssh|config/i.test(accessType);
            const behaviours = [];
            if (failedAttempts >= 5) behaviours.push(`Repeated failed logins (${failedAttempts})`);
            if (requestFrequency >= 100) behaviours.push(`High request frequency (${requestFrequency} req/min)`);
            else if (requestFrequency >= 50) behaviours.push(`Elevated request rate (${requestFrequency} req/min)`);
            if (offHours) behaviours.push('Off-hours access');
            if (isExternal && sensitiveResource) behaviours.push('External IP targeting a sensitive resource');
            else if (isExternal && failedAttempts > 0) behaviours.push('Failed authentication from an external IP');

            const riskLevel = failedAttempts >= 6 && isExternal && sensitiveResource
              ? 'Critical Risk'
              : failedAttempts >= 6 || requestFrequency >= 100
                ? 'High Risk'
                : failedAttempts >= 2 || requestFrequency >= 50 || (offHours && isExternal)
                  ? 'Medium Risk'
                  : 'Low Risk';
            const activityStatus = riskLevel === 'Low Risk' ? 'Normal' : 'Suspicious';
            const eventType = failedAttempts > 0
              ? (sensitiveResource && isExternal ? 'Unauthorized Access Attempt' : 'Failed Login')
              : requestFrequency >= 50 ? 'Unusual Access Frequency' : 'Imported Security Event';
            const eventCode = `SEC-CSV-${Date.now()}-${crypto.randomBytes(4).toString('hex').toUpperCase()}`;
            const description = behaviours.length ? behaviours.join('; ') : 'No configured rule-based indicators were triggered.';
            const matchingUser = db.prepare('SELECT id FROM users WHERE user_code = ?').get(userId);
            const inserted = db.prepare(`
              INSERT INTO security_events (event_code, user_id, actor_identifier, ip_address, event_type, login_timestamp, failed_attempts, access_type, request_frequency, activity_status, risk_level, activity_description, created_at)
              VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            `).run(
              eventCode, matchingUser ? matchingUser.id : null, userId, ipAddress, eventType, timestamp,
              failedAttempts, accessType, Math.round(requestFrequency), activityStatus, riskLevel, description, now
            );
            if (activityStatus === 'Suspicious') {
              const alertCode = `ALT-S-${crypto.randomBytes(5).toString('hex').toUpperCase()}`;
              db.prepare(`
                INSERT INTO alerts (alert_code, alert_type, event_id, source_code, source_label, parameter, recorded_value, severity, description, recommendation, alert_status, is_read, created_at)
                VALUES (?, 'Security Alert', ?, ?, ?, ?, ?, ?, ?, ?, 'Open', 0, ?)
              `).run(
                alertCode, inserted.lastInsertRowid, eventCode, `${userId} (${ipAddress})`, eventType,
                `${failedAttempts} failures | ${Math.round(requestFrequency)} req/min`, riskLevel === 'Critical Risk' || riskLevel === 'High Risk' ? 'Critical' : 'Warning',
                description, 'Review the source event and validate the account and session activity.', now
              );
            }
            imported.push(eventCode);
          }
          writeAudit({
            action: 'Security CSV Analysis Stored',
            moduleName: 'Cybersecurity Analysis',
            recordId: `${imported.length} events`,
            user: auth.user,
            ipAddress: ip,
            details: { imported_count: imported.length },
          });
          db.exec('COMMIT');
        } catch (err) {
          db.exec('ROLLBACK');
          if (err.code === 'SECURITY_EVENT_INVALID') return fail(res, err.message, 400);
          throw err;
        }
        const placeholders = imported.map(() => '?').join(',');
        const rows = db.prepare(`SELECT * FROM security_events WHERE event_code IN (${placeholders}) ORDER BY id DESC`).all(...imported);
        return ok(res, 'Security events analyzed and saved.', { count: rows.length, results: rows }, 201);
      }

      const reviewMatch = pathname.match(/^\/api\/security\/events\/([^/]+)\/review\/?$/);
      if (req.method === 'PATCH' && reviewMatch) {
        const event = db.prepare('SELECT event_code FROM security_events WHERE event_code = ?').get(reviewMatch[1]);
        if (!event) return fail(res, 'Security event not found.', 404);
        const body = await readJsonBody(req);
        const reviewStatus = String(body.status || '');
        if (!['Review Pending', 'Verified', 'Flagged', 'Blocked', 'Investigating', 'Resolved'].includes(reviewStatus)) {
          return fail(res, 'Invalid security review status.', 400);
        }
        writeAudit({
          action: 'Security Event Reviewed',
          moduleName: 'Cybersecurity Analysis',
          recordId: event.event_code,
          user: auth.user,
          ipAddress: ip,
          details: { review_status: reviewStatus, note: String(body.note || '').slice(0, 500) },
        });
        const updated = db.prepare(`
          SELECT se.*,
            (SELECT json_extract(al.details_json, '$.review_status') FROM audit_logs al
             WHERE al.record_id = se.event_code AND al.action = 'Security Event Reviewed'
             ORDER BY al.id DESC LIMIT 1) AS review_status
          FROM security_events se WHERE se.event_code = ?
        `).get(event.event_code);
        return ok(res, 'Security event review saved.', updated);
      }
    }

    // 12. Alerts API (Role-scoped)
    if (pathname.startsWith('/api/alerts')) {
      const auth = authenticateRequest(req, res);
      if (!auth) return;
      if (!requireRoles(auth, res, ['Administrator', 'Doctor', 'Healthcare Staff', 'Security Personnel'], 'ALERTS', req)) return;
      if (req.method === 'GET' && (pathname === '/api/alerts/' || pathname === '/api/alerts')) {
        const role = auth.user.role_name;
        const rows = db.prepare(`
          SELECT a.*, p.patient_code, p.patient_name,
            se.actor_identifier, se.ip_address, se.event_type
          FROM alerts a
          LEFT JOIN patients p ON p.id = a.patient_id
          LEFT JOIN security_events se ON se.id = a.event_id
          ORDER BY a.id DESC
        `).all().filter((a) => role === 'Administrator' ||
          (role === 'Security Personnel' ? a.alert_type === 'Security Alert'
            : a.alert_type === 'Health Alert'))
          .map((row) => decryptAlert(decryptPatient(row)));
        writeAudit({ action: 'Alerts Viewed', moduleName: 'Alerts', recordId: String(rows.length), user: auth.user, ipAddress: ip });
        return ok(res, 'Alerts retrieved.', { count: rows.length, results: rows });
      }
      if (req.method === 'POST' && pathname === '/api/alerts/mark-all-read/') {
        const role = auth.user.role_name;
        let sql = 'UPDATE alerts SET is_read = 1 WHERE is_read = 0';
        const params = [];
        if (role === 'Security Personnel') sql += " AND alert_type = 'Security Alert'";
        else if (role !== 'Administrator') sql += " AND alert_type = 'Health Alert'";
        const result = db.prepare(sql).run(...params);
        writeAudit({ action: 'Alerts Marked Read', moduleName: 'Alerts', recordId: String(result.changes), user: auth.user, ipAddress: ip });
        return ok(res, 'Visible alerts marked as read.', { updated: result.changes });
      }
      const alertMatch = pathname.match(/^\/api\/alerts\/([^/]+)\/?$/);
      if (req.method === 'PATCH' && alertMatch) {
        const alertRow = db.prepare('SELECT * FROM alerts WHERE alert_code = ?').get(alertMatch[1]);
        if (!alertRow) {
          if (['Doctor', 'Healthcare Staff'].includes(auth.user.role_name)) logDeniedPatientAccess(auth, req);
          return fail(res, 'Alert not found.', 404);
        }
        const alert = decryptAlert(alertRow);
        if (alert.alert_type === 'Health Alert' && !canAccessPatient(auth, alert.patient_id, req)) return fail(res, 'Alert not found.', 404);
        const permitted = alert.alert_type === 'Health Alert'
          ? ['Administrator', 'Doctor', 'Healthcare Staff']
          : ['Administrator', 'Security Personnel'];
        if (!requireRoles(auth, res, permitted, 'UPDATE-ALERT', req)) return;
        const body = await readJsonBody(req);
        const nextStatus = body.status === undefined ? alert.alert_status : String(body.status);
        const nextRead = body.is_read === undefined ? Boolean(alert.is_read) : Boolean(body.is_read);
        const note = body.note === undefined ? alert.resolution_notes : String(body.note).slice(0, 500);
        if (!['Open', 'Acknowledged', 'Resolved'].includes(nextStatus)) return fail(res, 'Invalid alert status.', 400);
        const now = new Date().toISOString();
        db.prepare(`
          UPDATE alerts SET alert_status = ?, is_read = ?, resolution_notes = ?,
            acknowledged_by_id = CASE WHEN ? = 'Acknowledged' THEN ? ELSE acknowledged_by_id END,
            resolved_by_id = CASE WHEN ? = 'Resolved' THEN ? ELSE resolved_by_id END,
            resolved_at = CASE WHEN ? = 'Resolved' THEN COALESCE(resolved_at, ?) ELSE NULL END
          WHERE id = ?
        `).run(nextStatus, nextRead ? 1 : 0, alert.alert_type === 'Health Alert' ? encryptValue(note) : note,
          nextStatus, auth.user.id, nextStatus, auth.user.id, nextStatus, now, alert.id);
        writeAudit({
          action: 'Alert Updated',
          moduleName: alert.alert_type === 'Health Alert' ? 'Health Alerts' : 'Security Alerts',
          recordId: alert.alert_code,
          user: auth.user,
          ipAddress: ip,
          details: { status: nextStatus, is_read: nextRead },
        });
        return ok(res, 'Alert updated successfully.', decryptAlert(db.prepare('SELECT * FROM alerts WHERE id = ?').get(alert.id)));
      }
    }

    if (req.method === 'GET' && pathname === '/api/reports/export/') {
      const auth = authenticateRequest(req, res);
      if (!auth) return;
      if (!requireRoles(auth, res, ['Administrator', 'Doctor', 'Healthcare Staff', 'Security Personnel'], 'REPORT-EXPORT', req)) return;
      if (!requireRecentReauth(auth, res)) return;

      const role = auth.user.role_name;
      const canClinical = ['Administrator', 'Doctor', 'Healthcare Staff'].includes(role);
      const canSecurity = ['Administrator', 'Security Personnel'].includes(role);
      const reportType = String(urlObj.searchParams.get('report_type') || 'combined');
      const format = String(urlObj.searchParams.get('format') || 'csv').toLowerCase();
      const startDate = String(urlObj.searchParams.get('start_date') || '');
      const endDate = String(urlObj.searchParams.get('end_date') || '');
      const patientCode = String(urlObj.searchParams.get('patient_code') || '').trim();
      if (!['combined', 'health', 'security'].includes(reportType) || !['csv', 'xlsx'].includes(format)) {
        return fail(res, 'Invalid report type or export format.', 400);
      }
      if (!isIsoDate(startDate) || !isIsoDate(endDate) || (startDate && endDate && startDate > endDate)) {
        return fail(res, 'Date filters must be valid and the start date must not follow the end date.', 400);
      }
      if ((reportType === 'health' && !canClinical) || (reportType === 'security' && !canSecurity) ||
          (patientCode && !canClinical)) {
        return fail(res, 'Your role is not permitted to export the requested data.', 403);
      }

      const includeClinical = canClinical && reportType !== 'security';
      const includeSecurity = canSecurity && reportType !== 'health';
      const dateConditions = (column, params) => {
        const conditions = [];
        if (startDate) {
          conditions.push(`substr(${column}, 1, 10) >= ?`);
          params.push(startDate);
        }
        if (endDate) {
          conditions.push(`substr(${column}, 1, 10) <= ?`);
          params.push(endDate);
        }
        return conditions;
      };

      let patients = [];
      let readings = [];
      let alerts = [];
      let securityEvents = [];
      if (includeClinical) {
        const patientParams = [];
        const patientWhere = ['is_archived = 0', ...dateConditions('last_monitored_at', patientParams)];
        if (patientCode) {
          patientWhere.push('patient_code = ?');
          patientParams.push(patientCode);
        }
        patients = db.prepare(`SELECT * FROM patients WHERE ${patientWhere.join(' AND ')} ORDER BY id`).all(...patientParams).map(decryptPatient);

        const readingParams = [];
        const readingWhere = ['p.is_archived = 0', ...dateConditions('hr.recorded_at', readingParams)];
        if (patientCode) {
          readingWhere.push('p.patient_code = ?');
          readingParams.push(patientCode);
        }
        readings = db.prepare(`
          SELECT hr.*, p.patient_code, p.patient_name, p.age, p.gender, p.ward,
            p.attending_physician, p.contact_number, p.health_status
          FROM health_readings hr JOIN patients p ON p.id = hr.patient_id
          WHERE ${readingWhere.join(' AND ')}
          ORDER BY hr.recorded_at DESC, hr.id DESC
        `).all(...readingParams).map((row) => decryptReading(decryptPatient(row)));
      }

      const alertParams = [];
      const alertWhere = ['1 = 1', ...dateConditions('a.created_at', alertParams)];
      const visibleTypes = [];
      if (includeClinical) visibleTypes.push("'Health Alert'");
      if (includeSecurity) visibleTypes.push("'Security Alert'");
      if (!visibleTypes.length) return fail(res, 'No exportable data is available for this role.', 403);
      alertWhere.push(`a.alert_type IN (${visibleTypes.join(', ')})`);
      if (patientCode && includeClinical) {
        alertWhere.push("(a.patient_id IN (SELECT id FROM patients WHERE patient_code = ?) OR a.alert_type = 'Security Alert')");
        alertParams.push(patientCode);
      }
      alerts = db.prepare(`
        SELECT a.*, p.patient_code, p.patient_name, se.actor_identifier, se.ip_address, se.event_type
        FROM alerts a
        LEFT JOIN patients p ON p.id = a.patient_id
        LEFT JOIN security_events se ON se.id = a.event_id
        WHERE ${alertWhere.join(' AND ')}
        ORDER BY a.created_at DESC, a.id DESC
      `).all(...alertParams);
      alerts = alerts.map((row) => decryptAlert(decryptPatient(row)));

      if (patientCode && includeClinical && !patients.some((patient) => patient.patient_code === patientCode)) {
        logDeniedPatientAccess(auth, req);
        return fail(res, 'Patient not found.', 404);
      }

      if (includeSecurity) {
        const eventParams = [];
        const eventWhere = dateConditions('login_timestamp', eventParams);
        securityEvents = db.prepare(`
          SELECT se.*,
            COALESCE((
              SELECT json_extract(al.details_json, '$.review_status')
              FROM audit_logs al
              WHERE al.record_id = se.event_code AND al.action = 'Security Event Reviewed'
              ORDER BY al.id DESC LIMIT 1
            ), CASE WHEN se.activity_status = 'Suspicious' THEN 'Review Pending' ELSE 'Verified' END) AS review_status
          FROM security_events se
          ${eventWhere.length ? 'WHERE ' + eventWhere.join(' AND ') : ''}
          ORDER BY se.login_timestamp DESC, se.id DESC
        `).all(...eventParams);
      }

      const columns = [
        { header: 'Record Type', key: 'record_type' },
        { header: 'Patient ID', key: 'patient_code' },
        { header: 'Patient Name', key: 'patient_name' },
        { header: 'Age', key: 'age' },
        { header: 'Gender', key: 'gender' },
        { header: 'Ward', key: 'ward' },
        { header: 'Attending Physician', key: 'attending_physician' },
        { header: 'Contact Number', key: 'contact_number' },
        { header: 'Health Status', key: 'health_status' },
        { header: 'Reading ID', key: 'reading_code' },
        { header: 'Recorded At', key: 'recorded_at' },
        { header: 'Heart Rate (BPM)', key: 'heart_rate' },
        { header: 'Temperature (C)', key: 'body_temperature' },
        { header: 'SpO2 (%)', key: 'spo2_level' },
        { header: 'Systolic BP', key: 'systolic_bp' },
        { header: 'Diastolic BP', key: 'diastolic_bp' },
        { header: 'Respiratory Rate', key: 'respiratory_rate' },
        { header: 'Analysis Result', key: 'overall_risk_level' },
        { header: 'Detected Anomalies', key: 'anomalies' },
        { header: 'Recommended Action', key: 'recommended_action' },
        { header: 'Alert ID', key: 'alert_code' },
        { header: 'Alert Type', key: 'alert_type' },
        { header: 'Alert Parameter', key: 'parameter' },
        { header: 'Alert Severity', key: 'severity' },
        { header: 'Alert Status', key: 'alert_status' },
        { header: 'Alert Description', key: 'alert_description' },
        { header: 'Security Event ID', key: 'event_code' },
        { header: 'Actor', key: 'actor_identifier' },
        { header: 'Source IP', key: 'ip_address' },
        { header: 'Event Type', key: 'event_type' },
        { header: 'Failed Attempts', key: 'failed_attempts' },
        { header: 'Access Type', key: 'access_type' },
        { header: 'Request Frequency', key: 'request_frequency' },
        { header: 'Activity Status', key: 'activity_status' },
        { header: 'Risk Level', key: 'risk_level' },
        { header: 'Security Description', key: 'activity_description' },
      ];
      const blankRecord = (recordType) => Object.assign(
        Object.fromEntries(columns.map((column) => [column.key, ''])),
        { record_type: recordType }
      );
      const csvRows = [];
      for (const patient of patients) {
        const record = blankRecord('Patient');
        Object.assign(record, {
          patient_code: patient.patient_code, patient_name: patient.patient_name, age: patient.age,
          gender: patient.gender, ward: patient.ward, attending_physician: patient.attending_physician,
          contact_number: patient.contact_number, health_status: patient.health_status,
        });
        csvRows.push(record);
      }
      for (const reading of readings) {
        const record = blankRecord('Health Reading');
        Object.assign(record, reading, { anomalies: reading.anomalies.join('; ') });
        csvRows.push(record);
      }
      for (const alert of alerts) {
        const record = blankRecord('Alert');
        Object.assign(record, {
          patient_code: alert.patient_code || '', patient_name: alert.patient_name || '',
          alert_code: alert.alert_code, alert_type: alert.alert_type, parameter: alert.parameter,
          severity: alert.severity, alert_status: alert.alert_status, alert_description: alert.description,
          event_code: alert.event_code || '', actor_identifier: alert.actor_identifier || '',
          ip_address: alert.ip_address || '', event_type: alert.event_type || '',
        });
        csvRows.push(record);
      }
      for (const event of securityEvents) {
        const record = blankRecord('Security Event');
        Object.assign(record, event);
        csvRows.push(record);
      }

      writeAudit({
        action: 'Report Exported',
        moduleName: 'Reports',
        recordId: `${reportType}:${format}`,
        user: auth.user,
        ipAddress: ip,
        details: { report_type: reportType, format, patient_filter_applied: Boolean(patientCode), row_count: csvRows.length },
      });

      if (format === 'csv') {
        const csv = '\uFEFF' + [
          columns.map((column) => csvEscape(column.header)).join(','),
          ...csvRows.map((row) => columns.map((column) => csvEscape(row[column.key])).join(',')),
        ].join('\r\n');
        res.writeHead(200, {
          'Content-Type': 'text/csv; charset=utf-8',
          'Content-Disposition': 'attachment; filename="medshield_report.csv"',
          'Cache-Control': 'no-store',
          'X-Content-Type-Options': 'nosniff',
        });
        return res.end(csv);
      }

      const workbook = new ExcelJS.Workbook();
      workbook.creator = 'MedShield AI';
      workbook.created = new Date();
      if (includeClinical) {
        const patientSheet = workbook.addWorksheet('Patients');
        patientSheet.columns = [
          { header: 'Patient ID', key: 'patient_code', width: 18 },
          { header: 'Patient Name', key: 'patient_name', width: 28 },
          { header: 'Age', key: 'age', width: 10 },
          { header: 'Gender', key: 'gender', width: 14 },
          { header: 'Ward', key: 'ward', width: 24 },
          { header: 'Attending Physician', key: 'attending_physician', width: 26 },
          { header: 'Contact Number', key: 'contact_number', width: 20 },
          { header: 'Health Status', key: 'health_status', width: 16 },
          { header: 'Last Monitored', key: 'last_monitored_at', width: 26 },
          { header: 'Registered', key: 'created_at', width: 26 },
        ];
        patientSheet.addRows(patients);

        const readingSheet = workbook.addWorksheet('Health Readings');
        readingSheet.columns = [
          { header: 'Reading ID', key: 'reading_code', width: 24 },
          { header: 'Patient ID', key: 'patient_code', width: 18 },
          { header: 'Patient Name', key: 'patient_name', width: 28 },
          { header: 'Age', key: 'age', width: 10 },
          { header: 'Gender', key: 'gender', width: 14 },
          { header: 'Ward', key: 'ward', width: 24 },
          { header: 'Health Status', key: 'overall_risk_level', width: 16 },
          { header: 'Heart Rate (BPM)', key: 'heart_rate', width: 18 },
          { header: 'Temperature (C)', key: 'body_temperature', width: 18 },
          { header: 'SpO2 (%)', key: 'spo2_level', width: 14 },
          { header: 'Systolic BP', key: 'systolic_bp', width: 14 },
          { header: 'Diastolic BP', key: 'diastolic_bp', width: 14 },
          { header: 'Respiratory Rate', key: 'respiratory_rate', width: 18 },
          { header: 'Detected Anomalies', key: 'anomalies', width: 48 },
          { header: 'Recommended Action', key: 'recommended_action', width: 70 },
          { header: 'Recorded At', key: 'recorded_at', width: 26 },
        ];
        readingSheet.addRows(readings.map((row) => ({ ...row, anomalies: row.anomalies.join('; ') })));
      }
      const alertSheet = workbook.addWorksheet('Alerts');
      alertSheet.columns = [
        { header: 'Alert ID', key: 'alert_code', width: 22 },
        { header: 'Type', key: 'alert_type', width: 18 },
        { header: 'Patient ID', key: 'patient_code', width: 18 },
        { header: 'Patient Name', key: 'patient_name', width: 28 },
        { header: 'Source', key: 'source_code', width: 28 },
        { header: 'Parameter', key: 'parameter', width: 36 },
        { header: 'Recorded Value', key: 'recorded_value', width: 48 },
        { header: 'Severity', key: 'severity', width: 16 },
        { header: 'Status', key: 'alert_status', width: 16 },
        { header: 'Description', key: 'description', width: 64 },
        { header: 'Recommendation', key: 'recommendation', width: 64 },
        { header: 'Created At', key: 'created_at', width: 26 },
      ];
      alertSheet.addRows(alerts);
      if (includeSecurity) {
        const securitySheet = workbook.addWorksheet('Security Events');
        securitySheet.columns = [
          { header: 'Event ID', key: 'event_code', width: 24 },
          { header: 'Actor', key: 'actor_identifier', width: 28 },
          { header: 'IP Address', key: 'ip_address', width: 20 },
          { header: 'Event Type', key: 'event_type', width: 30 },
          { header: 'Timestamp', key: 'login_timestamp', width: 26 },
          { header: 'Failed Attempts', key: 'failed_attempts', width: 18 },
          { header: 'Access Type', key: 'access_type', width: 32 },
          { header: 'Request Frequency', key: 'request_frequency', width: 20 },
          { header: 'Activity Status', key: 'activity_status', width: 18 },
          { header: 'Risk Level', key: 'risk_level', width: 18 },
          { header: 'Description', key: 'activity_description', width: 64 },
          { header: 'Review Status', key: 'review_status', width: 20 },
        ];
        securitySheet.addRows(securityEvents);
      }
      for (const sheet of workbook.worksheets) {
        sheet.getRow(1).font = { bold: true, color: { argb: 'FFFFFFFF' } };
        sheet.getRow(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF142D4E' } };
        sheet.views = [{ state: 'frozen', ySplit: 1 }];
        sheet.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: sheet.columnCount } };
      }
      const buffer = await workbook.xlsx.writeBuffer();
      res.writeHead(200, {
        'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        'Content-Disposition': 'attachment; filename="medshield_report.xlsx"',
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
      });
      return res.end(Buffer.from(buffer));
    }

    // 13. System Settings API (Administrator ONLY)
    if (pathname.startsWith('/api/core/settings')) {
      const auth = authenticateRequest(req, res);
      if (!auth) return;
      if (!requireRoles(auth, res, ['Administrator'], 'SYSTEM-SETTINGS', req)) return;
      if (req.method === 'GET') {
        const rows = db.prepare('SELECT * FROM system_settings ORDER BY setting_key').all();
        return ok(res, 'Settings retrieved.', rows);
      }
      if (req.method === 'PUT') {
        const body = await readJsonBody(req);
        const key = String(body.setting_key || '').trim();
        if (!key) return fail(res, 'setting_key is required.', 400);
        const now = new Date().toISOString();
        db.prepare(`
          INSERT INTO system_settings (setting_key, setting_value_json, category, updated_by_id, updated_at)
          VALUES (?, ?, ?, ?, ?)
          ON CONFLICT(setting_key) DO UPDATE SET setting_value_json = excluded.setting_value_json, updated_by_id = excluded.updated_by_id, updated_at = excluded.updated_at
        `).run(key, JSON.stringify(body.setting_value || {}), body.category || 'Security Policy', auth.user.id, now);
        writeAudit({ action: 'System Setting Updated', moduleName: 'System Settings', recordId: key, user: auth.user, ipAddress: ip });
        return ok(res, 'System setting saved.', { setting_key: key });
      }
    }

    // 14. Role-scoped Dashboard Overview
    if (req.method === 'GET' && pathname === '/api/dashboard/overview/') {
      const auth = authenticateRequest(req, res);
      if (!auth) return;
      const role = auth.user.role_name;
      const canClinical = ['Administrator', 'Doctor', 'Healthcare Staff'].includes(role);
      const canSecurity = ['Administrator', 'Security Personnel', 'Auditor'].includes(role);
      let unreadSql = 'SELECT COUNT(*) AS c FROM alerts WHERE is_read = 0';
      const unreadParams = [];
      if (role === 'Security Personnel' || role === 'Auditor') unreadSql += " AND alert_type = 'Security Alert'";
      else if (role !== 'Administrator') unreadSql += " AND alert_type = 'Health Alert'";
      const recentConditions = [];
      if (role === 'Doctor' || role === 'Healthcare Staff') {
        recentConditions.push("module_name IN ('Patient Management', 'Health Monitoring', 'Health Alerts', 'Alerts')");
      } else if (role === 'Security Personnel' || role === 'Auditor') {
        recentConditions.push("module_name IN ('Authentication', 'Cybersecurity Analysis', 'Security Alerts', 'Alerts')");
      }
      const recentSql = `
        SELECT log_id, actor_identifier, action, module_name, record_id, status, timestamp
        FROM audit_logs ${recentConditions.length ? 'WHERE ' + recentConditions.join(' AND ') : ''}
        ORDER BY id DESC LIMIT 8
      `;
      const recentActivities = db.prepare(recentSql).all().map((row) => ({
        id: row.log_id,
        actor: row.actor_identifier,
        activityType: row.action,
        timestamp: row.timestamp,
        status: row.status,
        targetPage: row.module_name === 'Patient Management' ? 'patients'
          : row.module_name === 'Health Monitoring' ? 'health-analysis'
            : row.module_name.includes('Security') || row.module_name === 'Cybersecurity Analysis' ? 'security-logs'
              : row.module_name.includes('Alert') ? 'alerts' : 'dashboard',
        targetId: row.record_id,
      }));
      const dashboardPatients = canClinical
        ? db.prepare('SELECT id, health_status FROM patients WHERE is_archived = 0').all()
        : [];
      const healthCounts = new Map();
      for (const patient of dashboardPatients) {
        const status = String(decryptValue(patient.health_status));
        healthCounts.set(status, (healthCounts.get(status) || 0) + 1);
      }
      const healthStatusCounts = Array.from(healthCounts, ([status, count]) => ({ status, count }));
      const dashboardReadings = canClinical
        ? db.prepare('SELECT hr.overall_risk_level FROM health_readings hr JOIN patients p ON p.id = hr.patient_id WHERE p.is_archived = 0').all()
        : [];
      const readingCounts = new Map();
      for (const reading of dashboardReadings) {
        const status = String(decryptValue(reading.overall_risk_level));
        readingCounts.set(status, (readingCounts.get(status) || 0) + 1);
      }
      const readingStatusCounts = Array.from(readingCounts, ([status, count]) => ({ status, count }));
      const healthAlerts = canClinical
        ? db.prepare("SELECT COUNT(*) AS count FROM alerts WHERE alert_type = 'Health Alert' AND alert_status != 'Resolved'").get().count
        : null;
      const securityRiskCounts = canSecurity
        ? db.prepare('SELECT risk_level AS status, COUNT(*) AS count FROM security_events GROUP BY risk_level').all()
        : [];
      const criticalSecurityAlerts = canSecurity
        ? db.prepare("SELECT COUNT(*) AS c FROM alerts WHERE alert_type = 'Security Alert' AND severity = 'Critical' AND alert_status != 'Resolved'").get().c
        : 0;
      const activeSecurityAlerts = canSecurity
        ? db.prepare("SELECT COUNT(*) AS c FROM alerts WHERE alert_type = 'Security Alert' AND alert_status != 'Resolved'").get().c
        : 0;
      const suspiciousActivities = canSecurity
        ? db.prepare("SELECT COUNT(*) AS c FROM security_events WHERE activity_status = 'Suspicious'").get().c
        : 0;
      const overallSecurityRisk = criticalSecurityAlerts >= 2 || securityRiskCounts.find((row) => row.status === 'Critical Risk' && row.count >= 2)
        ? 'High'
        : suspiciousActivities >= 4 || activeSecurityAlerts >= 2
          ? 'Moderate'
          : 'Low';
      return ok(res, 'Dashboard overview retrieved.', {
        total_registered_patients: canClinical ? dashboardPatients.length : null,
        total_health_readings: canClinical ? dashboardReadings.length : null,
        health_alerts: healthAlerts,
        security_alerts: activeSecurityAlerts,
        suspicious_activities: suspiciousActivities,
        unread_alerts: db.prepare(unreadSql).get(...unreadParams).c,
        overall_security_risk: overallSecurityRisk,
        health_status_counts: healthStatusCounts,
        reading_status_counts: readingStatusCounts,
        security_risk_counts: securityRiskCounts,
        recent_activities: recentActivities,
      });
    }

    return fail(res, 'API endpoint not found.', 404);
  };
}

module.exports = { createApiHandler, RESTRICTED_MSG, AUTH_COOKIE, CSRF_COOKIE, ROLE_LANDING };
