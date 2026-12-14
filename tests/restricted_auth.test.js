/**
 * End-to-End Integration Test Suite for Restricted Registration & Administrator-Controlled Access
 * Runs against REAL Node HTTP server + REAL SQLite DB + REAL TCP SMTP server (Zero mock auth!).
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const net = require('node:net');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { DatabaseSync } = require('node:sqlite');
const ExcelJS = require('exceljs');

process.env.PHI_ENCRYPTION_KEY = Buffer.alloc(32, 7).toString('base64');

const { createAppServer, getSmtpConfig, sendSmtpEmail } = require('../server');
const { createDatabase } = require('../node_backend/db');
const { ensureProvisioned, getConfiguredInitialAdmins } = require('../node_backend/provision');
const { isLoopbackHost, isSecureRequest, hashSha256 } = require('../node_backend/security');
const { decryptValue, isEncryptedValue, ENCRYPTED_PREFIX } = require('../node_backend/cryptoData');
const { generateTotpSecret, totpCode, verifyTotpToken } = require('../node_backend/totp');
const { createEncryptedBackup, restoreEncryptedBackup } = require('../node_backend/backups');
const HealthEngine = require('../js/services/healthEngine');

const normalVitals = {
  heartRate: 80,
  temperature: 37,
  spo2: 98,
  systolicBP: 120,
  diastolicBP: 75,
  respiratoryRate: 16,
};

test('Clinical screening creates patient-specific actions for each abnormal vital', () => {
  const normal = HealthEngine.evaluateReading({ ...normalVitals, timestamp: '2026-12-03T10:00:00.000Z' });
  assert.equal(normal.status, 'Normal');
  assert.equal(normal.recommendation,
    'No significant abnormalities detected in the recorded readings. Continue routine monitoring according to the clinician’s plan.');
  assert.equal(normal.findings.length, 0);
  assert.equal(normal.timestamp, '2026-12-03T10:00:00.000Z');

  const cases = [
    { key: 'temperature', value: 38.2, expected: 'Repeat the temperature measurement' },
    { key: 'spo2', value: 92, expected: 'immediate clinical assessment' },
    { key: 'heartRate', value: 115, expected: 'Recheck the pulse (115 BPM)' },
    { key: 'heartRate', value: 55, expected: 'Recheck the pulse (55 BPM)' },
    { key: 'systolicBP', value: 145, expected: 'Repeat the blood-pressure measurement' },
    { key: 'diastolicBP', value: 90, expected: 'Repeat the blood-pressure measurement' },
    { key: 'respiratoryRate', value: 24, expected: 'Repeat the respiratory-rate measurement' },
  ];

  for (const { key, value, expected } of cases) {
    const result = HealthEngine.evaluateReading({ ...normalVitals, [key]: value });
    assert.equal(result.findings.length, 1, `${key} should create one finding`);
    assert.equal(result.findings[0].key, key);
    assert.equal(result.findings[0].value, value);
    assert.match(result.findings[0].reason, /configured screening/);
    assert.ok(result.recommendation.includes(expected), `${key} should have a value-specific action`);
    assert.notEqual(result.status, 'Normal');
  }
});

test('Clinical screening lists all abnormal values and prioritizes critical findings', () => {
  const result = HealthEngine.evaluateReading({
    ...normalVitals,
    heartRate: 135,
    temperature: 38.2,
    spo2: 88,
    systolicBP: 145,
  });
  assert.equal(result.status, 'Critical');
  assert.deepEqual(result.findings.map((finding) => finding.key), [
    'heartRate',
    'spo2',
    'temperature',
    'systolicBP',
  ]);
  assert.ok(result.findings.every((finding) => result.recommendation.includes(String(finding.value))));
  assert.ok(result.recommendation.indexOf('PRIORITY — Heart Rate') <
    result.recommendation.indexOf('PRIORITY — Blood Oxygen'));
  assert.ok(result.recommendation.indexOf('PRIORITY — Blood Oxygen') <
    result.recommendation.indexOf('Body Temperature'));
});

test('Clinical screening marks missing and invalid values incomplete instead of normal', () => {
  const result = HealthEngine.evaluateReading({
    ...normalVitals,
    spo2: null,
    temperature: 'not-a-number',
  });
  assert.equal(result.status, 'Incomplete');
  assert.equal(result.checks.find((check) => check.key === 'spo2').level, 'Incomplete');
  assert.equal(result.checks.find((check) => check.key === 'temperature').level, 'Invalid');
  assert.equal(result.incompleteReadings.length, 2);
  assert.match(result.recommendation, /missing or invalid/);
  assert.doesNotMatch(result.recommendation, /No significant abnormalities detected/);

  const partial = HealthEngine.evaluateReading({ ...normalVitals, heartRate: 115, spo2: undefined });
  assert.equal(partial.status, 'Warning');
  assert.equal(partial.incompleteReadings.length, 1);
  assert.match(partial.recommendation, /cannot be assessed and must not be treated as normal/);
});

test('Patient analysis selects the latest reading for the selected patient only', () => {
  const readings = [
    { patientId: 'PAT-A', heartRate: 80, timestamp: '2026-12-03T08:00:00.000Z' },
    { patientId: 'PAT-B', heartRate: 115, timestamp: '2026-12-03T09:00:00.000Z' },
    { patientId: 'PAT-A', heartRate: 90, timestamp: '2026-12-03T10:00:00.000Z' },
  ];
  assert.equal(HealthEngine.getLatestReadingForPatient(readings, 'PAT-A').heartRate, 90);
  assert.equal(HealthEngine.getLatestReadingForPatient(readings, 'PAT-B').heartRate, 115);
  assert.equal(HealthEngine.getLatestReadingForPatient(readings, 'PAT-C'), null);
});

function makeValidPdfFixture() {
  const objects = [
    '1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n',
    '2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n',
    '3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << >> /Contents 4 0 R >>\nendobj\n',
    '4 0 obj\n<< /Length 0 >>\nstream\nendstream\nendobj\n',
  ];
  let contents = '%PDF-1.4\n';
  const offsets = [0];
  for (const object of objects) {
    offsets.push(Buffer.byteLength(contents, 'ascii'));
    contents += object;
  }
  const xrefOffset = Buffer.byteLength(contents, 'ascii');
  contents += `xref\n0 ${offsets.length}\n0000000000 65535 f \n`;
  for (const offset of offsets.slice(1)) {
    contents += `${String(offset).padStart(10, '0')} 00000 n \n`;
  }
  contents += `trailer\n<< /Size ${offsets.length} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;
  return Buffer.from(contents, 'ascii');
}

test('SMTP requires TLS for non-local servers and rejects invalid recipients', async () => {
  const credentials = {
    host: 'smtp.gmail.com',
    port: 587,
    user: 'mailer@example.com',
    pass: 'test-only-secret',
    from: 'MedShield AI <mailer@example.com>',
    useTls: false,
  };

  await assert.rejects(
    sendSmtpEmail({ to: 'recipient@example.com', subject: 'Test', text: 'Test' }, credentials),
    (err) => err.code === 'SMTP_TLS_REQUIRED'
  );
  await assert.rejects(
    sendSmtpEmail(
      { to: 'invalid-recipient', subject: 'Test', text: 'Test' },
      { ...credentials, host: '127.0.0.1', useTls: false }
    ),
    (err) => err.code === 'SMTP_RECIPIENT_INVALID'
  );
});

test('SMTP recipient rejection is not reported as successful delivery', async () => {
  const smtp = await startLocalSmtpServer({ rejectRecipients: ['new.user@example.com'] });
  try {
    await assert.rejects(
      sendSmtpEmail(
        { to: 'new.user@example.com', subject: 'Verification', text: 'Code' },
        {
          host: '127.0.0.1',
          port: smtp.port,
          user: 'mailer@example.com',
          pass: 'test-only-secret',
          from: 'MedShield AI <mailer@example.com>',
          useTls: false,
        }
      ),
      (err) => err.code === 'SMTP_RECIPIENT_REJECTED'
    );
    assert.equal(smtp.receivedEmails.length, 0);
  } finally {
    await smtp.close();
  }
});

test('Gmail App Password display spaces are removed without changing other SMTP passwords', () => {
  const previousHost = process.env.SMTP_HOST;
  const previousPassword = process.env.SMTP_PASS;
  try {
    process.env.SMTP_HOST = 'smtp.gmail.com';
    process.env.SMTP_PASS = 'abcd efgh ijkl mnop';
    assert.equal(getSmtpConfig().pass, 'abcdefghijklmnop');

    process.env.SMTP_HOST = 'mail.example.com';
    assert.equal(getSmtpConfig().pass, 'abcd efgh ijkl mnop');
  } finally {
    if (previousHost === undefined) delete process.env.SMTP_HOST;
    else process.env.SMTP_HOST = previousHost;
    if (previousPassword === undefined) delete process.env.SMTP_PASS;
    else process.env.SMTP_PASS = previousPassword;
  }
});

test('Initial administrator provisioning rejects weak passwords before writing accounts', () => {
  const db = createDatabase(':memory:');
  const admins = getConfiguredInitialAdmins();
  const passwords = Object.fromEntries(
    admins.map((admin, index) => [admin.email, index === 0 ? 'weak-password' : 'Strong#Password2026'])
  );

  try {
    assert.throws(
      () => ensureProvisioned(db, { adminPasswords: passwords }),
      /Set a strong INITIAL_ADMIN_1_PASSWORD/
    );
    assert.equal(db.prepare('SELECT COUNT(*) AS count FROM users').get().count, 0);
  } finally {
    db.close();
  }
});

test('Forwarded HTTPS headers are trusted only from the configured proxy', () => {
  const previousTrustedProxy = process.env.TRUSTED_PROXY_IP;
  const request = {
    headers: { 'x-forwarded-proto': 'https' },
    socket: { remoteAddress: '192.0.2.10' },
  };
  try {
    delete process.env.TRUSTED_PROXY_IP;
    assert.equal(isSecureRequest(request), false);
    process.env.TRUSTED_PROXY_IP = '192.0.2.10';
    assert.equal(isSecureRequest(request), true);
    request.socket.remoteAddress = '192.0.2.11';
    assert.equal(isSecureRequest(request), false);
    assert.equal(isLoopbackHost('127.0.0.1'), true);
    assert.equal(isLoopbackHost('0.0.0.0'), false);
  } finally {
    if (previousTrustedProxy === undefined) delete process.env.TRUSTED_PROXY_IP;
    else process.env.TRUSTED_PROXY_IP = previousTrustedProxy;
  }
});

test('TOTP tokens reject replay and encrypted SQLite backups restore without overwriting files', async () => {
  const previousKey = process.env.PHI_ENCRYPTION_KEY;
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'medshield-security-'));
  process.env.PHI_ENCRYPTION_KEY = Buffer.alloc(32, 9).toString('base64');
  try {
    const secret = 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ';
    const code = totpCode(secret, 1);
    assert.equal(code, '287082');
    assert.equal(verifyTotpToken(secret, code, -1, 59000), 1);
    assert.equal(verifyTotpToken(secret, code, 1, 59000), null);
    assert.match(generateTotpSecret(), /^[A-Z2-7]{32}$/);
    const prefixLikeText = 'enc:v1:this-is-user-input';
    assert.equal(decryptValue(encryptValueForTest(prefixLikeText)), prefixLikeText);
    const encryptedEmptyString = encryptValueForTest('');
    assert.equal(isEncryptedValue(encryptedEmptyString), true);
    assert.equal(decryptValue(encryptedEmptyString), '');

    const dbPath = path.join(tempDir, 'source.db');
    const db = createDatabase(dbPath);
    try {
      db.prepare(`
        INSERT INTO patients (patient_code, patient_name, age, gender, health_status, last_monitored_at, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      `).run('PAT-BACKUP-1', encryptValueForTest('Backup Patient'), '42', encryptValueForTest('Other'), encryptValueForTest('Normal'), new Date().toISOString(), new Date().toISOString(), new Date().toISOString());
      const backup = await createEncryptedBackup(db, { directory: path.join(tempDir, 'backups') });
      assert.match(path.basename(backup), /^medshield-\d{8}-\d{6}-[a-f0-9]{12}\.db\.enc$/);
      const restored = await restoreEncryptedBackup(backup, path.join(tempDir, 'restored.db'));
      const restoredDb = createDatabase(restored);
      try {
        const row = restoredDb.prepare('SELECT patient_name FROM patients WHERE patient_code = ?').get('PAT-BACKUP-1');
        assert.equal(decryptValue(row.patient_name), 'Backup Patient');
      } finally {
        restoredDb.close();
      }
      await assert.rejects(restoreEncryptedBackup(backup, restored), /refusing to overwrite/i);
    } finally {
      db.close();
    }
  } finally {
    if (previousKey === undefined) delete process.env.PHI_ENCRYPTION_KEY;
    else process.env.PHI_ENCRYPTION_KEY = previousKey;
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
});

function encryptValueForTest(value) {
  return require('../node_backend/cryptoData').encryptValue(value);
}

/**
 * Genuine lightweight TCP SMTP server implementing AUTH LOGIN + DATA receipt
 */
