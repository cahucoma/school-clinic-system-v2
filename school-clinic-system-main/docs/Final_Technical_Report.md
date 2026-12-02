# Final Technical Report

## Project

**Title:** School Clinic Appointment System
**Group:** [Insert group name]
**Date:** [Insert submission date]

## 1. Executive summary

The School Clinic Appointment System is a web application for student clinic appointment scheduling, clinic staff consultation documentation, in-app notifications, and role-restricted administrative analytics. It is implemented with a React/Vite frontend, Express/Node.js backend, and MySQL database.

This report describes the implemented code and tests actually run. No cloud environment was provisioned, no production deployment occurred, and production readiness has not been certified.

## 2. Problem and scope

The system provides a digital workflow for appointment requests, clinic scheduling, consultation records, notifications, and aggregate appointment reporting. It is intended to support—not replace—qualified clinic personnel. It does not provide automated diagnoses or treatment recommendations.

The system handles sensitive information. A school must determine its lawful basis, privacy notice, access governance, retention, incident response, and vendor obligations before using real student or health information under the Philippine Data Privacy Act of 2012. This report is not a legal compliance certification.

## 3. Architecture

- **Frontend:** React, Vite, Tailwind CSS, Axios, React Router, and Recharts.
- **Backend:** Node.js and Express REST API, using MySQL2, Zod validation, bcryptjs, signed session tokens in HttpOnly cookies, CSRF/origin protection, and request rate limits.
- **Database:** MySQL relational schema for users, students, clinic staff, time slots, appointments, medical records, audit events, notifications, and clinic settings.
- **Deployment:** Local developer environment only for this QA cycle. The suggested private-network/HTTPS production topology is in [DEPLOYMENT.md](../DEPLOYMENT.md); it is not deployed infrastructure.

## 4. Privacy and security controls

- Role checks and server-side authorization protect clinic-staff medical-record routes and administrator reporting routes.
- Medical records are provider-scoped for updates. Student and administrator roles do not receive clinical-record access.
- Authentication uses HttpOnly, SameSite cookies and CSRF/origin checks; the browser client does not store bearer tokens in local storage.
- Input validation, parameterized MySQL queries, rate limits, and session-version checks are used in relevant routes.
- Sensitive administrative actions and medical-record create/update actions are audited. Clinical values are not copied into medical audit metadata. Medical-record reads are not separately audited in the current implementation.
- Reports and notification routes are role/owner scoped and minimize returned fields.
- Database migration, backup, restore, and cloud deployment were not executed as part of this test cycle.

## 5. Verification results

The recorded results are in [QA-TEST-REPORT.md](../QA-TEST-REPORT.md). At the time of this report:

- Backend automated tests: 38 passed, 0 failed.
- Frontend lint and production build: passed.
- Backend and frontend production dependency audits: 0 known advisories.
- Configured database connectivity smoke test: `SELECT 1` passed; no student or medical rows were selected.
- Local API root smoke test: HTTP 200.
- Responsive visual checks: Login and Register pages passed at 390, 768, and 1440 px in light and dark themes (12 combinations).
- Authorization, notification, report/export, and validation tests primarily use test doubles/fixtures. Full account-based and appointment lifecycle browser E2E workflows remain outstanding.

## 6. Known limitations and remaining work

1. Run the E2E scenarios in [CAPSTONE-DEFENSE-GUIDE.md](../CAPSTONE-DEFENSE-GUIDE.md) on an isolated synthetic-data database.
2. Verify migrations and a backup/restore drill on a disposable staging copy.
3. Test authenticated pages at mobile, tablet, and desktop sizes in both themes.
4. Validate TLS, secure cookies, CORS, trusted proxy configuration, and monitoring in the actual deployment topology.
5. Have the school privacy officer and IT/security owner review access controls, retention, privacy notice, incident response, and operational procedures.

Until these items are completed and accepted, the system is **not certified production-ready**. Do not present unverified cloud resources, full E2E checks, or legal compliance as completed.

## 7. Capstone demonstration

Use synthetic accounts and records only. Follow [CAPSTONE-DEFENSE-GUIDE.md](../CAPSTONE-DEFENSE-GUIDE.md) and report the limitations in this document and the QA report accurately.
