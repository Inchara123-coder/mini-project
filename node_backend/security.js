/**
 * MedShield AI — Cryptographic Password Hashing (scrypt), CSPRNG Tokens/OTPs, Cookies & Sanitization
 */
const crypto = require('crypto');
const argon2 = require('argon2');

const SENSITIVE_KEYS = ['password', 'token', 'otp', 'secret', 'authorization', 'jwt', 'session_identifier', 'cookie'];

function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const N = 16384;
  const r = 8;
  const p = 1;
  const derived = crypto.scryptSync(String(password), salt, 64, { N, r, p });
  return `scrypt$${N}$${r}$${p}$${salt}$${derived.toString('hex')}`;
}

function verifyPassword(password, storedHash) {
  if (!storedHash || typeof storedHash !== 'string') return false;
  const parts = storedHash.split('$');
  if (parts.length !== 6 || parts[0] !== 'scrypt') return false;
  const N = Number(parts[1]);
  const r = Number(parts[2]);
  const p = Number(parts[3]);
  const salt = parts[4];
  const expectedHex = parts[5];
  if (!salt || !expectedHex) return false;
  const expectedBuf = Buffer.from(expectedHex, 'hex');
  const actualBuf = crypto.scryptSync(String(password), salt, expectedBuf.length, { N, r, p });
  if (actualBuf.length !== expectedBuf.length) return false;
  return crypto.timingSafeEqual(actualBuf, expectedBuf);
}

async function hashPasswordArgon2(password) {
  return argon2.hash(String(password), {
    type: argon2.argon2id,
    memoryCost: 19456,
    timeCost: 2,
    parallelism: 1,
    hashLength: 32,
  });
}

async function verifyPasswordAndUpgrade(password, storedHash) {
  if (typeof storedHash !== 'string' || !storedHash) return { valid: false, upgradedHash: null };
  if (storedHash.startsWith('$argon2id$')) {
    const valid = await argon2.verify(storedHash, String(password));
    if (!valid) return { valid: false, upgradedHash: null };
    return {
      valid: true,
      upgradedHash: argon2.needsRehash(storedHash, {
        type: argon2.argon2id,
        memoryCost: 19456,
        timeCost: 2,
        parallelism: 1,
      }) ? await hashPasswordArgon2(password) : null,
    };
  }
  if (!verifyPassword(password, storedHash)) return { valid: false, upgradedHash: null };
  return { valid: true, upgradedHash: await hashPasswordArgon2(password) };
}

function hashSha256(value) {
  return crypto.createHash('sha256').update(String(value)).digest('hex');
}

function isSecureRequest(req) {
  if (req.socket && req.socket.encrypted) return true;
  const trustedProxyIp = String(process.env.TRUSTED_PROXY_IP || '').trim();
  if (!trustedProxyIp || !req.socket || req.socket.remoteAddress !== trustedProxyIp) return false;
  const forwardedProto = String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim().toLowerCase();
  return forwardedProto === 'https';
}

function isLoopbackHost(host) {
  return ['localhost', '127.0.0.1', '::1'].includes(String(host || '').toLowerCase());
}

function hashOtp(salt, otp) {
  return crypto.scryptSync(String(otp), String(salt), 32, { N: 4096, r: 8, p: 1 }).toString('hex');
}

function verifyOtpHash(salt, otp, expectedHex) {
  const actualBuf = crypto.scryptSync(String(otp), String(salt), 32, { N: 4096, r: 8, p: 1 });
  const expectedBuf = Buffer.from(String(expectedHex || ''), 'hex');
  if (actualBuf.length !== expectedBuf.length) return false;
  return crypto.timingSafeEqual(actualBuf, expectedBuf);
}

function generateOtpCode() {
  return String(crypto.randomInt(0, 1000000)).padStart(6, '0');
}

function generateSecureToken(bytes = 32) {
  return crypto.randomBytes(bytes).toString('base64url');
}

function validateStrongPassword(password) {
  const p = String(password || '');
  const errs = [];
  if (p.length < 8) errs.push('at least 8 characters');
  if (!/[A-Z]/.test(p)) errs.push('an uppercase letter');
  if (!/[a-z]/.test(p)) errs.push('a lowercase letter');
  if (!/[0-9]/.test(p)) errs.push('a digit');
  if (!/[^A-Za-z0-9]/.test(p)) errs.push('a special character');
  if (errs.length) {
    return { ok: false, message: 'Password must contain ' + errs.join(', ') + '.' };
  }
  return { ok: true };
}

function parseCookies(cookieHeader) {
  const out = {};
  if (!cookieHeader) return out;
  cookieHeader.split(';').forEach((part) => {
    const idx = part.indexOf('=');
    if (idx === -1) return;
    const key = part.slice(0, idx).trim();
    const val = decodeURIComponent(part.slice(idx + 1).trim());
    if (key) out[key] = val;
  });
  return out;
}

function sanitizeAuditDetails(details) {
  if (!details || typeof details !== 'object') return {};
  const clean = {};
  for (const [k, v] of Object.entries(details)) {
    const lower = String(k).toLowerCase();
    if (SENSITIVE_KEYS.some((s) => lower.includes(s))) {
      clean[k] = '[REDACTED]';
    } else if (v && typeof v === 'object' && !Array.isArray(v)) {
      clean[k] = sanitizeAuditDetails(v);
    } else {
      clean[k] = v;
    }
  }
  return clean;
}

function maskEmail(email) {
  const parts = String(email || '').split('@');
  if (parts.length !== 2) return String(email || '');
  const prefix = parts[0];
  return prefix.slice(0, 2) + '***@' + parts[1];
}

module.exports = {
  hashPassword,
  hashPasswordArgon2,
  verifyPassword,
  verifyPasswordAndUpgrade,
  hashSha256,
  isSecureRequest,
  isLoopbackHost,
  hashOtp,
  verifyOtpHash,
  generateOtpCode,
  generateSecureToken,
  validateStrongPassword,
  parseCookies,
  sanitizeAuditDetails,
  maskEmail,
};