function startLocalSmtpServer({ rejectRecipients = [] } = {}) {
  const receivedEmails = [];
  const server = net.createServer((socket) => {
    let buffer = '';
    let state = 'cmd';
    let dataLines = [];
    let currentMail = { to: [] };

    socket.write('220 localhost MedShield Test SMTP Ready\r\n');

    socket.on('data', (chunk) => {
      buffer += chunk.toString('utf8');
      const lines = buffer.split(/\r?\n/);
      buffer = lines.pop() || '';

      for (const line of lines) {
        if (state === 'auth_user') {
          state = 'auth_pass';
          socket.write('334 UGFzc3dvcmQ6\r\n');
          continue;
        }
        if (state === 'auth_pass') {
          state = 'cmd';
          socket.write('235 2.7.0 Authentication successful\r\n');
          continue;
        }
        if (state === 'data') {
          if (line === '.') {
            const rawBody = dataLines.join('\r\n');
            receivedEmails.push({
              to: currentMail.to,
              raw: rawBody,
            });
            dataLines = [];
            state = 'cmd';
            socket.write('250 2.0.0 Ok: queued\r\n');
          } else {
            dataLines.push(line);
          }
          continue;
        }

        const upper = line.toUpperCase();
        if (upper.startsWith('EHLO') || upper.startsWith('HELO')) {
          socket.write('250-localhost\r\n250 AUTH LOGIN PLAIN\r\n');
        } else if (upper === 'AUTH LOGIN') {
          state = 'auth_user';
          socket.write('334 VXNlcm5hbWU6\r\n');
        } else if (upper.startsWith('MAIL FROM:')) {
          currentMail = { from: line.slice(10).trim(), to: [] };
          socket.write('250 2.1.0 Ok\r\n');
        } else if (upper.startsWith('RCPT TO:')) {
          const recipient = line.slice(8).replace(/[<>]/g, '').trim().toLowerCase();
          if (rejectRecipients.includes(recipient)) {
            socket.write('550 5.1.1 Recipient rejected\r\n');
          } else {
            currentMail.to.push(recipient);
            socket.write('250 2.1.5 Ok\r\n');
          }
        } else if (upper === 'DATA') {
          state = 'data';
          dataLines = [];
          socket.write('354 End data with <CR><LF>.<CR><LF>\r\n');
        } else if (upper === 'QUIT') {
          socket.write('221 2.0.0 Bye\r\n');
          socket.end();
        } else {
          socket.write('250 Ok\r\n');
        }
      }
    });
  });

  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      resolve({
        port: server.address().port,
        receivedEmails,
        close: () => new Promise((r) => server.close(r)),
      });
    });
  });
}

/**
 * Simple HTTP Cookie-Aware Client enforcing HttpOnly cookie retention & CSRF headers
 */
class HttpTestClient {
  constructor(baseUrl) {
    this.baseUrl = baseUrl;
    this.cookies = new Map();
  }

  _updateCookies(res) {
    const setCookies = typeof res.headers.getSetCookie === 'function'
      ? res.headers.getSetCookie()
      : [];
    for (const raw of setCookies) {
      const semi = raw.split(';')[0];
      const eq = semi.indexOf('=');
      if (eq === -1) continue;
      const k = semi.slice(0, eq).trim();
      const v = decodeURIComponent(semi.slice(eq + 1).trim());
      if (raw.includes('Max-Age=0')) {
        this.cookies.delete(k);
      } else {
        this.cookies.set(k, v);
      }
    }
  }

  async request(method, urlPath, body = null, { omitCsrf = false, extraHeaders = {}, rawBody = false } = {}) {
    const headers = Object.assign(rawBody ? {} : { 'Content-Type': 'application/json' }, extraHeaders);
    if (this.cookies.size > 0) {
      headers.Cookie = Array.from(this.cookies.entries())
        .map(([k, v]) => `${k}=${encodeURIComponent(v)}`)
        .join('; ');
    }
    if (!omitCsrf && !['GET', 'HEAD', 'OPTIONS'].includes(method) && this.cookies.has('medshield_csrf')) {
      headers['X-CSRFToken'] = this.cookies.get('medshield_csrf');
    }

    const res = await fetch(this.baseUrl + urlPath, {
      method,
      headers,
      body: body !== null ? (rawBody ? body : JSON.stringify(body)) : undefined,
    });
    this._updateCookies(res);
    if ((res.headers.get('content-type') || '').includes('application/pdf')) {
      return { status: res.status, headers: res.headers, body: Buffer.from(await res.arrayBuffer()), json: {} };
    }
    const json = await res.json().catch(() => ({}));
    return { status: res.status, headers: res.headers, json };
  }
}

