const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { pipeline } = require('stream/promises');
const { createReadStream, createWriteStream } = require('fs');
const { DatabaseSync } = require('node:sqlite');
const { getDataEncryptionKey } = require('./cryptoData');

const MAGIC = Buffer.from('MSH1');
const HEADER_LENGTH = MAGIC.length + 12;
const TAG_LENGTH = 16;
const DEFAULT_RETENTION_DAYS = 30;

function makeTempName(prefix, directory) {
  return path.join(directory, `${prefix}-${crypto.randomBytes(12).toString('hex')}.tmp`);
}

function encryptBackupFile(sourcePath, targetPath) {
  const iv = crypto.randomBytes(12);
  const output = createWriteStream(targetPath, { flags: 'wx', mode: 0o600 });
  const cipher = crypto.createCipheriv('aes-256-gcm', getDataEncryptionKey(), iv);
  output.write(Buffer.concat([MAGIC, iv]));
  return pipeline(createReadStream(sourcePath), cipher, output).then(() => {
    fs.appendFileSync(targetPath, cipher.getAuthTag(), { mode: 0o600 });
  });
}

function decryptBackupFile(sourcePath, targetPath) {
  const stat = fs.statSync(sourcePath);
  if (stat.size <= HEADER_LENGTH + TAG_LENGTH) throw new Error('Encrypted backup is incomplete.');
  const fd = fs.openSync(sourcePath, 'r');
  let header;
  let tag;
  try {
    header = Buffer.alloc(HEADER_LENGTH);
    tag = Buffer.alloc(TAG_LENGTH);
    if (fs.readSync(fd, header, 0, HEADER_LENGTH, 0) !== HEADER_LENGTH ||
        fs.readSync(fd, tag, 0, TAG_LENGTH, stat.size - TAG_LENGTH) !== TAG_LENGTH) {
      throw new Error('Encrypted backup is incomplete.');
    }
  } finally {
    fs.closeSync(fd);
  }
  if (!header.subarray(0, MAGIC.length).equals(MAGIC)) throw new Error('Encrypted backup format is not supported.');

  const iv = header.subarray(MAGIC.length);
  const decipher = crypto.createDecipheriv('aes-256-gcm', getDataEncryptionKey(), iv);
  decipher.setAuthTag(tag);
  return pipeline(
    createReadStream(sourcePath, { start: HEADER_LENGTH, end: stat.size - TAG_LENGTH - 1 }),
    decipher,
    createWriteStream(targetPath, { flags: 'wx', mode: 0o600 })
  );
}

function validateRestoredDatabase(databasePath) {
  const db = new DatabaseSync(databasePath, { readOnly: true });
  try {
    const result = db.prepare('PRAGMA integrity_check').get();
    if (!result || result.integrity_check !== 'ok') throw new Error('Restored database failed integrity validation.');
    db.prepare('SELECT COUNT(*) AS count FROM users').get();
    db.prepare('SELECT COUNT(*) AS count FROM patients').get();
  } finally {
    db.close();
  }
}

function pruneBackups(directory, retentionDays = DEFAULT_RETENTION_DAYS, now = Date.now()) {
  const cutoff = now - retentionDays * 24 * 60 * 60 * 1000;
  for (const name of fs.readdirSync(directory)) {
    if (!/^medshield-\d{8}-\d{6}-[a-f0-9]{12}\.db\.enc$/.test(name)) continue;
    const fullPath = path.join(directory, name);
    if (fs.statSync(fullPath).mtimeMs < cutoff) fs.unlinkSync(fullPath);
  }
}

async function createEncryptedBackup(db, options = {}) {
  const directory = path.resolve(options.directory || path.join(__dirname, '..', 'data', 'backups'));
  fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
  const rawPath = makeTempName('.medshield-raw', directory);
  const encryptedTempPath = makeTempName('.medshield-encrypted', directory);
  const now = new Date();
  const compact = now.toISOString().slice(0, 19).replace(/[-:T]/g, '');
  const timestamp = `${compact.slice(0, 8)}-${compact.slice(8)}`;
  const finalName = `medshield-${timestamp}-${crypto.randomBytes(6).toString('hex')}.db.enc`;
  const finalPath = path.join(directory, finalName);
  try {
    db.exec(`VACUUM INTO '${rawPath.replace(/'/g, "''")}'`);
    await encryptBackupFile(rawPath, encryptedTempPath);
    fs.renameSync(encryptedTempPath, finalPath);
    pruneBackups(directory, options.retentionDays || DEFAULT_RETENTION_DAYS);
    return finalPath;
  } catch (error) {
    throw new Error(`Encrypted database backup failed: ${error.message}`);
  } finally {
    for (const file of [rawPath, encryptedTempPath]) {
      if (fs.existsSync(file)) fs.unlinkSync(file);
    }
  }
}

async function restoreEncryptedBackup(backupPath, outputPath) {
  const source = path.resolve(backupPath);
  const target = path.resolve(outputPath);
  if (!fs.existsSync(source)) throw new Error('Encrypted backup file does not exist.');
  if (fs.existsSync(target)) throw new Error('Restore destination already exists; refusing to overwrite it.');
  fs.mkdirSync(path.dirname(target), { recursive: true, mode: 0o700 });
  const tempPath = makeTempName(path.basename(target), path.dirname(target));
  try {
    await decryptBackupFile(source, tempPath);
    validateRestoredDatabase(tempPath);
    fs.renameSync(tempPath, target);
    return target;
  } catch (error) {
    throw new Error(`Database restore failed: ${error.message}`);
  } finally {
    if (fs.existsSync(tempPath)) fs.unlinkSync(tempPath);
  }
}

function millisecondsUntilNextBackup(now = new Date()) {
  const next = new Date(now);
  next.setHours(2, 0, 0, 0);
  if (next <= now) next.setDate(next.getDate() + 1);
  return next.getTime() - now.getTime();
}

function startBackupSchedule(db, options = {}) {
  const directory = path.resolve(options.directory || process.env.BACKUP_DIR || path.join(__dirname, '..', 'data', 'backups'));
  let timer;
  let stopped = false;
  const schedule = () => {
    if (stopped) return;
    timer = setTimeout(async () => {
      try {
        await createEncryptedBackup(db, { directory, retentionDays: options.retentionDays });
      } catch (error) {
        console.error(error.message);
      }
      schedule();
    }, millisecondsUntilNextBackup());
    timer.unref();
  };
  schedule();
  return () => {
    stopped = true;
    if (timer) clearTimeout(timer);
  };
}

module.exports = {
  createEncryptedBackup,
  restoreEncryptedBackup,
  startBackupSchedule,
  millisecondsUntilNextBackup,
};
