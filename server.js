/**
 * MedShield AI — Local Backend API + Static Server + Zero-Dependency SMTP (STARTTLS/Plain) Client
 * Serves the frontend locally over HTTP or over HTTPS with a configured PFX, and provides SQLite auth,
 * Email OTP, HTTP-Only Session Cookies, CSRF Protection, RBAC, and Immutable Audit Logs.
 */
const http = require('http');
const https = require('https');
const fs = require('fs');
const path = require('path');

const { createDatabase } = require('./node_backend/db');
const { ensureProvisioned } = require('./node_backend/provision');
const { getSmtpConfig, sendSmtpEmail } = require('./node_backend/mailer');
const { loadEnvFile } = require('./node_backend/env');
const { getDataEncryptionKey } = require('./node_backend/cryptoData');
const { startBackupSchedule } = require('./node_backend/backups');
const { isLoopbackHost, isSecureRequest } = require('./node_backend/security');
const { createApiHandler } = require('./node_backend/router');
const { scanMedicalReportFile } = require('./node_backend/medicalReportSecurity');

const root = __dirname;

loadEnvFile(path.join(root, '.env'));

const bindHost = process.env.HOST || '127.0.0.1';
const port = Number(process.env.PORT || 4173);
const mime = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
};

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let raw = '';
    req.on('data', (chunk) => {
      raw += chunk;
      if (raw.length > 1024 * 64) {
        reject(new Error('Payload too large'));
        req.destroy();
      }
    });
    req.on('end', () => {
      try {
        resolve(raw ? JSON.parse(raw) : {});
      } catch (e) {
        reject(new Error('Invalid JSON payload'));
      }
    });
    req.on('error', reject);
  });
}

function readPdfBody(req, maxBytes) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let totalBytes = 0;
    let tooLarge = false;
    req.on('data', (chunk) => {
      totalBytes += chunk.length;
      if (totalBytes > maxBytes) {
        tooLarge = true;
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (tooLarge) {
        const error = new Error('Medical report exceeds the upload size limit.');
        error.code = 'UPLOAD_TOO_LARGE';
        reject(error);
        return;
      }
      resolve(Buffer.concat(chunks, totalBytes));
    });
    req.on('error', reject);
  });
}

function sendJson(res, statusCode, obj) {
  res.writeHead(statusCode, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(obj));
}

