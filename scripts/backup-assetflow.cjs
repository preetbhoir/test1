
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
require('dotenv').config({ path: path.resolve(__dirname, '..', '.env') });

const project = path.resolve(__dirname, '..');
const backupRoot = 'F:\\AssetFlow-Backups';
const pgBin = 'C:\\Program Files\\PostgreSQL\\19\\bin';
const pgDump = path.join(pgBin, 'pg_dump.exe');
const pgRestore = path.join(pgBin, 'pg_restore.exe');

function run(command, args, options = {}) {
  const result = spawnSync(command, args, {
    stdio: 'inherit',
    windowsHide: true,
    ...options
  });

  if (result.error) throw result.error;
  if (result.status !== 0) {
    throw new Error(`${path.basename(command)} failed with exit code ${result.status}`);
  }
  return result;
}

function main() {
  if (!fs.existsSync(backupRoot)) {
    throw new Error('USB backup folder not found. Check that the HP USB is connected as drive F:.');
  }

  const required = ['SQL_HOST', 'SQL_PORT', 'SQL_DB_NAME', 'SQL_USER', 'SQL_PASSWORD'];
  for (const key of required) {
    if (!process.env[key]) throw new Error(`Missing ${key} in project .env file.`);
  }

  if (!fs.existsSync(pgDump) || !fs.existsSync(pgRestore)) {
    throw new Error('PostgreSQL backup tools were not found in the expected PostgreSQL 19 folder.');
  }

  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const backupFolder = path.join(backupRoot, `AssetFlow-${stamp}`);
  const appBackup = path.join(backupFolder, 'Application', 'assetflow-windows-server-prepared');
  const dumpFile = path.join(backupFolder, 'assetflow-database.dump');

  fs.mkdirSync(appBackup, { recursive: true });

  console.log('\nSTEP 1: Backing up AssetFlow database...');

  const dbEnv = {
    ...process.env,
    PGPASSWORD: process.env.SQL_PASSWORD
  };

  run(pgDump, [
    '--host', process.env.SQL_HOST,
    '--port', String(process.env.SQL_PORT),
    '--username', process.env.SQL_USER,
    '--dbname', process.env.SQL_DB_NAME,
    '--no-password',
    '--format=custom',
    '--file', dumpFile
  ], { env: dbEnv });

  if (!fs.existsSync(dumpFile) || fs.statSync(dumpFile).size === 0) {
    throw new Error('Database backup file is missing or empty.');
  }

  console.log('\nSTEP 2: Verifying database backup...');
  const verify = spawnSync(pgRestore, ['--list', dumpFile], {
    encoding: 'utf8',
    windowsHide: true
  });

  if (verify.error) throw verify.error;
  if (verify.status !== 0 || !verify.stdout || !verify.stdout.includes('TABLE DATA')) {
    throw new Error('Database backup verification failed.');
  }

  console.log('Database backup verified.');

  console.log('\nSTEP 3: Copying AssetFlow application...');
  const copy = spawnSync('C:\\Windows\\System32\\robocopy.exe', [
    project,
    appBackup,
    '/E',
    '/XD', 'node_modules'
  ], {
    stdio: 'inherit',
    windowsHide: true
  });

  if (copy.error) throw copy.error;
  if (copy.status === null || copy.status >= 8) {
    throw new Error(`Application copy failed. Robocopy exit code: ${copy.status}`);
  }

  const info = [
    'ASSETFLOW BACKUP',
    `Backup date: ${new Date().toLocaleString()}`,
    `Database: ${process.env.SQL_DB_NAME}`,
    `Database backup: ${dumpFile}`,
    `Database verification: PASSED`,
    `Application backup: ${appBackup}`,
    'node_modules excluded; reinstall dependencies with npm install when restoring.',
    ''
  ].join('\r\n');

  fs.writeFileSync(path.join(backupFolder, 'BACKUP-INFO.txt'), info, 'utf8');

  console.log('\n====================================');
  console.log('ASSETFLOW BACKUP COMPLETED');
  console.log('Database: VERIFIED');
  console.log('Application: COPIED');
  console.log(`Backup folder: ${backupFolder}`);
  console.log('====================================\n');
}

try {
  main();
} catch (error) {
  console.error('\nBACKUP FAILED:', error.message);
  process.exitCode = 1;
}
