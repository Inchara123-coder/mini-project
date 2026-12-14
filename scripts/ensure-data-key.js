const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const envPath = path.join(__dirname, '..', '.env');
const current = fs.existsSync(envPath) ? fs.readFileSync(envPath, 'utf8') : '';
const existing = current.match(/^\s*PHI_ENCRYPTION_KEY\s*=\s*(.*?)\s*$/m);
if (existing && existing[1]) {
  const key = Buffer.from(existing[1], 'base64');
  if (key.length !== 32) throw new Error('Configured PHI_ENCRYPTION_KEY is invalid.');
  process.stdout.write('PHI encryption key is already configured.\n');
  process.exit(0);
}

const key = crypto.randomBytes(32).toString('base64');
const separator = current && !current.endsWith('\n') ? '\n' : '';
fs.writeFileSync(envPath, `${current}${separator}\n# Generated locally; do not share or commit.\nPHI_ENCRYPTION_KEY=${key}\n`, { mode: 0o600 });
process.stdout.write('Generated a local PHI encryption key in the ignored .env file.\n');