function createAppServer(options = {}) {
  const applicationBindHost = options.bindHost || '127.0.0.1';
  const db = options.db || createDatabase(options.dbPath);
  const prov = ensureProvisioned(db, {
    forceProvisionAdmins: Boolean(options.forceProvisionAdmins),
    adminPasswords: options.adminPasswords,
    seedSampleData: options.seedSampleData,
  });

  const medicalReportsDir = options.medicalReportsDir || process.env.MEDICAL_REPORTS_DIR ||
    path.join(root, 'data', 'private-medical-reports');
  const resolvedReportsDir = path.resolve(root, medicalReportsDir);
  for (const publicDirectory of ['css', 'js']) {
    const publicPath = path.join(root, publicDirectory) + path.sep;
    if (resolvedReportsDir === path.join(root, publicDirectory) ||
        resolvedReportsDir.startsWith(publicPath)) {
      throw new Error('Medical report storage must not be inside a publicly served directory.');
    }
  }

  const emailSender = options.emailSender || ((msg) => sendSmtpEmail(msg));
  const handleApi = createApiHandler({
    db,
    sendEmail: emailSender,
    getFrontendUrl: options.getFrontendUrl,
    medicalReportsDir: resolvedReportsDir,
    scanMedicalReport: options.scanMedicalReport || scanMedicalReportFile,
  });

  const requestHandler = async (req, res) => {
    if (!isLoopbackHost(applicationBindHost) && !isSecureRequest(req)) {
      res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' });
      return res.end('HTTPS through the configured trusted proxy is required.');
    }

    const urlObj = new URL(req.url || '/', 'http://localhost');
    const urlPath = decodeURIComponent(urlObj.pathname);

    if (req.method === 'GET' && urlPath === '/api/email/status') {
      const cfg = getSmtpConfig();
      const masked = cfg.user ? cfg.user.slice(0, 2) + '***@' + (cfg.user.split('@')[1] || '') : '';
      return sendJson(res, 200, {
        configured: Boolean(cfg.user && cfg.pass),
        host: cfg.host,
        port: cfg.port,
        tls: cfg.useTls,
        sender: masked,
      });
    }

    if (urlPath.startsWith('/api/')) {
      try {
        await handleApi(req, res, urlObj, readJsonBody, readPdfBody);
      } catch (err) {
        console.error('API Error:', err);
        sendJson(res, 500, { success: false, message: 'Internal server error.' });
      }
      return;
    }

    // Strict Static File Allowlist (never expose .env, data/, node_backend/, backend/, scripts/, tests/, or server.js)
    const relPath = urlPath === '/' ? 'index.html' : urlPath.replace(/^\/+/, '');
    const isAllowedStatic =
      relPath === 'index.html' ||
      relPath.startsWith('css/') ||
      relPath.startsWith('js/');
    if (!isAllowedStatic || relPath.includes('..')) {
      res.writeHead(403);
      return res.end('Forbidden');
    }
    const filePath = path.resolve(root, relPath);
    if (!filePath.startsWith(root + path.sep)) {
      res.writeHead(403);
      return res.end('Forbidden');
    }
    fs.readFile(filePath, (err, data) => {
      if (err) {
        res.writeHead(404);
        return res.end('Not found');
      }
      const ext = path.extname(filePath).toLowerCase();
      res.writeHead(200, { 'Content-Type': mime[ext] || 'application/octet-stream' });
      res.end(data);
    });
  };
  const server = options.httpsOptions
    ? https.createServer(options.httpsOptions, requestHandler)
    : http.createServer(requestHandler);

  return { server, db, provisioned: prov };
}

if (require.main === module) {
  const pfxPathSetting = String(process.env.HTTPS_PFX_PATH || '').trim();
  const pfxPassphrase = String(process.env.HTTPS_PFX_PASSPHRASE || '');
  if (Boolean(pfxPathSetting) !== Boolean(pfxPassphrase)) {
    throw new Error('HTTPS_PFX_PATH and HTTPS_PFX_PASSPHRASE must be configured together.');
  }
  let httpsOptions;
  if (pfxPathSetting) {
    const pfxPath = path.resolve(root, pfxPathSetting);
    if (!pfxPath.startsWith(root + path.sep)) {
      throw new Error('HTTPS_PFX_PATH must resolve to a file inside the project directory.');
    }
    httpsOptions = {
      pfx: fs.readFileSync(pfxPath),
      passphrase: pfxPassphrase,
    };
  }
  if (!isLoopbackHost(bindHost) && !httpsOptions && !String(process.env.TRUSTED_PROXY_IP || '').trim()) {
    throw new Error('Non-loopback binding requires TRUSTED_PROXY_IP for HTTPS proxy validation.');
  }
  getDataEncryptionKey();
  const { server, db, provisioned } = createAppServer({ httpsOptions, bindHost });
  const stopBackupSchedule = startBackupSchedule(db);
  server.on('close', stopBackupSchedule);
  server.listen(port, bindHost, () => {
    const cfg = getSmtpConfig();
    console.log('MedShield AI server listening on ' + (httpsOptions ? 'https://' : 'http://') + bindHost + ':' + port);
    console.log('SQLite DB + Restricted Auth + HTTP-Only Cookies + RBAC Active');
    console.log('SMTP Email Relay:', cfg.user && cfg.pass ? 'CONFIGURED (' + cfg.host + ':' + cfg.port + ')' : 'NOT CONFIGURED (set SMTP_USER & SMTP_PASS in .env)');
  });
}

module.exports = { createAppServer, sendSmtpEmail, getSmtpConfig };
