# AssetFlow — Windows local server setup

## Important project notes
- This project uses React/Vite for the frontend, Express for the API, PostgreSQL via `pg`/Drizzle, and Firebase Authentication.
- The Express server already listens on `0.0.0.0`, which is required for other computers on the office LAN.
- The production server serves the built `dist` folder. Build before starting in production mode.
- Firebase Google sign-in is used by the frontend. Every hostname used to open the app must be configured in Firebase Authentication's Authorized domains. Test LAN sign-in before inviting users.
- Do not expose PostgreSQL port 5432 to office clients or the internet. Only the AssetFlow web port should be reachable from client computers.

## 1. Prerequisites
Install Node.js 22.12+ (Node 22 LTS recommended) and PostgreSQL 17 on the Windows computer that will act as the server.

Open Command Prompt and verify:
```cmd
node --version
npm --version
psql --version
```

## 2. Install packages
Extract this project to a stable folder, for example `D:\AssetFlow`.
Open Command Prompt in that folder:
```cmd
npm install
```
This creates `package-lock.json`. Keep that file for future repeatable installs.

## 3. Configure the database
Create an empty database named `assetflow` in PostgreSQL. Create a dedicated PostgreSQL login for the application rather than using the `postgres` superuser for routine app access.
Create `.env` in the project root using `.env.example` as a template. Set:
- `PORT=3000`
- `NODE_ENV=production`
- `SQL_HOST=127.0.0.1`
- `SQL_PORT=5432`
- `SQL_DB_NAME=assetflow`
- `SQL_USER` and `SQL_PASSWORD` to the application database login
- `SQL_ADMIN_USER` and `SQL_ADMIN_PASSWORD` to a database role allowed to create/alter the app schema during migration
- `APP_URL` to the URL users will use in the browser

Keep `.env` private. Never send it in chat or commit it to source control.

## 4. Create/update tables
After confirming the database name and credentials:
```cmd
npm run db:push
```
Run this against an empty database for the first setup. For an existing database, take a verified backup before applying schema changes.

## 5. Build and start
```cmd
npm run build
npm start
```
Open `http://localhost:3000` on the server computer.
`npm start` runs the Express server with `tsx`; it serves the compiled frontend from `dist`.

## 6. Office LAN access
1. Reserve a fixed LAN IP for the server in the router (DHCP reservation is preferred).
2. Add a Windows Defender Firewall inbound TCP rule for the AssetFlow web port (default 3000), limited to the Private network profile and trusted office subnet.
3. Do not open PostgreSQL port 5432 to client PCs.
4. From another office computer, browse to `http://SERVER-LAN-IP:3000`.
5. Add the exact hostname/domain used by clients to Firebase Console → Authentication → Settings → Authorized domains. Confirm Google sign-in works from a second PC. If Firebase/Google OAuth does not accept the chosen LAN hostname/IP, use a proper internal DNS name or HTTPS-backed domain supported by the OAuth configuration; do not bypass authentication.

## 7. Backups and recovery
- Use PostgreSQL `pg_dump` for database backups and periodically test restoring to a separate test database.
- Also use AssetFlow's in-app Backup & Recovery export for the application-level backup.
- Store backups on a different disk or protected network location. Do not keep the only backup on the server's system drive.
- Back up before schema changes, bulk imports, and restores.

## 8. Windows service / automatic startup
Do not configure automatic startup until manual production startup and LAN sign-in have both been tested. Then configure a Windows service or a process supervisor with restart-on-failure, running under a dedicated Windows account with access only to the project and backup folders.

## Security checklist before office rollout
- Use a dedicated PostgreSQL application role with least privileges.
- Keep `.env`, service account credentials, and backups restricted to administrators.
- Keep Windows and PostgreSQL patched.
- Restrict firewall access to the office LAN.
- Use HTTPS if users will connect over untrusted networks or beyond the office LAN.
- Test admin/manager/viewer permissions using separate accounts.
- Confirm backups can actually be restored.
