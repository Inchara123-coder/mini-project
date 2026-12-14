const crypto = require('crypto');

const ENCRYPTED_PREFIX = 'enc:v1:';

function getDataEncryptionKey() {
  const encoded = String(process.env.PHI_ENCRYPTION_KEY || '').trim();
  if (!encoded) {
    throw new Error('PHI_ENCRYPTION_KEY is required for encrypted data and backup operations.');
  }
  const key = Buffer.from(encoded, 'base64');
  if (key.length !== 32 || key.toString('base64') !== encoded) {
    throw new Error('PHI_ENCRYPTION_KEY must be a base64-encoded 32-byte key.');
  }
  return key;
}

function encryptValue(value) {
  if (value === null || value === undefined) return value;
  const text = String(value);
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', getDataEncryptionKey(), iv);
  const ciphertext = Buffer.concat([cipher.update(text, 'utf8'), cipher.final()]);
  return ENCRYPTED_PREFIX + [iv, cipher.getAuthTag(), ciphertext].map((part) => part.toString('base64url')).join(':');
}

function decryptValue(value) {
  if (value === null || value === undefined) return value;
  const text = String(value);
  if (!text.startsWith(ENCRYPTED_PREFIX)) return value;
  const [ivText, tagText, ciphertextText, extra] = text.slice(ENCRYPTED_PREFIX.length).split(':');
  if (!ivText || !tagText || ciphertextText === undefined || extra !== undefined) {
    return value;
  }
  const iv = Buffer.from(ivText, 'base64url');
  const tag = Buffer.from(tagText, 'base64url');
  const ciphertext = Buffer.from(ciphertextText, 'base64url');
  if (iv.length !== 12 || tag.length !== 16) return value;
  const decipher = crypto.createDecipheriv('aes-256-gcm', getDataEncryptionKey(), iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8');
}

function isEncryptedValue(value) {
  if (typeof value !== 'string' || !value.startsWith(ENCRYPTED_PREFIX)) return false;
  const [ivText, tagText, ciphertextText, extra] = value.slice(ENCRYPTED_PREFIX.length).split(':');
  if (!ivText || !tagText || ciphertextText === undefined || extra !== undefined) return false;
  if (Buffer.from(ivText, 'base64url').length !== 12 || Buffer.from(tagText, 'base64url').length !== 16) return false;
  decryptValue(value);
  return true;
}

function encryptFields(row, fields) {
  if (!row) return row;
  const result = { ...row };
  for (const field of fields) {
    if (result[field] !== null && result[field] !== undefined) result[field] = encryptValue(result[field]);
  }
  return result;
}

function decryptFields(row, fields) {
  if (!row) return row;
  const result = { ...row };
  for (const field of fields) {
    if (result[field] !== null && result[field] !== undefined) result[field] = decryptValue(result[field]);
  }
  return result;
}

module.exports = {
  ENCRYPTED_PREFIX,
  isEncryptedValue,
  getDataEncryptionKey,
  encryptValue,
  decryptValue,
  encryptFields,
  decryptFields,
};