test('Restricted Registration & Administrator-Controlled Access Full Suite (11 Scenarios + Security)', async (t) => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'medshield-test-'));
  const dbPath = path.join(tmpDir, 'test.db');
  const smtp = await startLocalSmtpServer();
  const previousTrustedProxy = process.env.TRUSTED_PROXY_IP;
  const previousMaxMedicalReportBytes = process.env.MAX_MEDICAL_REPORT_BYTES;
  process.env.TRUSTED_PROXY_IP = '192.0.2.10';
  process.env.MAX_MEDICAL_REPORT_BYTES = '1024';

  const adminConfigs = [
    { email: 'admin.one@hospital.org', pw: 'Admin1#Strong2026!' },
    { email: 'admin.two@hospital.org', pw: 'Admin2#Strong2026!' },
    { email: 'admin.three@hospital.org', pw: 'Admin3#Strong2026!' },
    { email: 'admin.four@hospital.org', pw: 'Admin4#Strong2026!' },
  ];

  process.env.INITIAL_ADMIN_1_EMAIL = adminConfigs[0].email;
  process.env.INITIAL_ADMIN_2_EMAIL = adminConfigs[1].email;
  process.env.INITIAL_ADMIN_3_EMAIL = adminConfigs[2].email;
  process.env.INITIAL_ADMIN_4_EMAIL = adminConfigs[3].email;

  const adminPasswordsMap = Object.fromEntries(adminConfigs.map((a) => [a.email, a.pw]));

  const smtpCfg = {
    host: '127.0.0.1',
    port: smtp.port,
    user: 'soc-mailer@hospital.org',
    pass: 'smtp-test-secret',
    from: 'MedShield AI <soc-mailer@hospital.org>',
    useTls: false,
  };

  let appBaseUrl = '';
  let invitationFrontendUrl = 'https://portal.medshield.example';
  let rejectNextMedicalReportScan = false;
  let medicalReportScanFailureCode = '';
  let medicalReportScanCount = 0;
  const legacyDb = new DatabaseSync(dbPath);
  legacyDb.exec(`
    CREATE TABLE patient_medical_reports (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      report_code TEXT NOT NULL UNIQUE,
      patient_id INTEGER NOT NULL,
      uploader_id INTEGER,
      title TEXT NOT NULL,
      category TEXT NOT NULL,
      report_date TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      storage_key TEXT NOT NULL UNIQUE,
      file_size INTEGER NOT NULL,
      mime_type TEXT NOT NULL DEFAULT 'application/pdf',
      uploaded_at TEXT NOT NULL
    )
  `);
  legacyDb.close();
  const initialApp = createAppServer({
    dbPath,
    forceProvisionAdmins: true,
    adminPasswords: adminPasswordsMap,
    emailSender: (msg) => sendSmtpEmail(msg, smtpCfg),
    getFrontendUrl: () => invitationFrontendUrl,
    medicalReportsDir: path.join(tmpDir, 'private-medical-reports'),
    scanMedicalReport: async (scanFilePath) => {
      medicalReportScanCount += 1;
      assert.ok(fs.existsSync(scanFilePath));
      if (rejectNextMedicalReportScan) {
        rejectNextMedicalReportScan = false;
        const error = new Error('test scanner rejected this file');
        error.code = 'MEDICAL_REPORT_SCAN_REJECTED';
        throw error;
      }
      if (medicalReportScanFailureCode) {
        const error = new Error('test scanner is unavailable');
        error.code = medicalReportScanFailureCode;
        medicalReportScanFailureCode = '';
        throw error;
      }
    },
  });
  let server = initialApp.server;
  let db = initialApp.db;

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  appBaseUrl = `http://127.0.0.1:${server.address().port}`;

  t.after(async () => {
    if (server.listening) await new Promise((r) => server.close(r));
    db.close();
    await smtp.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
    if (previousTrustedProxy === undefined) delete process.env.TRUSTED_PROXY_IP;
    else process.env.TRUSTED_PROXY_IP = previousTrustedProxy;
    if (previousMaxMedicalReportBytes === undefined) delete process.env.MAX_MEDICAL_REPORT_BYTES;
    else process.env.MAX_MEDICAL_REPORT_BYTES = previousMaxMedicalReportBytes;
  });

  const emailStatus = await fetch(appBaseUrl + '/api/email/status').then((r) => r.json());
  assert.equal(typeof emailStatus.configured, 'boolean');
  assert.equal(typeof emailStatus.tls, 'boolean');
  assert.equal(Object.keys(emailStatus).some((key) => /pass|secret|token/i.test(key)), false);
  for (const privatePath of ['/.env', '/backend/.env', '/data/medshield.db', '/node_backend/router.js']) {
    const privateResponse = await fetch(appBaseUrl + privatePath);
    assert.equal(privateResponse.status, 403, `${privatePath} must not be served publicly`);
  }

  function popLatestEmailFor(recipientEmail) {
    const clean = recipientEmail.toLowerCase();
    for (let i = smtp.receivedEmails.length - 1; i >= 0; i--) {
      if (smtp.receivedEmails[i].to.includes(clean)) {
        return smtp.receivedEmails[i];
      }
    }
    return null;
  }

  function extractOtp(emailObj) {
    assert.ok(emailObj, 'Expected SMTP email to be delivered');
    const m = emailObj.raw.match(/\b(\d{6})\b/);
    assert.ok(m, 'Expected 6-digit OTP inside delivered SMTP email body');
    return m[1];
  }

  function extractInvitationToken(emailObj) {
    assert.ok(emailObj, 'Expected invitation SMTP email to be delivered');
    const decoded = emailObj.raw
      .replace(/=\r?\n/g, '')
      .replace(/=([0-9a-f]{2})/gi, (_, hex) => String.fromCharCode(parseInt(hex, 16)));
    const m = decoded.match(/token=([A-Za-z0-9_-]+)/);
    assert.ok(m, 'Expected single-use invitation token link inside delivered SMTP email body');
    return decodeURIComponent(m[1]);
  }

  function extractInvitationUrl(emailObj) {
    assert.ok(emailObj, 'Expected invitation SMTP email to be delivered');
    const decoded = emailObj.raw
      .replace(/=\r?\n/g, '')
      .replace(/=([0-9a-f]{2})/gi, (_, hex) => String.fromCharCode(parseInt(hex, 16)));
    const match = decoded.match(/https:\/\/[^\s<>"']+#accept-invitation\?token=[A-Za-z0-9_-]+/);
    assert.ok(match, 'Expected an HTTPS invitation activation URL in the email body');
    return match[0];
  }

  const adminTotpSecrets = new Map();
  async function realLogin(email, password, { verifyOtpReuse = false } = {}) {
    const client = new HttpTestClient(appBaseUrl);
    const beforeCount = smtp.receivedEmails.length;
    const step1 = await client.request('POST', '/api/auth/login/', { email, password });
    assert.equal(step1.status, 200, `Login step 1 failed for ${email}: ${step1.json.message}`);
    assert.equal(step1.json.data.requires_otp, true);
    assert.equal(step1.json.data.otp, undefined, 'OTP must never be leaked in HTTP response');

    assert.ok(smtp.receivedEmails.length > beforeCount, 'Real login OTP email must be received over SMTP');
    const otpRecord = db.prepare('SELECT * FROM otp_verifications WHERE challenge_id = ?').get(step1.json.data.challenge_id);
    assert.ok(otpRecord, 'OTP must be stored as a server-side verification record');
    assert.equal(Date.parse(otpRecord.expires_at) - Date.parse(otpRecord.created_at), 2 * 60 * 1000);
    assert.equal(step1.json.data.expires_in_seconds, 120);
    assert.equal(Date.parse(step1.json.data.expires_at), Date.parse(otpRecord.expires_at));
    const resendTooSoon = await client.request('POST', '/api/auth/resend-otp/', {
      challenge_id: step1.json.data.challenge_id,
    });
    assert.equal(resendTooSoon.status, 429, 'OTP resend must enforce a cooldown');

    const mailObj = popLatestEmailFor(email);
    const otp = extractOtp(mailObj);
    assert.match(mailObj.raw, /expires in 2 minutes/i);

    if (verifyOtpReuse) {
      const wrongOtp = otp === '000000' ? '000001' : '000000';
      const incorrect = await client.request('POST', '/api/auth/verify-otp/', {
        challenge_id: step1.json.data.challenge_id,
        otp: wrongOtp,
      });
      assert.equal(incorrect.status, 400, 'Incorrect OTP must be rejected');
      assert.match(incorrect.json.message, /invalid/i);
    }

    let step2 = await client.request('POST', '/api/auth/verify-otp/', {
      challenge_id: step1.json.data.challenge_id,
      otp,
    }, { extraHeaders: { 'X-Forwarded-Proto': 'https' } });
    if (step2.status === 200 && step2.json.data.requires_mfa) {
      const secret = adminTotpSecrets.get(email);
      assert.ok(secret, 'Expected a test authenticator secret for an MFA-enrolled account');
      step2 = await client.request('POST', '/api/auth/mfa/login/verify/', {
        challenge_id: step2.json.data.challenge_id,
        totp: totpCode(secret, Math.floor(Date.now() / 30000)),
      });
    }
    assert.equal(step2.status, 200, `OTP verification failed for ${email}: ${step2.json.message}`);
    assert.ok(client.cookies.has('medshield_session'), 'HttpOnly session cookie must be stored');
    assert.ok(client.cookies.has('medshield_csrf'), 'CSRF cookie must be stored');
    const setCookies = step2.headers.getSetCookie();
    const sessionCookie = setCookies.find((value) => value.startsWith('medshield_session='));
    assert.match(sessionCookie, /HttpOnly/i);
    assert.doesNotMatch(sessionCookie, /;\s*Secure/i, 'Untrusted forwarded HTTPS headers must not mark cookies Secure');

    if (verifyOtpReuse) {
      const reuse = await client.request('POST', '/api/auth/verify-otp/', {
        challenge_id: step1.json.data.challenge_id,
        otp,
      });
      assert.equal(reuse.status, 400, 'Reusing same login OTP must fail');
    }

    return { client, loginData: step2.json.data };
  }

  // Test 0: Verify no hardcoded passwords exist anywhere in frontend JS/HTML
  await t.test('Security Check: Zero hardcoded passwords in frontend assets', () => {
    const jsDir = path.join(__dirname, '..', 'js');
    const files = fs.readdirSync(jsDir, { recursive: true }).filter((f) => f.endsWith('.js'));
    for (const rel of files) {
      const content = fs.readFileSync(path.join(jsDir, rel), 'utf8');
      assert.doesNotMatch(content, /Admin@2026|Doctor@2026|Staff@2026|Security@2026|Quick-Fill Demo/i);
      assert.doesNotMatch(content, /SMTP_PASS|SMTP_USER|EmailJS|sendOtpEmail/i);
    }
  });

  // Test 1: Four initial administrators can log in
  let primaryAdminClient;
  let healthcareStaffClient = null;
  let healthcareStaffId = null;
  let healthcareStaffPatientCode = null;
  let uploadedMedicalReportId = null;
  await t.test('1. Four initial administrators can log in (and ONLY 4 accounts exist initially)', async () => {
    const initialCount = db.prepare('SELECT COUNT(*) AS c FROM users').get().c;
    assert.equal(initialCount, 4, 'Database must initially contain ONLY the 4 pre-authorized admin accounts');

    for (let i = 0; i < adminConfigs.length; i++) {
      const cfg = adminConfigs[i];
      const { client, loginData } = await realLogin(cfg.email, cfg.pw, { verifyOtpReuse: i === 0 });
      assert.equal(loginData.user.role, 'Administrator');
      assert.equal(loginData.role_redirect, 'dashboard');
      const prof = await client.request('GET', '/api/auth/profile/');
      assert.equal(prof.status, 200);
      assert.equal(prof.json.data.email, cfg.email);
      if (i === 0) primaryAdminClient = client;
    }
    const storedHashes = db.prepare(`
      SELECT u.password_hash FROM users u JOIN roles r ON r.id = u.role_id
      WHERE r.role_name = 'Administrator' ORDER BY u.id
    `).all();
    assert.equal(storedHashes.length, 4);
    assert.ok(storedHashes.every((row) => row.password_hash.startsWith('$argon2id$')));

    const adminId = db.prepare('SELECT id FROM users WHERE email = ?').get(adminConfigs[0].email).id;
    db.prepare('UPDATE user_sessions SET last_reauth_at = ? WHERE user_id = ? AND session_status = ?')
      .run(new Date(Date.now() - 10 * 60 * 1000).toISOString(), adminId, 'Active');
    const sensitiveAction = await primaryAdminClient.request('POST', '/api/users/', {
      full_name: 'Blocked Invite',
      email: 'blocked.invite@hospital.org',
      role: 'Doctor',
    });
    assert.equal(sensitiveAction.status, 428, 'Sensitive administration requires recent reauthentication');
    const reauthenticated = await primaryAdminClient.request('POST', '/api/auth/reauth/', {
      password: adminConfigs[0].pw,
    });
    assert.equal(reauthenticated.status, 200);
  });

  await t.test('New passkeys are enrolled on the current device', async () => {
    const { client } = await realLogin(adminConfigs[0].email, adminConfigs[0].pw);
    const reauthenticated = await client.request('POST', '/api/auth/reauth/', {
      password: adminConfigs[0].pw,
    });
    assert.equal(reauthenticated.status, 200);

    const options = await client.request('POST', '/api/auth/passkeys/register/options/', {});
    assert.equal(options.status, 200, `Passkey options failed: ${options.json.message}`);
    assert.equal(options.json.data.options.authenticatorSelection.authenticatorAttachment, 'platform');
    assert.equal(options.json.data.options.authenticatorSelection.userVerification, 'required');

    const loginAdmin = adminConfigs[1];
    const userId = db.prepare('SELECT id FROM users WHERE email = ?').get(loginAdmin.email).id;
    const credentialId = Buffer.from('local-platform-passkey-test').toString('base64url');
    db.prepare(`
      INSERT INTO passkey_credentials (user_id, credential_id, public_key, transports_json, created_at)
      VALUES (?, ?, ?, ?, ?)
    `).run(userId, credentialId, Buffer.alloc(32).toString('base64url'), '["internal"]', new Date().toISOString());
    try {
      const loginClient = new HttpTestClient(appBaseUrl);
      const login = await loginClient.request('POST', '/api/auth/login/', {
        email: loginAdmin.email,
        password: loginAdmin.pw,
      });
      assert.equal(login.status, 200);
      const verified = await loginClient.request('POST', '/api/auth/verify-otp/', {
        challenge_id: login.json.data.challenge_id,
        otp: extractOtp(popLatestEmailFor(loginAdmin.email)),
      });
      assert.equal(verified.status, 200);
      assert.equal(verified.json.data.passkey_options.timeout, 120000);
      assert.deepEqual(verified.json.data.passkey_options.hints, ['client-device']);
    } finally {
      db.prepare('DELETE FROM passkey_credentials WHERE credential_id = ?').run(credentialId);
    }
  });

  await t.test('Login OTP expires at 120 seconds and resending invalidates the previous code', async () => {
    const admin = adminConfigs[1];
    const resendClient = new HttpTestClient(appBaseUrl);
    const firstLogin = await resendClient.request('POST', '/api/auth/login/', {
      email: admin.email,
      password: admin.pw,
    });
    assert.equal(firstLogin.status, 200);
    const firstOtp = extractOtp(popLatestEmailFor(admin.email));
    const firstChallengeId = firstLogin.json.data.challenge_id;
    db.prepare('UPDATE otp_verifications SET last_sent_at = ? WHERE challenge_id = ?')
      .run(new Date(Date.now() - 61 * 1000).toISOString(), firstChallengeId);

    const resent = await resendClient.request('POST', '/api/auth/resend-otp/', {
      challenge_id: firstChallengeId,
    });
    assert.equal(resent.status, 200, `OTP resend failed: ${resent.json.message}`);
    assert.notEqual(resent.json.data.challenge_id, firstChallengeId);
    assert.equal(db.prepare('SELECT is_used FROM otp_verifications WHERE challenge_id = ?').get(firstChallengeId).is_used, 1);
    const oldOtp = await resendClient.request('POST', '/api/auth/verify-otp/', {
      challenge_id: firstChallengeId,
      otp: firstOtp,
    });
    assert.equal(oldOtp.status, 400, 'Resending must invalidate the previous OTP');

    const resentOtp = extractOtp(popLatestEmailFor(admin.email));
    const resentRecord = db.prepare('SELECT created_at, expires_at FROM otp_verifications WHERE challenge_id = ?')
      .get(resent.json.data.challenge_id);
    assert.equal(Date.parse(resentRecord.expires_at) - Date.parse(resentRecord.created_at), 120 * 1000);
    const validNewOtp = await resendClient.request('POST', '/api/auth/verify-otp/', {
      challenge_id: resent.json.data.challenge_id,
      otp: resentOtp,
    });
    assert.equal(validNewOtp.status, 200);

    const expiredClient = new HttpTestClient(appBaseUrl);
    const expiredLogin = await expiredClient.request('POST', '/api/auth/login/', {
      email: admin.email,
      password: admin.pw,
    });
    assert.equal(expiredLogin.status, 200);
    const expiredOtp = extractOtp(popLatestEmailFor(admin.email));
    const expiredChallengeId = expiredLogin.json.data.challenge_id;
    db.prepare('UPDATE otp_verifications SET expires_at = ? WHERE challenge_id = ?')
      .run(new Date().toISOString(), expiredChallengeId);
    const rejectedExpired = await expiredClient.request('POST', '/api/auth/verify-otp/', {
      challenge_id: expiredChallengeId,
      otp: expiredOtp,
    });
    assert.equal(rejectedExpired.status, 400);
    assert.match(rejectedExpired.json.message, /OTP expired/i);
    assert.equal(db.prepare('SELECT is_used FROM otp_verifications WHERE challenge_id = ?').get(expiredChallengeId).is_used, 1);
  });

  await t.test('Optional TOTP is encrypted and required after email OTP; authenticator codes cannot be replayed', async () => {
    const admin = adminConfigs[3];
    const { client } = await realLogin(admin.email, admin.pw);
    const setup = await client.request('POST', '/api/auth/mfa/totp/setup/', { password: admin.pw });
    assert.equal(setup.status, 200);
    const secret = setup.json.data.secret;
    assert.match(secret, /^[A-Z2-7]{32}$/);
    const storedFactor = db.prepare('SELECT secret_ciphertext, enabled FROM totp_factors WHERE user_id = (SELECT id FROM users WHERE email = ?)').get(admin.email);
    assert.ok(storedFactor.secret_ciphertext.startsWith(ENCRYPTED_PREFIX));
    assert.equal(storedFactor.enabled, 0);

    const setupCounter = Math.floor(Date.now() / 30000);
    const enabled = await client.request('POST', '/api/auth/mfa/totp/verify/', {
      totp: totpCode(secret, setupCounter),
    });
    assert.equal(enabled.status, 200);
    adminTotpSecrets.set(admin.email, secret);
    while (Math.floor(Date.now() / 30000) <= setupCounter) {
      await new Promise((resolve) => setTimeout(resolve, 200));
    }

    const { client: mfaClient } = await realLogin(admin.email, admin.pw);
    const userId = db.prepare('SELECT id FROM users WHERE email = ?').get(admin.email).id;
    assert.match(db.prepare("SELECT auth_method FROM user_sessions WHERE user_id = ? AND session_status = 'Active' ORDER BY id DESC LIMIT 1").get(userId).auth_method, /TOTP/);
    const lastAcceptedCounter = db.prepare('SELECT last_counter FROM totp_factors WHERE user_id = ?').get(userId).last_counter;

    const secondClient = new HttpTestClient(appBaseUrl);
    const login = await secondClient.request('POST', '/api/auth/login/', { email: admin.email, password: admin.pw });
    const otp = extractOtp(popLatestEmailFor(admin.email));
    const emailVerified = await secondClient.request('POST', '/api/auth/verify-otp/', {
      challenge_id: login.json.data.challenge_id,
      otp,
    });
    assert.equal(emailVerified.json.data.requires_mfa, true);
    const reused = await secondClient.request('POST', '/api/auth/mfa/login/verify/', {
      challenge_id: emailVerified.json.data.challenge_id,
      totp: totpCode(secret, lastAcceptedCounter),
    });
    assert.equal(reused.status, 400, 'A TOTP counter already used on another login must be rejected');
    assert.ok(mfaClient.cookies.has('medshield_session'));
  });

  await t.test('Password changes rotate the current session and revoke other sessions', async () => {
    const admin = adminConfigs[1];
    const { client: currentClient } = await realLogin(admin.email, admin.pw);
    const { client: otherClient } = await realLogin(admin.email, admin.pw);
    const changedPassword = 'RotatedAdmin#Password2026!';

    const changed = await currentClient.request('POST', '/api/auth/change-password/', {
      current_password: admin.pw,
      new_password: changedPassword,
      confirm_password: changedPassword,
    });
    assert.equal(changed.status, 200);
    assert.equal((await currentClient.request('GET', '/api/auth/profile/')).status, 200);
    assert.equal((await otherClient.request('GET', '/api/auth/profile/')).status, 401);
    const activeSessions = db.prepare(
      "SELECT COUNT(*) AS c FROM user_sessions WHERE user_id = (SELECT id FROM users WHERE email = ?) AND session_status = 'Active'"
    ).get(admin.email).c;
    assert.equal(activeSessions, 1);

    const restored = await currentClient.request('POST', '/api/auth/change-password/', {
      current_password: changedPassword,
      new_password: admin.pw,
      confirm_password: admin.pw,
    });
    assert.equal(restored.status, 200);
    assert.equal((await currentClient.request('GET', '/api/auth/profile/')).status, 200);
  });

  await t.test('Inactive sessions expire and logout-all revokes every device', async () => {
    const idle = await realLogin(adminConfigs[2].email, adminConfigs[2].pw);
    const sessionHash = hashSha256(idle.client.cookies.get('medshield_session'));
    db.prepare('UPDATE user_sessions SET last_activity = ? WHERE session_identifier_hash = ?')
      .run(new Date(Date.now() - 31 * 60 * 1000).toISOString(), sessionHash);
    const expired = await idle.client.request('GET', '/api/auth/profile/');
    assert.equal(expired.status, 401);
    assert.equal(
      db.prepare('SELECT session_status FROM user_sessions WHERE session_identifier_hash = ?').get(sessionHash).session_status,
      'Expired'
    );

    const singleSession = await realLogin(adminConfigs[2].email, adminConfigs[2].pw);
    const singleSessionHash = hashSha256(singleSession.client.cookies.get('medshield_session'));
    const loggedOutSession = await singleSession.client.request('POST', '/api/auth/logout/', {});
    assert.equal(loggedOutSession.status, 200);
    assert.equal((await singleSession.client.request('GET', '/api/auth/profile/')).status, 401);
    assert.equal(
      db.prepare('SELECT session_status FROM user_sessions WHERE session_identifier_hash = ?').get(singleSessionHash).session_status,
      'Closed'
    );

    const adminTwo = await realLogin(adminConfigs[1].email, adminConfigs[1].pw);
    const userId = db.prepare('SELECT id FROM users WHERE email = ?').get(adminConfigs[1].email).id;
    const loggedOut = await adminTwo.client.request('POST', '/api/auth/logout-all/', {});
    assert.equal(loggedOut.status, 200);
    assert.equal(db.prepare("SELECT COUNT(*) AS count FROM user_sessions WHERE user_id = ? AND session_status = 'Active'").get(userId).count, 0);
  });

  // Test 2: Unauthorized email cannot register
  await t.test('2. An unauthorized email cannot register', async () => {
    const guest = new HttpTestClient(appBaseUrl);
    const resPost = await guest.request('POST', '/api/auth/register/', {
      full_name: 'Unauthorized Person',
      email: 'intruder@external.com',
      role: 'Administrator',
      password: 'Password@1234!',
    });
    assert.equal(resPost.status, 403);
    assert.equal(resPost.json.message, 'Registration is restricted. Contact your system administrator.');
    const resGet = await guest.request('GET', '/api/auth/register/');
    assert.equal(resGet.status, 403);
    assert.equal(resGet.json.message, 'Registration is restricted. Contact your system administrator.');
    assert.equal(db.prepare('SELECT id FROM users WHERE email = ?').get('intruder@external.com'), undefined);
  });

  // Test 3: Unauthorized email cannot log in
  await t.test('3. An unauthorized email cannot log in', async () => {
    const guest = new HttpTestClient(appBaseUrl);
    const emailCountBefore = smtp.receivedEmails.length;
    const res = await guest.request('POST', '/api/auth/login/', {
      email: 'unauthorized.user@external.com',
      password: 'SomePassword#2026',
    });
    assert.equal(res.status, 401);
    assert.equal(smtp.receivedEmails.length, emailCountBefore, 'No OTP may be sent to unauthorized emails');
  });

  // Tests 4, 5, 6, 7: Admin invites Doctor -> actual email received -> OTP + password activation -> Doctor login
  const doctorEmail = 'dr.priya@hospital.org';
  const doctorPassword = 'DocStrong#Password2026!';
  let doctorUserId;

  await t.test('4 & 5. Administrator can invite a doctor and doctor receives actual invitation email', async () => {
    // Verify CSRF protection blocks missing CSRF token on cookie-authed POST
    const csrfBlocked = await primaryAdminClient.request(
      'POST',
      '/api/users/',
      { full_name: 'Dr. Priya Nair', email: doctorEmail, role: 'Doctor', department: 'Cardiology' },
      { omitCsrf: true }
    );
    assert.equal(csrfBlocked.status, 403, 'CSRF middleware must block mutating cookie requests without X-CSRFToken');

    const beforeEmails = smtp.receivedEmails.length;
    const invRes = await primaryAdminClient.request('POST', '/api/users/', {
      full_name: 'Dr. Priya Nair',
      email: doctorEmail,
      role: 'Doctor',
      department: 'Cardiology',
    });
    assert.equal(invRes.status, 201);
    assert.equal(invRes.json.data.user.account_status, 'Pending');
    assert.equal(invRes.json.data.user.invitation_status, 'Pending');
    doctorUserId = invRes.json.data.user.id;

    assert.equal(smtp.receivedEmails.length, beforeEmails + 1);
    const invMail = popLatestEmailFor(doctorEmail);
    assert.ok(invMail, 'Actual invitation email must arrive in SMTP inbox');
    const activationUrl = new URL(extractInvitationUrl(invMail));
    assert.equal(activationUrl.origin, 'https://portal.medshield.example');
    assert.match(activationUrl.hash, /^#accept-invitation\?token=/);

    // Duplicate email rejected
    const dupRes = await primaryAdminClient.request('POST', '/api/users/', {
      full_name: 'Duplicate',
      email: doctorEmail,
      role: 'Doctor',
    });
    assert.equal(dupRes.status, 400);

    // Pending user cannot log in before verification
    const earlyLogin = await new HttpTestClient(appBaseUrl).request('POST', '/api/auth/login/', {
      email: doctorEmail,
      password: doctorPassword,
    });
    assert.ok([401, 403].includes(earlyLogin.status));
  });

  await t.test('6 & 7. Doctor verifies email with real OTP, activates account, and logs in with OTP', async () => {
    const invMail = popLatestEmailFor(doctorEmail);
    const token = extractInvitationToken(invMail);
    const guest = new HttpTestClient(appBaseUrl);

    const valRes = await guest.request('GET', `/api/auth/invitation/?token=${encodeURIComponent(token)}`);
    assert.equal(valRes.status, 200, `Invitation validation failed: ${valRes.json.message}`);
    assert.equal(valRes.json.data.email, doctorEmail);
    assert.equal(valRes.json.data.role, 'Doctor');

    const beforeWrongEmail = smtp.receivedEmails.length;
    const wrongEmailOtp = await guest.request('POST', '/api/auth/invitation/send-otp/', {
      token,
      email: 'different.person@hospital.org',
    });
    assert.equal(wrongEmailOtp.status, 400);
    assert.equal(smtp.receivedEmails.length, beforeWrongEmail);

    const enteredEmail = `  ${doctorEmail.toUpperCase()}  `;
    const sendOtpRes = await guest.request('POST', '/api/auth/invitation/send-otp/', { token, email: enteredEmail });
    assert.equal(sendOtpRes.status, 200, `Invitation OTP delivery failed: ${sendOtpRes.json.message}`);
    const firstOtpMail = popLatestEmailFor(doctorEmail);
    const firstOtp = extractOtp(firstOtpMail);
    const firstOtpRecord = db.prepare('SELECT expires_at, created_at FROM otp_verifications WHERE challenge_id = ?')
      .get(sendOtpRes.json.data.challenge_id);
    assert.equal(Date.parse(firstOtpRecord.expires_at) - Date.parse(firstOtpRecord.created_at), 2 * 60 * 1000);
    assert.equal(Date.parse(sendOtpRes.json.data.expires_at), Date.parse(firstOtpRecord.expires_at));
    assert.equal(sendOtpRes.json.data.expires_in_seconds, 120);
    const expiredTimestamp = new Date(Date.now() - 10 * 60 * 1000).toISOString();
    db.prepare('UPDATE otp_verifications SET expires_at = ?, last_sent_at = ? WHERE challenge_id = ?')
      .run(expiredTimestamp, expiredTimestamp, sendOtpRes.json.data.challenge_id);
    const expiredOtpActivation = await guest.request('POST', '/api/auth/invitation/accept/', {
      token,
      email: enteredEmail,
      challenge_id: sendOtpRes.json.data.challenge_id,
      otp: firstOtp,
      password: doctorPassword,
      confirm_password: doctorPassword,
    });
    assert.equal(expiredOtpActivation.status, 400);
    assert.match(expiredOtpActivation.json.message, /expired/i);
    assert.equal(
      db.prepare('SELECT is_used FROM otp_verifications WHERE challenge_id = ?').get(sendOtpRes.json.data.challenge_id).is_used,
      1
    );

    const resentOtpRes = await guest.request('POST', '/api/auth/invitation/send-otp/', { token, email: enteredEmail });
    assert.equal(resentOtpRes.status, 200, `Resending an expired OTP failed: ${resentOtpRes.json.message}`);
    const otpMail = popLatestEmailFor(doctorEmail);
    const otp = extractOtp(otpMail);

    const wrongEmailActivation = await guest.request('POST', '/api/auth/invitation/accept/', {
      token,
      email: 'different.person@hospital.org',
      challenge_id: resentOtpRes.json.data.challenge_id,
      otp,
      password: doctorPassword,
      confirm_password: doctorPassword,
    });
    assert.equal(wrongEmailActivation.status, 400);

    const acceptRes = await guest.request('POST', '/api/auth/invitation/accept/', {
      token,
      email: enteredEmail,
      challenge_id: resentOtpRes.json.data.challenge_id,
      otp,
      password: doctorPassword,
      confirm_password: doctorPassword,
    });
    assert.equal(acceptRes.status, 200, `Invitation activation failed: ${acceptRes.json.message}`);
    assert.equal(acceptRes.json.data.user.account_status, 'Active');

    // Single-use invitation link must fail on reuse
    const reuseToken = await guest.request('GET', `/api/auth/invitation/?token=${encodeURIComponent(token)}`);
    assert.equal(reuseToken.status, 400);

    // Doctor logs in with real email OTP -> role redirect = health-analysis
    const { client: docClient, loginData } = await realLogin(doctorEmail, doctorPassword);
    assert.equal(loginData.user.role, 'Doctor');
    assert.equal(loginData.role_redirect, 'health-analysis');

    // Doctor can access patients and submit health readings
    const assignment = await primaryAdminClient.request('PUT', '/api/patients/PAT-1002/assignments/', {
      user_ids: [doctorUserId],
    });
    assert.equal(assignment.status, 200);
    assert.equal((await docClient.request('GET', '/api/patients/')).status, 200);
    assert.equal((await docClient.request('GET', '/api/health/readings/?patient_code=PAT-1001')).status, 200);
    const readPost = await docClient.request('POST', '/api/health/readings/', {
      patient_code: 'PAT-1002',
      heart_rate: 84,
      body_temperature: 36.9,
      spo2_level: 98,
      systolic_bp: 120,
      diastolic_bp: 78,
      respiratory_rate: 16,
    });
    assert.equal(readPost.status, 201);
    assert.match(readPost.json.data.analysis.recommended_action, /No significant abnormalities detected in the recorded readings/);

    // Test 8: Deactivate Doctor -> immediately revokes active session & prevents future login
    const deact = await primaryAdminClient.request('PATCH', `/api/users/${doctorUserId}/status/`, {
      account_status: 'Inactive',
    });
    assert.equal(deact.status, 200);
    assert.equal(deact.json.data.account_status, 'Inactive');

    const revokedAccess = await docClient.request('GET', '/api/patients/');
    assert.equal(revokedAccess.status, 401, 'Deactivation must immediately revoke existing active session cookies');
  });

  await t.test('8. A deactivated user cannot log in', async () => {
    const client = new HttpTestClient(appBaseUrl);
    const res = await client.request('POST', '/api/auth/login/', {
      email: doctorEmail,
      password: doctorPassword,
    });
    assert.equal(res.status, 403);
    assert.match(res.json.message, /deactivated/i);
  });

  await t.test('Production refuses to send invitations with a loopback frontend URL', async () => {
    const previousHost = process.env.HOST;
    const previousFrontendUrl = invitationFrontendUrl;
    const beforeEmails = smtp.receivedEmails.length;
    process.env.HOST = '0.0.0.0';
    invitationFrontendUrl = 'http://localhost:4173';
    try {
      const blocked = await primaryAdminClient.request('POST', '/api/users/', {
        full_name: 'Blocked Public URL',
        email: 'blocked.public-url@hospital.org',
        role: 'Healthcare Staff',
      });
      assert.equal(blocked.status, 503);
      assert.match(blocked.json.message, /FRONTEND_BASE_URL/);
      assert.equal(smtp.receivedEmails.length, beforeEmails);
      assert.equal(db.prepare('SELECT id FROM users WHERE email = ?').get('blocked.public-url@hospital.org'), undefined);

      invitationFrontendUrl = '';
      const missing = await primaryAdminClient.request('POST', '/api/users/', {
        full_name: 'Missing Public URL',
        email: 'missing.public-url@hospital.org',
        role: 'Healthcare Staff',
      });
      assert.equal(missing.status, 503);
      assert.equal(smtp.receivedEmails.length, beforeEmails);
      assert.equal(db.prepare('SELECT id FROM users WHERE email = ?').get('missing.public-url@hospital.org'), undefined);
    } finally {
      invitationFrontendUrl = previousFrontendUrl;
      if (previousHost === undefined) delete process.env.HOST;
      else process.env.HOST = previousHost;
    }
  });

  await t.test('Staff invitation activation works from a separate client using the configured public HTTPS link', async () => {
    const email = 'staff.activation@hospital.org';
    const password = 'StaffActivation#Password2026!';
    const invited = await primaryAdminClient.request('POST', '/api/users/', {
      full_name: 'Nisha Activation',
      email,
      role: 'Healthcare Staff',
    });
    assert.equal(invited.status, 201);

    const invitationEmail = popLatestEmailFor(email);
    const activationUrl = new URL(extractInvitationUrl(invitationEmail));
    assert.equal(activationUrl.origin, 'https://portal.medshield.example');
    assert.match(activationUrl.hash, /^#accept-invitation\?token=/);
    const token = extractInvitationToken(invitationEmail);

    const frontend = await fetch(appBaseUrl + '/');
    assert.equal(frontend.status, 200);
    assert.match(await frontend.text(), /js\/pages\/authPages\.js/);
    const acceptancePage = await fetch(appBaseUrl + '/js/pages/authPages.js');
    assert.equal(acceptancePage.status, 200);
    assert.match(await acceptancePage.text(), /renderAcceptInvitation/);

    const inviteeDevice = new HttpTestClient(appBaseUrl);
    const invalid = await inviteeDevice.request('GET', '/api/auth/invitation/?token=invalid-token');
    assert.equal(invalid.status, 400);
    const validation = await inviteeDevice.request('GET', `/api/auth/invitation/?token=${encodeURIComponent(token)}`);
    assert.equal(validation.status, 200);
    assert.equal(validation.json.data.email, email);
    assert.equal(validation.json.data.role, 'Healthcare Staff');
    assert.equal(validation.json.data.status, 'Pending');
    const storedToken = db.prepare('SELECT token_hash FROM user_invitations WHERE user_id = ? ORDER BY id DESC LIMIT 1')
      .get(invited.json.data.user.id);
    assert.equal(storedToken.token_hash, hashSha256(token));
    assert.notEqual(storedToken.token_hash, token);
    const pendingInvitation = db.prepare(`
      SELECT expires_at, created_at FROM user_invitations
      WHERE user_id = ? ORDER BY id DESC LIMIT 1
    `).get(invited.json.data.user.id);
    assert.equal(Date.parse(pendingInvitation.expires_at) - Date.parse(pendingInvitation.created_at), 48 * 60 * 60 * 1000);

    const unauthorizedActivation = await inviteeDevice.request('POST', '/api/auth/invitation/accept/', {
      token,
      email,
      challenge_id: 'unknown-challenge',
      otp: '000000',
      password,
      confirm_password: password,
    });
    assert.equal(unauthorizedActivation.status, 400);
    assert.equal(db.prepare('SELECT account_status FROM users WHERE id = ?').get(invited.json.data.user.id).account_status, 'Pending');

    const otpResponse = await inviteeDevice.request('POST', '/api/auth/invitation/send-otp/', { token, email });
    assert.equal(otpResponse.status, 200);
    const otp = extractOtp(popLatestEmailFor(email));
    const activation = await inviteeDevice.request('POST', '/api/auth/invitation/accept/', {
      token,
      email,
      challenge_id: otpResponse.json.data.challenge_id,
      otp,
      password,
      confirm_password: password,
    });
    assert.equal(activation.status, 200, activation.json.message);
    assert.equal(activation.json.data.user.role, 'Healthcare Staff');
    assert.equal(activation.json.data.user.account_status, 'Active');

    const storedInvitation = db.prepare(`
      SELECT i.status, i.is_used, i.accepted_at, u.account_status, u.email_verified
      FROM user_invitations i JOIN users u ON u.id = i.user_id
      WHERE i.user_id = ? ORDER BY i.id DESC LIMIT 1
    `).get(invited.json.data.user.id);
    assert.equal(storedInvitation.status, 'Accepted');
    assert.equal(storedInvitation.is_used, 1);
    assert.ok(storedInvitation.accepted_at);
    assert.equal(storedInvitation.account_status, 'Active');
    assert.equal(storedInvitation.email_verified, 1);

    const reused = await inviteeDevice.request('GET', `/api/auth/invitation/?token=${encodeURIComponent(token)}`);
    assert.equal(reused.status, 400);
    const { client: activatedStaff, loginData } = await realLogin(email, password);
    assert.equal(loginData.user.role, 'Healthcare Staff');
    assert.equal(loginData.role_redirect, 'staff-portal');
    assert.equal((await activatedStaff.request('GET', '/api/patients/')).status, 200);

    const deactivatedStaff = await primaryAdminClient.request('PATCH', `/api/users/${invited.json.data.user.id}/status/`, {
      account_status: 'Inactive',
    });
    assert.equal(deactivatedStaff.status, 200);
    assert.equal((await activatedStaff.request('GET', '/api/patients/')).status, 401);
    const blockedInactiveLogin = await inviteeDevice.request('POST', '/api/auth/login/', { email, password });
    assert.equal(blockedInactiveLogin.status, 403);
  });

  await t.test('Expired and revoked invitations are persisted and cannot be accepted', async () => {
    const expiredEmail = 'staff.expired@hospital.org';
    const expiredInvite = await primaryAdminClient.request('POST', '/api/users/', {
      full_name: 'Expired Invite',
      email: expiredEmail,
      role: 'Healthcare Staff',
    });
    assert.equal(expiredInvite.status, 201);
    const expiredToken = extractInvitationToken(popLatestEmailFor(expiredEmail));
    const expiredRow = db.prepare('SELECT id FROM user_invitations WHERE user_id = ? ORDER BY id DESC LIMIT 1')
      .get(expiredInvite.json.data.user.id);
    db.prepare('UPDATE user_invitations SET expires_at = ? WHERE id = ?')
      .run(new Date(Date.now() - 1000).toISOString(), expiredRow.id);

    const inviteeDevice = new HttpTestClient(appBaseUrl);
    const expiredResponse = await inviteeDevice.request('GET', `/api/auth/invitation/?token=${encodeURIComponent(expiredToken)}`);
    assert.equal(expiredResponse.status, 400);
    const expiredStatus = db.prepare('SELECT status, is_used FROM user_invitations WHERE id = ?').get(expiredRow.id);
    assert.equal(expiredStatus.status, 'Expired');
    assert.equal(expiredStatus.is_used, 1);
    const listedUsers = await primaryAdminClient.request('GET', '/api/users/?role=Healthcare%20Staff');
    assert.equal(listedUsers.json.data.results.find((user) => user.id === expiredInvite.json.data.user.id).invitation_status, 'Expired');

    const resent = await primaryAdminClient.request('POST', `/api/users/${expiredInvite.json.data.user.id}/resend-invitation/`, {});
    assert.equal(resent.status, 200);
    const resentToken = extractInvitationToken(popLatestEmailFor(expiredEmail));
    assert.notEqual(resentToken, expiredToken);
    assert.equal((await inviteeDevice.request('GET', `/api/auth/invitation/?token=${encodeURIComponent(resentToken)}`)).status, 200);

    const revokedEmail = 'staff.revoked@hospital.org';
    const revokedInvite = await primaryAdminClient.request('POST', '/api/users/', {
      full_name: 'Revoked Invite',
      email: revokedEmail,
      role: 'Healthcare Staff',
    });
    assert.equal(revokedInvite.status, 201);
    const revokedToken = extractInvitationToken(popLatestEmailFor(revokedEmail));
    const deactivated = await primaryAdminClient.request('PATCH', `/api/users/${revokedInvite.json.data.user.id}/status/`, {
      account_status: 'Inactive',
    });
    assert.equal(deactivated.status, 200);
    const revokedStatus = db.prepare('SELECT status, is_used FROM user_invitations WHERE user_id = ? ORDER BY id DESC LIMIT 1')
      .get(revokedInvite.json.data.user.id);
    assert.equal(revokedStatus.status, 'Revoked');
    assert.equal(revokedStatus.is_used, 1);
    const revokedResponse = await inviteeDevice.request('GET', `/api/auth/invitation/?token=${encodeURIComponent(revokedToken)}`);
    assert.equal(revokedResponse.status, 400);
  });

  // Helper to invite & activate any role cleanly via real SMTP emails
  async function inviteActivateAndLogin({ full_name, email, role, password }) {
    const inv = await primaryAdminClient.request('POST', '/api/users/', { full_name, email, role });
    assert.equal(inv.status, 201);
    const token = extractInvitationToken(popLatestEmailFor(email));
    const guest = new HttpTestClient(appBaseUrl);
    const sendOtp = await guest.request('POST', '/api/auth/invitation/send-otp/', { token, email });
    assert.equal(sendOtp.status, 200, `Invitation OTP delivery failed for ${email}: ${sendOtp.json.message}`);
    const otp = extractOtp(popLatestEmailFor(email));
    const acc = await guest.request('POST', '/api/auth/invitation/accept/', {
      token,
      email,
      challenge_id: sendOtp.json.data.challenge_id,
      otp,
      password,
      confirm_password: password,
    });
    assert.equal(acc.status, 200, `Invitation activation failed for ${email}: ${acc.json.message}`);
    return await realLogin(email, password);
  }

  // Test 9: Healthcare Staff and Doctors share clinical records; assignments remain metadata only
  await t.test('Doctors and Healthcare Staff share patient records, readings, alerts, and reports', async () => {
    const dashboardPatientCountBefore = db.prepare('SELECT COUNT(*) AS count FROM patients WHERE is_archived = 0').get().count;
    const { client: staffClient, loginData } = await inviteActivateAndLogin({
      full_name: 'Meera Nair',
      email: 'staff.meera@hospital.org',
      role: 'Healthcare Staff',
      password: 'StaffStrong#Password2026!',
    });
    healthcareStaffClient = staffClient;
    healthcareStaffId = db.prepare('SELECT id FROM users WHERE email = ?').get('staff.meera@hospital.org').id;
    healthcareStaffPatientCode = 'PAT-STAFF-001';
    assert.equal(loginData.role_redirect, 'staff-portal');

    assert.equal((await staffClient.request('GET', '/api/users/')).status, 403);
    assert.equal((await staffClient.request('POST', '/api/users/', { full_name: 'X', email: 'x@h.org', role: 'Doctor' })).status, 403);
    assert.equal((await staffClient.request('GET', '/api/audit-logs/')).status, 403);
    assert.equal((await staffClient.request('GET', '/api/core/settings/')).status, 403);
    assert.equal((await staffClient.request('GET', '/api/security/events/')).status, 403);
    assert.equal((await staffClient.request('GET', `/api/users/${healthcareStaffId}/assigned-patients/`)).status, 403);

    const guest = new HttpTestClient(appBaseUrl);
    assert.equal((await guest.request('GET', '/api/patients/')).status, 401, 'Unauthenticated users cannot access the staff portal API');

    const invalidPatient = await staffClient.request('POST', '/api/patients/', {
      patient_code: 'PAT-STAFF-BAD',
      patient_name: 'X',
      age: 0,
      gender: 'Other',
    });
    assert.equal(invalidPatient.status, 400, 'Patient input must be validated on the backend');

    const created = await staffClient.request('POST', '/api/patients/', {
      patient_code: healthcareStaffPatientCode,
      patient_name: 'Fictional Staff Portal Patient',
      age: 37,
      gender: 'Other',
      ward: 'Staff Portal Test',
      attending_physician: 'Test Clinician',
      contact_number: '000-STAFF',
    });
    assert.equal(created.status, 201);
    assert.equal(created.json.data.patient_code, healthcareStaffPatientCode);
    const savedPatient = db.prepare('SELECT patient_name, created_by_id FROM patients WHERE patient_code = ?').get(healthcareStaffPatientCode);
    assert.ok(savedPatient.patient_name.startsWith(ENCRYPTED_PREFIX));
    assert.equal(decryptValue(savedPatient.patient_name), 'Fictional Staff Portal Patient');
    assert.equal(savedPatient.created_by_id, healthcareStaffId);
    assert.ok(db.prepare('SELECT 1 FROM patient_assignments WHERE user_id = ? AND patient_id = (SELECT id FROM patients WHERE patient_code = ?)').get(healthcareStaffId, healthcareStaffPatientCode));

    const staffPatients = await staffClient.request('GET', '/api/patients/');
    assert.equal(staffPatients.status, 200);
    assert.ok(staffPatients.json.data.results.some((patient) => patient.patient_code === healthcareStaffPatientCode));
    assert.ok(staffPatients.json.data.results.some((patient) => patient.patient_code === 'PAT-1001'));
    assert.equal((await staffClient.request('GET', '/api/patients/PAT-1001/')).status, 200);
    assert.equal((await staffClient.request('GET', '/api/health/readings/?patient_code=PAT-1001')).status, 200);

    const updated = await staffClient.request('PATCH', `/api/patients/${healthcareStaffPatientCode}/`, {
      patient_name: 'Fictional Staff Portal Patient Updated',
      age: 38,
    });
    assert.equal(updated.status, 200);
    assert.equal(decryptValue(db.prepare('SELECT patient_name FROM patients WHERE patient_code = ?').get(healthcareStaffPatientCode).patient_name), 'Fictional Staff Portal Patient Updated');

    const reading = await staffClient.request('POST', '/api/health/readings/', {
      patient_code: healthcareStaffPatientCode,
      heart_rate: 132,
      body_temperature: 38.6,
      spo2_level: 86,
      systolic_bp: 138,
      diastolic_bp: 88,
      respiratory_rate: 24,
    });
    assert.equal(reading.status, 201);
    assert.ok(db.prepare('SELECT 1 FROM health_readings WHERE reading_code = ? AND recorded_by_id = ?').get(reading.json.data.reading.reading_code, healthcareStaffId));

    const { client: doctorClient } = await inviteActivateAndLogin({
      full_name: 'Shared Records Doctor',
      email: 'doctor.shared@hospital.org',
      role: 'Doctor',
      password: 'DoctorShared#Password2026!',
    });
    const doctorId = db.prepare('SELECT id FROM users WHERE email = ?').get('doctor.shared@hospital.org').id;
    const doctorPatientCode = 'PAT-DOCTOR-001';
    const doctorPatients = await doctorClient.request('GET', '/api/patients/');
    assert.ok(doctorPatients.json.data.results.some((patient) => patient.patient_code === healthcareStaffPatientCode));
    assert.equal((await doctorClient.request('GET', `/api/patients/${healthcareStaffPatientCode}/`)).status, 200);
    assert.ok((await doctorClient.request('GET', `/api/health/readings/?patient_code=${healthcareStaffPatientCode}`))
      .json.data.results.some((saved) => saved.reading_code === reading.json.data.reading.reading_code));
    assert.ok(db.prepare('SELECT 1 FROM alerts WHERE patient_id = (SELECT id FROM patients WHERE patient_code = ?) AND alert_type = ?')
      .get(healthcareStaffPatientCode, 'Health Alert'));
    const doctorAlerts = await doctorClient.request('GET', '/api/alerts/');
    const sharedAlert = doctorAlerts.json.data.results.find((alert) => alert.patient_code === healthcareStaffPatientCode);
    assert.ok(sharedAlert, 'Doctors can view Healthcare Staff-created patient alerts');
    assert.equal((await doctorClient.request('PATCH', `/api/alerts/${sharedAlert.alert_code}/`, { status: 'Acknowledged' })).status, 200);
    const updatedSharedAlert = await staffClient.request('GET', '/api/alerts/');
    assert.equal(updatedSharedAlert.json.data.results.find((alert) => alert.alert_code === sharedAlert.alert_code).alert_status, 'Acknowledged');

    const doctorCreated = await doctorClient.request('POST', '/api/patients/', {
      patient_code: doctorPatientCode,
      patient_name: 'Fictional Doctor Portal Patient',
      age: 46,
      gender: 'Other',
      ward: 'Doctor Portal Test',
      attending_physician: 'Shared Records Doctor',
    });
    assert.equal(doctorCreated.status, 201);
    assert.equal(db.prepare('SELECT created_by_id FROM patients WHERE patient_code = ?').get(doctorPatientCode).created_by_id, doctorId);
    assert.equal(db.prepare('SELECT COUNT(*) AS count FROM patient_assignments WHERE user_id = ? AND patient_id = (SELECT id FROM patients WHERE patient_code = ?)')
      .get(healthcareStaffId, doctorPatientCode).count, 0);
    const doctorReading = await doctorClient.request('POST', '/api/health/readings/', {
      patient_code: doctorPatientCode,
      heart_rate: 80,
      body_temperature: 36.8,
      spo2_level: 98,
      systolic_bp: 120,
      diastolic_bp: 80,
      respiratory_rate: 16,
    });
    assert.equal(doctorReading.status, 201);
    assert.equal(db.prepare('SELECT recorded_by_id FROM health_readings WHERE reading_code = ?')
      .get(doctorReading.json.data.reading.reading_code).recorded_by_id, doctorId);

    const staffSharedPatients = await staffClient.request('GET', '/api/patients/');
    assert.ok(staffSharedPatients.json.data.results.some((patient) => patient.patient_code === doctorPatientCode));
    assert.equal((await staffClient.request('GET', `/api/patients/${doctorPatientCode}/`)).status, 200);
    assert.ok((await staffClient.request('GET', `/api/health/readings/?patient_code=${doctorPatientCode}`))
      .json.data.results.some((saved) => saved.reading_code === doctorReading.json.data.reading.reading_code));
    const doctorUpdate = await doctorClient.request('PATCH', `/api/patients/${healthcareStaffPatientCode}/`, {
      patient_name: 'Fictional Staff Portal Patient Updated by Doctor',
    });
    assert.equal(doctorUpdate.status, 200);
    assert.equal((await staffClient.request('GET', `/api/patients/${healthcareStaffPatientCode}/`)).json.data.patient_name,
      'Fictional Staff Portal Patient Updated by Doctor');
    const staffUpdate = await staffClient.request('PATCH', `/api/patients/${doctorPatientCode}/`, {
      patient_name: 'Fictional Doctor Portal Patient Updated by Staff',
    });
    assert.equal(staffUpdate.status, 200);
    assert.equal((await doctorClient.request('GET', `/api/patients/${doctorPatientCode}/`)).json.data.patient_name,
      'Fictional Doctor Portal Patient Updated by Staff');

    const pdfFixture = makeValidPdfFixture();
    const reportEndpoint = `/api/patients/${healthcareStaffPatientCode}/reports/`;
    const reportMetadataHeader = Buffer.from(JSON.stringify({
      title: 'Fictional Lab Report',
      category: 'Lab Results',
      report_date: '2026-12-02',
      description: 'Automated temporary test report',
    })).toString('base64url');
    const reportUploadHeaders = (overrides) => Object.assign({
      'Content-Type': 'application/pdf',
      'X-Upload-Filename': encodeURIComponent('fictional-lab-report.pdf'),
      'X-Report-Metadata': reportMetadataHeader,
    }, overrides || {});
    const uploaded = await staffClient.request(
      'POST',
      reportEndpoint,
      pdfFixture,
      { rawBody: true, extraHeaders: reportUploadHeaders() }
    );
    assert.equal(uploaded.status, 201, uploaded.json.message);
    uploadedMedicalReportId = uploaded.json.data.id;
    assert.match(uploadedMedicalReportId, /^[a-f0-9-]{36}$/i);
    assert.equal(uploaded.json.data.uploaded_by_id, healthcareStaffId);
    const storedReport = db.prepare('SELECT * FROM patient_medical_reports WHERE report_code = ?').get(uploadedMedicalReportId);
    assert.equal(storedReport.patient_id, db.prepare('SELECT id FROM patients WHERE patient_code = ?').get(healthcareStaffPatientCode).id);
    assert.equal(storedReport.uploaded_by_name, 'Meera Nair');
    const storedReportPath = path.join(tmpDir, 'private-medical-reports', `${storedReport.storage_key}.enc`);
    const storedReportBytes = fs.readFileSync(storedReportPath);
    assert.ok(storedReportBytes.subarray(0, 4).equals(Buffer.from('MSR1')));
    assert.ok(!storedReportBytes.subarray(0, 5).equals(Buffer.from('%PDF-')));
    assert.equal((await fetch(`${appBaseUrl}/data/private-medical-reports/${storedReport.storage_key}.enc`)).status, 403);
    const legacyReportPath = path.join(tmpDir, 'private-medical-reports', `${storedReport.storage_key}.pdf`);
    fs.writeFileSync(legacyReportPath, pdfFixture);
    fs.unlinkSync(storedReportPath);
    const migratedLegacyReport = await doctorClient.request('GET', `/api/medical-reports/${uploadedMedicalReportId}/view/`);
    assert.equal(migratedLegacyReport.status, 200);
    assert.deepEqual(migratedLegacyReport.body, pdfFixture);
    assert.ok(fs.existsSync(storedReportPath), 'Legacy reports are encrypted when opened');
    assert.ok(!fs.existsSync(legacyReportPath), 'The legacy plaintext file is removed after verified migration');

    for (const client of [staffClient, doctorClient, primaryAdminClient]) {
      const reports = await client.request('GET', reportEndpoint);
      assert.equal(reports.status, 200);
      assert.ok(reports.json.data.results.some((report) =>
        report.id === uploadedMedicalReportId && report.title === 'Fictional Lab Report' &&
        report.uploaded_by_name === 'Meera Nair' && report.uploaded_by_role === 'Healthcare Staff'
      ));
    }

    const openedReport = await doctorClient.request('GET', `/api/medical-reports/${uploadedMedicalReportId}/view/`);
    assert.equal(openedReport.status, 200);
    assert.match(openedReport.headers.get('content-type'), /application\/pdf/);
    assert.match(openedReport.headers.get('content-disposition'), /^inline/);
    assert.deepEqual(openedReport.body, pdfFixture);
    const downloadedReport = await primaryAdminClient.request('GET', `/api/medical-reports/${uploadedMedicalReportId}/download/`);
    assert.equal(downloadedReport.status, 200);
    assert.match(downloadedReport.headers.get('content-disposition'), /^attachment/);
    assert.deepEqual(downloadedReport.body, pdfFixture);
    const scanCountBeforeRejectedFile = medicalReportScanCount;
    rejectNextMedicalReportScan = true;
    const scanRejected = await staffClient.request('POST', reportEndpoint, pdfFixture, {
      rawBody: true,
      extraHeaders: reportUploadHeaders({ 'X-Upload-Filename': encodeURIComponent('scanner-rejected.pdf') }),
    });
    assert.equal(scanRejected.status, 422);
    assert.equal(medicalReportScanCount, scanCountBeforeRejectedFile + 1);
    assert.equal(db.prepare('SELECT COUNT(*) AS count FROM patient_medical_reports WHERE patient_id = ?')
      .get(storedReport.patient_id).count, 1, 'Scanner-rejected files are not recorded or stored');
    assert.equal(fs.readdirSync(path.join(tmpDir, 'private-medical-reports')).some((name) => name.endsWith('.scan.pdf')), false);
    medicalReportScanFailureCode = 'MEDICAL_REPORT_SCANNER_UNAVAILABLE';
    const scanUnavailable = await staffClient.request('POST', reportEndpoint, pdfFixture, {
      rawBody: true,
      extraHeaders: reportUploadHeaders({ 'X-Upload-Filename': encodeURIComponent('scanner-unavailable.pdf') }),
    });
    assert.equal(scanUnavailable.status, 503, 'Uploads fail closed when malware scanning is unavailable');
    assert.equal(db.prepare('SELECT COUNT(*) AS count FROM patient_medical_reports WHERE patient_id = ?')
      .get(storedReport.patient_id).count, 1);
    assert.equal(fs.readdirSync(path.join(tmpDir, 'private-medical-reports')).some((name) => name.endsWith('.scan.pdf')), false);
    assert.equal((await doctorClient.request(
      'POST',
      reportEndpoint,
      pdfFixture,
      { rawBody: true, extraHeaders: reportUploadHeaders({ 'X-Upload-Filename': encodeURIComponent('doctor-upload.pdf') }) }
    )).status, 403, 'Only Healthcare Staff may upload medical reports');

    const unauthorizedReportClient = new HttpTestClient(appBaseUrl);
    assert.equal((await unauthorizedReportClient.request('GET', `/api/medical-reports/${uploadedMedicalReportId}/view/`)).status, 401);
    assert.equal((await unauthorizedReportClient.request('POST', reportEndpoint, pdfFixture, {
      rawBody: true,
      extraHeaders: reportUploadHeaders(),
    })).status, 401, 'Unauthenticated upload attempts are rejected');

    const uploadInvalid = async (client, pathName, bytes, headers) =>
      client.request('POST', pathName, bytes, { rawBody: true, extraHeaders: headers });
    assert.equal((await uploadInvalid(staffClient, reportEndpoint, pdfFixture,
      reportUploadHeaders({ 'X-Upload-Filename': encodeURIComponent('wrong-extension.txt') }))).status, 400,
    'Only .pdf file names are accepted');
    assert.equal((await uploadInvalid(staffClient, reportEndpoint, pdfFixture,
      reportUploadHeaders({ 'Content-Type': 'text/plain', 'X-Upload-Filename': encodeURIComponent('wrong-mime.pdf') }))).status, 415,
    'Only application/pdf uploads are accepted');
    assert.equal((await uploadInvalid(staffClient, reportEndpoint, Buffer.from('not a PDF'),
      reportUploadHeaders({ 'X-Upload-Filename': encodeURIComponent('invalid-signature.pdf') }))).status, 415,
    'PDF signature and EOF marker are checked');
    assert.equal((await uploadInvalid(staffClient, reportEndpoint, Buffer.from('%PDF-1.4\n%%EOF\n'),
      reportUploadHeaders({ 'X-Upload-Filename': encodeURIComponent('malformed-structure.pdf') }))).status, 415,
    'PDF syntax and page structure are parsed');
    assert.equal((await uploadInvalid(staffClient, reportEndpoint, Buffer.alloc(1025, 0x20),
      reportUploadHeaders({ 'X-Upload-Filename': encodeURIComponent('oversized.pdf') }))).status, 413,
    'Configured upload size limit is enforced');
    assert.equal((await uploadInvalid(staffClient, '/api/patients/PAT-MISSING/reports/', pdfFixture,
      reportUploadHeaders({ 'X-Upload-Filename': encodeURIComponent('missing-patient.pdf') }))).status, 404,
    'Reports cannot be uploaded without an existing active patient');
    assert.ok(db.prepare(`
      SELECT COUNT(*) AS count FROM audit_logs
      WHERE action = 'Medical Report Upload Rejected' AND module_name = 'Patient Medical Reports'
    `).get().count >= 8, 'Rejected and unauthenticated upload attempts are audited');

    const adminPatientList = await primaryAdminClient.request('GET', '/api/patients/');
    assert.ok(adminPatientList.json.data.results.some((patient) => patient.patient_code === healthcareStaffPatientCode));
    assert.ok(adminPatientList.json.data.results.some((patient) => patient.patient_code === doctorPatientCode));
    const adminDashboard = await primaryAdminClient.request('GET', '/api/dashboard/overview/');
    assert.equal(adminDashboard.status, 200);
    assert.equal(adminDashboard.json.data.total_registered_patients, dashboardPatientCountBefore + 2);
    const staffDashboard = await staffClient.request('GET', '/api/dashboard/overview/');
    const doctorDashboard = await doctorClient.request('GET', '/api/dashboard/overview/');
    assert.equal(staffDashboard.json.data.total_registered_patients, dashboardPatientCountBefore + 2);
    assert.equal(doctorDashboard.json.data.total_registered_patients, dashboardPatientCountBefore + 2);
    const adminUsers = await primaryAdminClient.request('GET', '/api/users/?role=Healthcare%20Staff');
    const staffRecord = adminUsers.json.data.results.find((user) => user.id === healthcareStaffId);
    assert.ok(staffRecord);
    assert.equal(staffRecord.assigned_patient_count, 1);
    const assignments = await primaryAdminClient.request('GET', `/api/users/${healthcareStaffId}/assigned-patients/`);
    assert.equal(assignments.status, 200);
    assert.ok(assignments.json.data.results.some((patient) => patient.patient_code === healthcareStaffPatientCode));
    const reassigned = await primaryAdminClient.request('PUT', `/api/users/${healthcareStaffId}/patient-assignments/`, {
      patient_codes: [healthcareStaffPatientCode],
    });
    assert.equal(reassigned.status, 200);

    const cookieHeader = Array.from(staffClient.cookies.entries())
      .map(([key, value]) => `${key}=${encodeURIComponent(value)}`)
      .join('; ');
    const exportUrl = `${appBaseUrl}/api/reports/export/?report_type=health&patient_code=${healthcareStaffPatientCode}`;
    const csvResponse = await fetch(`${exportUrl}&format=csv`, { headers: { Cookie: cookieHeader } });
    assert.equal(csvResponse.status, 200);
    assert.match(await csvResponse.text(), /Fictional Staff Portal Patient Updated by Doctor/);
    const xlsxResponse = await fetch(`${exportUrl}&format=xlsx`, { headers: { Cookie: cookieHeader } });
    assert.equal(xlsxResponse.status, 200);
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(Buffer.from(await xlsxResponse.arrayBuffer()));
    assert.ok(workbook.getWorksheet('Patients').getColumn(1).values.includes(healthcareStaffPatientCode));
    assert.ok(db.prepare("SELECT COUNT(*) AS count FROM audit_logs WHERE action = 'Report Exported' AND user_id = ?").get(healthcareStaffId).count >= 2);

    const deniedExport = await fetch(`${appBaseUrl}/api/reports/export/?format=csv&report_type=health&patient_code=PAT-1001`, {
      headers: { Cookie: cookieHeader },
    });
    assert.equal(deniedExport.status, 200, 'Staff exports include shared clinical records outside prior assignments');
    assert.match(await deniedExport.text(), /PAT-1001/);
    const uninvitedLogin = await guest.request('POST', '/api/auth/login/', {
      email: 'not-invited.staff@hospital.org',
      password: 'NeverAuthorized#Password2026!',
    });
    assert.equal(uninvitedLogin.status, 401);
  });

  // Test 10: Security Personnel RBAC isolation from Patient Information
  await t.test('10. Security personnel cannot access unauthorized patient information', async () => {
    const { client: secClient, loginData } = await inviteActivateAndLogin({
      full_name: 'Arjun Deshmukh',
      email: 'sec.arjun@hospital.org',
      role: 'Security Personnel',
      password: 'SecurityStrong#Password2026!',
    });
    assert.equal(loginData.role_redirect, 'security-analysis');

    assert.equal((await secClient.request('GET', `/api/medical-reports/${uploadedMedicalReportId}/view/`)).status, 403);
    assert.equal((await secClient.request('GET', '/api/patients/')).status, 403);
    assert.equal((await secClient.request('POST', '/api/patients/', { name: 'P', age: 30 })).status, 403);
    assert.equal((await secClient.request('GET', '/api/health/readings/')).status, 403);
    assert.equal((await secClient.request('POST', '/api/health/readings/', { patient_code: 'PAT-1001' })).status, 403);
    assert.equal((await secClient.request('GET', '/api/users/')).status, 403);

    const dash = await secClient.request('GET', '/api/dashboard/overview/');
    assert.equal(dash.status, 200);
    assert.equal(dash.json.data.total_registered_patients, null, 'Patient counts must be redacted for Security Personnel');

    // Allowed SOC endpoint
    assert.equal((await secClient.request('GET', '/api/security/events/')).status, 200);
    assert.equal((await secClient.request('GET', '/api/reports/export/?format=csv&report_type=health')).status, 403);
    assert.equal((await secClient.request('GET', '/api/reports/export/?format=csv&report_type=security')).status, 200);
  });

  await t.test('Administrator security monitoring aggregates real records and enforces Admin-only access', async () => {
    const today = new Date().toISOString().slice(0, 10);
    const dateQuery = `from=${today}&to=${today}`;
    const before = await primaryAdminClient.request('GET', `/api/admin/security-monitoring/?${dateQuery}`);
    assert.equal(before.status, 200);
    assert.equal(typeof before.json.data.summary.total_login_attempts, 'number');

    const patientCountBefore = db.prepare('SELECT COUNT(*) AS count FROM patients').get().count;
    const reportCountBefore = db.prepare('SELECT COUNT(*) AS count FROM patient_medical_reports').get().count;
    const now = new Date().toISOString();
    const eventCodeSuccess = `SEC-MON-SUCCESS-${Date.now()}`;
    const eventCodeFailure = `SEC-MON-FAILURE-${Date.now()}`;
    const adminId = db.prepare('SELECT id FROM users WHERE email = ?').get(adminConfigs[0].email).id;
    const insertEvent = db.prepare(`
      INSERT INTO security_events (
        event_code, user_id, actor_identifier, ip_address, event_type, login_timestamp,
        failed_attempts, access_type, request_frequency, activity_status, risk_level,
        activity_description, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    insertEvent.run(eventCodeSuccess, adminId, 'MONITOR-TEST', '127.0.0.1', 'Successful Login', now, 0,
      'Web Portal', 1, 'Normal', 'Low Risk', 'Integration test successful login.', now);
    insertEvent.run(eventCodeFailure, adminId, 'MONITOR-TEST', '127.0.0.1', 'Failed Login', now, 1,
      'Web Portal', 1, 'Suspicious', 'Medium Risk', 'Integration test failed login.', now);
    const failureEventId = db.prepare('SELECT id FROM security_events WHERE event_code = ?').get(eventCodeFailure).id;

    const insertAudit = db.prepare(`
      INSERT INTO audit_logs (
        log_id, user_id, actor_identifier, action, module_name, record_id, ip_address,
        description, status, details_json, timestamp
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    insertAudit.run(`AUD-MON-PAT-${Date.now()}`, adminId, 'Monitoring Test Admin', 'Patient Record Accessed',
      'Patient Management', 'PAT-MONITOR-TEST', '127.0.0.1', 'Integration test patient access.',
      'Success', '{}', now);
    insertAudit.run(`AUD-MON-REPORT-${Date.now()}`, adminId, 'Monitoring Test Admin', 'Medical Report Downloaded',
      'Patient Medical Reports', 'RPT-MONITOR-TEST', '127.0.0.1', 'Integration test medical report activity.',
      'Success', '{}', now);
    const loginAttemptLogId = `AUD-MON-LOGIN-START-${Date.now()}`;
    const loginFailureLogId = `AUD-MON-LOGIN-FAIL-${Date.now()}`;
    insertAudit.run(loginAttemptLogId, adminId, 'Monitoring Test Admin', 'Login Step 1 Verified (OTP Sent via Email)',
      'Authentication', 'USR-MONITOR-TEST', '127.0.0.1', 'Integration test login challenge.',
      'Success', '{}', now);
    insertAudit.run(loginFailureLogId, adminId, 'Monitoring Test Admin', 'Login Failed',
      'Authentication', 'USR-MONITOR-TEST', '127.0.0.1', 'Integration test failed login.',
      'Failed', '{}', now);
    db.prepare(`
      INSERT INTO alerts (
        alert_code, alert_type, event_id, source_code, source_label, parameter,
        recorded_value, severity, description, recommendation, alert_status, is_read, created_at
      ) VALUES (?, 'Security Alert', ?, ?, ?, ?, ?, ?, ?, ?, 'Open', 0, ?)
    `).run(`ALT-MONITOR-${Date.now()}`, failureEventId, eventCodeFailure, 'Monitoring Test',
      'Failed Login', '1 failed attempt', 'Warning', 'Integration test alert.',
      'Review the test event.', now);

    const response = await primaryAdminClient.request('GET', `/api/admin/security-monitoring/?${dateQuery}`);
    assert.equal(response.status, 200);
    const { summary, activities, suspicious_logins: suspiciousLogins, recent_alerts: alerts } = response.json.data;
    assert.equal(summary.total_login_attempts, before.json.data.summary.total_login_attempts + 2);
    assert.equal(summary.failed_login_attempts, before.json.data.summary.failed_login_attempts + 1);
    assert.equal(summary.suspicious_login_activities, before.json.data.summary.suspicious_login_activities + 1);
    assert.equal(summary.patient_record_accesses, before.json.data.summary.patient_record_accesses + 1);
    assert.equal(summary.medical_report_actions, before.json.data.summary.medical_report_actions + 1);
    assert.equal(summary.security_alerts, before.json.data.summary.security_alerts + 1);
    assert.ok(activities.some((row) => row.id === loginAttemptLogId));
    assert.ok(activities.some((row) => row.id === loginFailureLogId));
    assert.ok(suspiciousLogins.some((row) => row.id === eventCodeFailure));
    assert.ok(response.json.data.patient_access.some((row) => row.record_id === 'PAT-MONITOR-TEST'));
    assert.ok(response.json.data.medical_report_activity.some((row) => row.record_id === 'RPT-MONITOR-TEST'));
    assert.ok(alerts.some((row) => row.record_id === eventCodeFailure));
    assert.equal(alerts.some((row) => row.id === 'ALT-S201'), false, 'Known seeded sample alerts are excluded');
    assert.equal(activities.some((row) => ['SEC-3001', 'SEC-3002'].includes(row.id)), false,
      'Known seeded sample events are excluded');

    const filtered = await primaryAdminClient.request(
      'GET',
      `/api/admin/security-monitoring/?${dateQuery}&activity=patient`
    );
    assert.equal(filtered.status, 200);
    assert.ok(filtered.json.data.activities.length > 0);
    assert.ok(filtered.json.data.activities.every((row) => row.category === 'patient'));
    assert.equal((await primaryAdminClient.request('GET', '/api/admin/security-monitoring/?from=2025-02-31')).status, 400);
    assert.equal((await new HttpTestClient(appBaseUrl).request('GET', '/api/admin/security-monitoring/')).status, 401);
    assert.equal((await healthcareStaffClient.request('GET', '/api/admin/security-monitoring/')).status, 403);
    assert.equal(db.prepare('SELECT COUNT(*) AS count FROM patients').get().count, patientCountBefore);
    assert.equal(db.prepare('SELECT COUNT(*) AS count FROM patient_medical_reports').get().count, reportCountBefore);
  });

  await t.test('Auditors can read security metadata but cannot access PHI or change records', async () => {
    const { client: auditor, loginData } = await inviteActivateAndLogin({
      full_name: 'Tara Auditor',
      email: 'auditor.tara@hospital.org',
      role: 'Auditor',
      password: 'AuditorStrong#Password2026!',
    });
    assert.equal(loginData.user.role, 'Auditor');
    assert.equal(loginData.role_redirect, 'security-logs');
    assert.equal((await auditor.request('GET', '/api/audit-logs/')).status, 200);
    assert.equal((await auditor.request('GET', '/api/admin/security-monitoring/')).status, 403);
    assert.equal((await auditor.request('GET', '/api/security/events/')).status, 200);
    assert.equal((await auditor.request('GET', '/api/patients/')).status, 403);
    assert.equal((await auditor.request('GET', '/api/health/readings/')).status, 403);
    assert.equal((await auditor.request('GET', '/api/alerts/')).status, 403);
    assert.equal((await auditor.request('GET', '/api/reports/export/?format=csv&report_type=health')).status, 403);
    assert.equal((await auditor.request('PATCH', '/api/security/events/SEC-3001/review/', { status: 'Verified' })).status, 403);
    const dashboard = await auditor.request('GET', '/api/dashboard/overview/');
    assert.equal(dashboard.status, 200);
    assert.equal(dashboard.json.data.total_registered_patients, null);
  });

  // Test 11: Audit history preserved after deactivation
  await t.test('11. Previous audit history remains available after deactivation', async () => {
    const actRes = await primaryAdminClient.request('GET', `/api/users/${doctorUserId}/activity/`);
    assert.equal(actRes.status, 200);
    const actions = actRes.json.data.audit_logs.map((l) => l.action);
    assert.ok(actions.includes('User Invited'));
    assert.ok(actions.includes('Invitation Accepted & Account Activated'));
    assert.ok(actions.includes('User Logged In (MFA Verified)'));
    assert.ok(actions.includes('User Account Deactivated'));

    const allAudits = await primaryAdminClient.request('GET', '/api/audit-logs/');
    assert.equal(allAudits.status, 200);
    assert.ok(allAudits.json.data.results.length >= 10);
  });

  await t.test('12. Patient, analysis, dashboard, exports, and database restart use persistent records', async () => {
    const patientCode = 'PAT-INT-001';
    const today = new Date().toISOString().slice(0, 10);
    const baselinePatients = db.prepare('SELECT COUNT(*) AS count FROM patients WHERE is_archived = 0').get().count;
    const baselineReadings = db.prepare('SELECT COUNT(*) AS count FROM health_readings').get().count;
    const baselineHealthAlerts = db.prepare("SELECT COUNT(*) AS count FROM alerts WHERE alert_type = 'Health Alert' AND alert_status != 'Resolved'").get().count;
    const patientResponse = await primaryAdminClient.request('POST', '/api/patients/', {
      patient_code: patientCode,
      patient_name: 'Fictional Integration Patient',
      age: 42,
      gender: 'Other',
      ward: 'Integration Test Ward',
      attending_physician: 'Test Clinician',
      contact_number: '000-TEST',
    });
    assert.equal(patientResponse.status, 201);
    const storedPatientName = db.prepare('SELECT patient_name FROM patients WHERE patient_code = ?').get(patientCode).patient_name;
    assert.ok(storedPatientName.startsWith(ENCRYPTED_PREFIX));
    assert.equal(decryptValue(storedPatientName), 'Fictional Integration Patient');

    const readingResponse = await primaryAdminClient.request('POST', '/api/health/readings/', {
      patient_code: patientCode,
      heart_rate: 132,
      body_temperature: 38.6,
      spo2_level: 86,
      systolic_bp: 138,
      diastolic_bp: 88,
      respiratory_rate: 24,
    });
    assert.equal(readingResponse.status, 201);
    assert.ok(readingResponse.json.data.analysis.findings.some((finding) =>
      finding.key === 'spo2' && finding.value === 86 && finding.level === 'Critical'
    ));
    assert.match(readingResponse.json.data.analysis.recommended_action, /SpO2|Blood Oxygen/);
    assert.match(readingResponse.json.data.analysis.recommended_action, /sensor placement/);
    assert.equal(readingResponse.json.data.analysis.timestamp, readingResponse.json.data.reading.recorded_at);
    const readingCode = readingResponse.json.data.reading.reading_code;
    const savedReading = db.prepare('SELECT overall_risk_level, anomalies_json FROM health_readings WHERE reading_code = ?').get(readingCode);
    assert.ok(savedReading.overall_risk_level.startsWith(ENCRYPTED_PREFIX));
    assert.equal(decryptValue(savedReading.overall_risk_level), readingResponse.json.data.analysis.overall_risk_level);
    assert.notEqual(decryptValue(savedReading.overall_risk_level), 'Normal');
    assert.ok(JSON.parse(decryptValue(savedReading.anomalies_json)).length > 0);
    assert.equal(db.prepare("SELECT COUNT(*) AS count FROM alerts WHERE source_code = ? AND alert_type = 'Health Alert'").get(readingCode).count, 1);

    const patientList = await primaryAdminClient.request('GET', '/api/patients/');
    assert.ok(patientList.json.data.results.some((patient) => patient.patient_code === patientCode));
    const history = await primaryAdminClient.request('GET', `/api/health/readings/?patient_code=${patientCode}`);
    assert.equal(history.json.data.results[0].reading_code, readingCode);
    const dashboard = await primaryAdminClient.request('GET', '/api/dashboard/overview/');
    assert.equal(dashboard.json.data.total_registered_patients, baselinePatients + 1);
    assert.equal(dashboard.json.data.total_health_readings, baselineReadings + 1);
    assert.equal(dashboard.json.data.health_alerts, baselineHealthAlerts + 1);

    const cookieHeader = Array.from(primaryAdminClient.cookies.entries())
      .map(([key, value]) => `${key}=${encodeURIComponent(value)}`)
      .join('; ');
    const exportUrl = `${appBaseUrl}/api/reports/export/?format=csv&report_type=health&start_date=${today}&end_date=${today}&patient_code=${patientCode}`;
    const csvResponse = await fetch(exportUrl, { headers: { Cookie: cookieHeader } });
    assert.equal(csvResponse.status, 200);
    const csv = await csvResponse.text();
    assert.match(csv, /Fictional Integration Patient/);
    assert.match(csv, new RegExp(readingCode));
    assert.match(csv, new RegExp(patientCode));

    const xlsxResponse = await fetch(exportUrl.replace('format=csv', 'format=xlsx'), { headers: { Cookie: cookieHeader } });
    assert.equal(xlsxResponse.status, 200);
    assert.match(xlsxResponse.headers.get('content-type'), /spreadsheetml\.sheet/);
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(Buffer.from(await xlsxResponse.arrayBuffer()));
    assert.ok(workbook.getWorksheet('Patients').getColumn(1).values.includes(patientCode));
    assert.ok(workbook.getWorksheet('Health Readings').getColumn(1).values.includes(readingCode));

    await new Promise((resolve) => server.close(resolve));
    db.close();
    const restarted = createAppServer({
      dbPath,
      emailSender: (msg) => sendSmtpEmail(msg, smtpCfg),
      getFrontendUrl: () => appBaseUrl,
      medicalReportsDir: path.join(tmpDir, 'private-medical-reports'),
    });
    server = restarted.server;
    db = restarted.db;
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    appBaseUrl = `http://127.0.0.1:${server.address().port}`;
    const restartedClient = new HttpTestClient(appBaseUrl);
    restartedClient.cookies = new Map(primaryAdminClient.cookies);
    const persisted = await restartedClient.request('GET', `/api/health/readings/?patient_code=${patientCode}`);
    assert.equal(persisted.status, 200);
    assert.equal(persisted.json.data.results[0].reading_code, readingCode);
    const persistedReports = await restartedClient.request('GET', `/api/patients/${healthcareStaffPatientCode}/reports/`);
    assert.equal(persistedReports.status, 200);
    assert.ok(persistedReports.json.data.results.some((report) => report.id === uploadedMedicalReportId));
    const persistedPdf = await restartedClient.request('GET', `/api/medical-reports/${uploadedMedicalReportId}/view/`);
    assert.equal(persistedPdf.status, 200);
    assert.deepEqual(persistedPdf.body, makeValidPdfFixture());

    const restartedStaffClient = new HttpTestClient(appBaseUrl);
    restartedStaffClient.cookies = new Map(healthcareStaffClient.cookies);
    const persistedAssignment = db.prepare(`
      SELECT u.account_status, r.role_name, p.is_archived,
        EXISTS(SELECT 1 FROM patient_assignments pa WHERE pa.user_id = u.id AND pa.patient_id = p.id) AS is_assigned
      FROM users u JOIN roles r ON r.id = u.role_id
      JOIN patients p ON p.patient_code = ?
      WHERE u.id = ?
    `).get(healthcareStaffPatientCode, healthcareStaffId);
    assert.ok(persistedAssignment, 'Staff member and patient must exist after application restart');
    assert.equal(persistedAssignment.account_status, 'Active');
    assert.equal(persistedAssignment.role_name, 'Healthcare Staff');
    assert.equal(persistedAssignment.is_archived, 0);
    assert.equal(persistedAssignment.is_assigned, 1);
    const staffPersisted = await restartedStaffClient.request('GET', `/api/patients/${healthcareStaffPatientCode}/`);
    assert.equal(staffPersisted.status, 200, staffPersisted.json.message);
    assert.equal(staffPersisted.json.data.patient_name, 'Fictional Staff Portal Patient Updated by Doctor');
    const staffSessionsRevoked = await restartedClient.request('POST', `/api/users/${healthcareStaffId}/revoke-sessions/`, {});
    assert.equal(staffSessionsRevoked.status, 200);
    assert.ok(staffSessionsRevoked.json.data.revoked_sessions >= 1);
    assert.equal((await restartedStaffClient.request('GET', '/api/patients/')).status, 401);
  });
});
