const path = require('path');
const { loadEnvFile } = require('../node_backend/env');
loadEnvFile(path.join(__dirname, '..', '.env'));
const { createDatabase } = require('../node_backend/db');
const { createEncryptedBackup } = require('../node_backend/backups');
const { isEncryptedValue, encryptValue } = require('../node_backend/cryptoData');

const patientFields = ['patient_name', 'age', 'gender', 'ward', 'attending_physician', 'contact_number', 'health_status'];
const readingFields = [
  'heart_rate', 'body_temperature', 'spo2_level', 'systolic_bp', 'diastolic_bp',
  'respiratory_rate', 'overall_risk_level', 'anomalies_json', 'recommended_action',
];
const healthAlertFields = ['source_label', 'parameter', 'recorded_value', 'severity', 'description', 'recommendation', 'resolution_notes'];

function encryptTableRows(db, table, idField, fields, where = '') {
  const rows = db.prepare(`SELECT ${idField}, ${fields.join(', ')} FROM ${table}${where}`).all();
  const update = db.prepare(`UPDATE ${table} SET ${fields.map((field) => `${field} = ?`).join(', ')} WHERE ${idField} = ?`);
  let changed = 0;
  for (const row of rows) {
    let updated = false;
    const values = fields.map((field) => {
      const current = row[field];
      if (current === null || current === undefined || isEncryptedValue(String(current))) return current;
      updated = true;
      return encryptValue(current);
    });
    if (updated) {
      update.run(...values, row[idField]);
      changed += 1;
    }
  }
  return changed;
}

async function main() {
  const dbPath = path.resolve(process.env.SQLITE_DB_PATH || path.join(__dirname, '..', 'data', 'medshield.db'));
  const db = createDatabase(dbPath);
  try {
    const backupPath = await createEncryptedBackup(db);
    process.stdout.write(`Encrypted pre-migration backup created: ${path.basename(backupPath)}\n`);
    db.exec('BEGIN IMMEDIATE');
    let counts;
    try {
      counts = {
        patients: encryptTableRows(db, 'patients', 'id', patientFields),
        health_readings: encryptTableRows(db, 'health_readings', 'id', readingFields),
        health_alerts: encryptTableRows(db, 'alerts', 'id', healthAlertFields, " WHERE alert_type = 'Health Alert'"),
      };
      db.exec('COMMIT');
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
    db.exec('PRAGMA wal_checkpoint(TRUNCATE)');
    db.exec('VACUUM');
    process.stdout.write(`Encrypted PHI migration completed. Updated rows: ${JSON.stringify(counts)}\n`);
  } finally {
    db.close();
  }
}

main().catch((error) => {
  process.stderr.write(`PHI migration failed: ${error.message}\n`);
  process.exitCode = 1;
});
