const path = require('path');
const { loadEnvFile } = require('../node_backend/env');
loadEnvFile(path.join(__dirname, '..', '.env'));

const { restoreEncryptedBackup } = require('../node_backend/backups');

async function main() {
  const [, , backupPath, outputPath] = process.argv;
  if (!backupPath || !outputPath) {
    throw new Error('Usage: node scripts/restore-backup.js <encrypted-backup-file> <new-output-db-path>');
  }
  const restored = await restoreEncryptedBackup(backupPath, outputPath);
  process.stdout.write(`Backup restored and validated at: ${restored}\n`);
}

main().catch((error) => {
  process.stderr.write(`${error.message}\n`);
  process.exitCode = 1;
});
