const path = require('path');
const { loadEnvFile } = require('../node_backend/env');
loadEnvFile(path.join(__dirname, '..', '.env'));

const { createDatabase } = require('../node_backend/db');
const { createEncryptedBackup } = require('../node_backend/backups');

async function main() {
  const db = createDatabase();
  try {
    const file = await createEncryptedBackup(db);
    process.stdout.write(`Encrypted database backup created: ${file}\n`);
  } finally {
    db.close();
  }
}

main().catch((error) => {
  process.stderr.write(`${error.message}\n`);
  process.exitCode = 1;
});
