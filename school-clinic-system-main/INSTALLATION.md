# Local Installation Guide

This guide is for a developer workstation or disposable capstone database only. Do not point these steps at a production school database or use real student information.

## Prerequisites

- Node.js 22.12+ (Vite 8 requirement) and npm.
- MySQL 8.x, running locally.
- Git and a terminal (PowerShell examples below).

## 1. Create a local database

Create a fresh, empty development database using MySQL Workbench or the MySQL CLI. Keep schema/migration privileges separate from the API account where practical.

```sql
CREATE DATABASE schoolclinic_db CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
CREATE USER 'clinic_app'@'localhost' IDENTIFIED BY '<unique-local-password>';
GRANT SELECT, INSERT, UPDATE, DELETE ON schoolclinic_db.* TO 'clinic_app'@'localhost';
CREATE USER 'clinic_migrator'@'localhost' IDENTIFIED BY '<different-local-password>';
GRANT ALL PRIVILEGES ON schoolclinic_db.* TO 'clinic_migrator'@'localhost';
```

Run the initial schema using a local database administrator account, not the app account:

```powershell
mysql -u root -p < backend\schema.sql
```

`schema.sql` creates the tables and preserves existing rows when run on an existing schema. For any database with useful records, take a verified backup and test migrations on a separate copy first.

## 2. Configure the backend

```powershell
Set-Location backend
Copy-Item .env.example .env
```

Edit `backend\.env` with the local app account, a strong unique default-admin password, a valid admin email, and a fresh random JWT secret. Generate a secret with:

```powershell
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

Never commit or share `.env`. See [ENVIRONMENT.md](./ENVIRONMENT.md) for all settings.

Install dependencies, apply local migrations, then start the API:

```powershell
npm install
$env:DB_MIGRATION_USER = 'clinic_migrator'
$env:DB_MIGRATION_PASSWORD = '<local-migration-password>'
npm run migrate
Remove-Item Env:DB_MIGRATION_USER
Remove-Item Env:DB_MIGRATION_PASSWORD
npm start
```

The API health root is `http://localhost:5000/`. On a fresh database the configured default administrator is created at startup; on an existing database, the existing administrator is preserved.

## 3. Start the frontend

Open another terminal:

```powershell
Set-Location frontend
npm install
npm run dev
```

Open the Vite URL (normally `http://localhost:5173`). If using a different host or port, update backend `CORS_ORIGINS` to that exact origin and restart the API. The frontend defaults to `http://localhost:5000/api`; set `VITE_API_URL` before building if the API uses another URL.

## 4. Create test accounts and verify

- Register a synthetic student through the registration page.
- Sign in as the configured administrator and create test clinic staff.
- Use only synthetic names, emails, student numbers, and appointment notes.
- Run backend checks with `npm test`; run frontend checks with `npm run lint` and `npm run build`.
- Run `node test-db.js` only when `backend\.env` is confirmed to point to a local or isolated test database. It reports schema/table metadata; it does not test production readiness.

For detailed user steps, see [USER-MANUAL.md](./USER-MANUAL.md) and [ADMIN-MANUAL.md](./ADMIN-MANUAL.md). For the defense workflow, see [CAPSTONE-DEFENSE-GUIDE.md](./CAPSTONE-DEFENSE-GUIDE.md).
