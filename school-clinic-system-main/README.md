# School Clinic Appointment System

A React/Vite frontend and Express/MySQL API for student appointments, clinic staff consultations, notifications, and administrator reports.

## Quick links

- [Local installation](./INSTALLATION.md)
- [Environment variables](./ENVIRONMENT.md)
- [Database setup and schema](./DATABASE.md)
- [Student, staff, and admin user manual](./USER-MANUAL.md)
- [Administrator manual](./ADMIN-MANUAL.md)
- [Capstone defense workflow and E2E scenarios](./CAPSTONE-DEFENSE-GUIDE.md)
- [QA test report and readiness decision](./QA-TEST-REPORT.md)
- [Backend technical guide](./BACKEND.md)
- [Frontend technical guide](./FRONTEND.md)
- [Deployment guidance](./DEPLOYMENT.md)
- [Security review and recovery runbook](./SECURITY-REVIEW.md)

## Quick local commands

Use only a local or isolated database with synthetic data.

```powershell
Set-Location backend
npm install
npm test
```

In another terminal:

```powershell
Set-Location frontend
npm install
npm run lint
npm run build
npm run dev
```

Follow [INSTALLATION.md](./INSTALLATION.md) before starting the API. Do not copy real secrets into docs or source control. The current QA status is in [QA-TEST-REPORT.md](./QA-TEST-REPORT.md); passing unit/build checks do not certify production readiness.

## Privacy and safety

Demonstrations must use synthetic student and health data. Medical records are staff-only; admin analytics are aggregate. Do not deploy or connect this project to a school's production data until authorized, deployed behind HTTPS, and reviewed by the institution's privacy/security owners.
