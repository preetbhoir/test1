
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
require('dotenv').config();

const outputDir = 'F:\\AssetFlow-Backups';
const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
const outputFile = path.join(outputDir, `assetflow-db-${timestamp}.dump`);

const required = [
  'SQL_HOST',
  'SQL_PORT',
  'SQL_DB_NAME',
  'SQL_USER',
  'SQL_PASSWORD',
];

for (const key of required) {
  if (!process.env[key]) {
    console.error(`Missing required environment setting: ${key}`);
    process.exit(1);
  }
}

if (!fs.existsSync(outputDir)) {
  console.error('Backup USB folder not found.');
  process.exit(1);
}

const pgDump = 'C:\\Program Files\\PostgreSQL\\19\\bin\\pg_dump.exe';

if (!fs.existsSync(pgDump)) {
  console.error('pg_dump.exe not found.');
  process.exit(1);
}

const result = spawnSync(pgDump, [
  '--host', process.env.SQL_HOST,
  '--port', process.env.SQL_PORT,
  '--username', process.env.SQL_USER,
  '--dbname', process.env.SQL_DB_NAME,
  '--format=custom',
  '--no-password',
  '--file', outputFile,
], {
  env: { ...process.env, PGPASSWORD: process.env.SQL_PASSWORD },
  stdio: 'inherit',
  windowsHide: true,
});

if (result.error || result.status !== 0) {
  if (fs.existsSync(outputFile)) fs.unlinkSync(outputFile);
  console.error('Database backup failed.');
  process.exit(1);
}

const stats = fs.statSync(outputFile);

if (stats.size === 0) {
  fs.unlinkSync(outputFile);
  console.error('Backup file is empty.');
  process.exit(1);
}

console.log('Database backup completed successfully.');
console.log(`Backup file: ${outputFile}`);
console.log(`Size: ${(stats.size / 1024 / 1024).toFixed(2)} MB`);
