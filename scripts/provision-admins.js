/**
 * CLI Provisioning Script for the Four Initial Authorized Administrator Accounts
 * Usage: node scripts/provision-admins.js
 */
const fs = require('fs');
const path = require('path');
const { createDatabase } = require('../node_backend/db');
const { ensureProvisioned, getConfiguredInitialAdmins } = require('../node_backend/provision');

const envPath = path.join(__dirname, '..', '.env');
if (fs.existsSync(envPath)) {
  for (const line of fs.readFileSync(envPath, 'utf8').split(/\r?\n/)) {
    const t = line.trim();
    if (!t || t.startsWith('#') || !t.includes('=')) continue;
    const eq = t.indexOf('=');
    const k = t.slice(0, eq).trim();
    const v = t.slice(eq + 1).trim().replace(/^["']|["']$/g, '');
    if (k && !(k in process.env)) process.env[k] = v;
  }
}

const db = createDatabase();
const exclusive = process.argv.includes('--exclusive');
ensureProvisioned(db, { forceProvisionAdmins: true, exclusive });
const admins = getConfiguredInitialAdmins().map((a) => `${a.code} | ${a.email} (${a.fullName})`);
console.log('Provisioned 4 Initial Authorized Administrators:\n  ' + admins.join('\n  '));
db.close();
