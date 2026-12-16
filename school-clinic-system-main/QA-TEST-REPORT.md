# QA Test Report

**Test date:** 2026-12-02  
**Environment:** Windows developer workstation; Node.js v26.13.1; npm 11.20.0.  
**Data safety:** no production deployment, migration, or restore was performed. The database connectivity check executed only `SELECT 1`; no student or medical rows were selected.

## Results

| Area | Result | Evidence / limits |
|---|---|---|
| Frontend production build | PASS | `npm run build` succeeded. |
| Frontend lint | PASS | `npm run lint` succeeded. |
| Backend automated tests | PASS | `npm test`: 47 tests passed, 0 failed. Includes auth middleware, role guards, record authorization, CSRF, notifications, reports/exports, appointment intake persistence, overlap protection, approval conflict handling, and rejection remarks. |
| Backend dependency audit | PASS | `npm audit --omit=dev`: 0 known vulnerabilities. |
| Frontend dependency audit | PASS | `npm audit --omit=dev`: 0 known vulnerabilities. |
| Database connectivity | PASS (smoke only) | Configured MySQL pool successfully ran `SELECT 1`; TCP port 3306 was reachable. No schema/migration or data-query workflow was exercised. |
| API reachability | PASS (smoke only) | Local API root returned HTTP 200. This does not prove all current-source API routes or database workflows work end-to-end. |
| Authentication | PARTIAL | Unit coverage verifies HS256-only tokens, current auth version, bearer-token rejection, rate-limiter route wiring, and CSRF cookie/header rules. Full registration/login/password-change HTTP flow against an isolated DB was not run. |
| Role permissions | PARTIAL | Automated tests verify staff-only medical record routes, admin-only reporting routes, and denied roles. Full browser role switching with separate accounts was not run. |
| Appointment workflow | PARTIAL | Mocked controller tests cover booking with optional intake details, overlap rejection, approval conflict handling, and persisted rejection remarks. Booking → approval → reschedule → cancellation was not run end-to-end against MySQL because it writes persistent appointment data. |
| Medical-record permissions | PASS (automated, mocked) | Test proves another provider receives 404 and no record update/audit insert occurs; student/admin role guards are tested. No real medical data was used. |
| Notifications | PASS (automated, mocked) | Tests cover owner-scoped history/read operations, deduplication, recipients, and reminders. No live multi-account workflow was run. |
| Reports and exports | PASS (automated fixtures) | Tests verify calculations and PDF/XLSX totals; admin route restrictions and minimized report fields are covered. |
| Responsive UI | PASS (public pages only) | Login and registration were checked at 390, 768, and 1440 px in both themes (12 combinations); no horizontal document overflow, forms and headings present. Authenticated dashboard pages were not verified in the current browser session. |
| Light/dark mode | PASS (public pages only) | Login and registration switched between themes across all three viewport sizes. Cross-session persistence was not separately measured in this run. |
| Error handling | PARTIAL | Automated validation/configuration/CSRF tests pass. API-down states and full user-facing error paths were not exhaustively exercised. |
| Migration/backup recovery | NOT RUN | Requires isolated staging DB and backup/restore owner authorization. Do not test against production. |

## Readiness decision

**Not certified as production-ready.** Build, unit, lint, dependency, DB smoke, and public-page responsive checks pass. Important deployment and end-to-end checks remain outstanding: run migrations on a disposable staging clone, execute the E2E scenarios in [CAPSTONE-DEFENSE-GUIDE.md](./CAPSTONE-DEFENSE-GUIDE.md), verify HTTPS/load-balancer and trusted-proxy settings, complete a documented backup/restore exercise in isolation, and have the institution's DPO/IT owner approve privacy, access, retention, and incident procedures.

Do not use real student or health information during capstone demonstration until the school has authorized the deployment and completed its privacy/security review.
