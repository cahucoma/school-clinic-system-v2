# Security Review — School Clinic Appointment System

## Scope and outcome

This review covers application authentication, authorization, medical-record access, input handling, environment configuration, rate limiting, auditability, database migrations, and deployment/recovery guidance. Changes are additive; no existing medical, appointment, or notification records were intentionally deleted or rewritten. No production database was accessed or used for destructive testing.

The identified application vulnerability below has been fixed. The remaining items are deployment and operational controls that require institution-owned configuration or verification; this report does not claim that production is secure or that backups have been tested.

## Findings

| # | Severity | File | Lines | Vulnerability | Confidence |
|---|----------|------|-------|---------------|------------|
| 1 | 🟡 MEDIUM | backend/controllers/recordController.js | 251-268 | A clinic staff member could update a medical record belonging to another provider by guessing its record ID. The update now verifies the appointment's assigned provider and returns 404 before any update or audit write. | 9/10 |
| 2 | 🟡 MEDIUM | backend/middleware/sessionCookies.js | 16-21 | The bearer token was previously stored in browser `localStorage`, allowing successful same-origin script injection to steal it. It is now issued only as an HttpOnly session cookie; unsafe requests also require a CSRF double-submit token and allowed origin. | 9/10 |

## Changes implemented

- Enforced the assigned-provider check on medical-record updates and added a regression test proving an unauthorized provider cannot update or audit another provider's record.
- Restricted JWT verification to HS256, validate the token's role and claims, and check account status, role, and `auth_version` against the database on every authenticated request. Password changes increment the version, revoke previous tokens, write a security audit event, and issue a replacement HttpOnly cookie without returning the JWT in the API body.
- Moved JWT sessions out of `localStorage` into Secure-in-production, HttpOnly, SameSite cookies. Unsafe API requests require a matching CSRF cookie/header and, when present, an allowed `Origin`; login, registration, password change, and logout use this protection. The API no longer accepts script-supplied bearer tokens.
- Increased new password hashes to bcrypt cost 12 and upgrades lower-cost bcrypt hashes after successful login. Admin seed credentials are explicit environment configuration; demo staff seeding is disabled unless explicitly enabled outside production.
- Removed database credential fallbacks, validated required runtime secrets, require a strong JWT secret and explicit default-admin email, and require verified MySQL TLS plus HTTPS CORS origins when `NODE_ENV=production`.
- Added IP-based login and registration rate limits, with deployment guidance for proxy trust and the in-memory limiter's multi-instance limitation.
- Added transactional, PHI-minimized security audit entries for account, staff/student profile, role/status, password, and clinic-settings changes. Medical-record audit events store changed field names, not clinical values.
- Added additive schema/migration support for security audit entries, medical changed-field metadata, and authentication versions. Existing rows are preserved.
- Updated deployment guidance to require TLS termination, private application ports, separate runtime/migration DB identities, and secret-manager injection.
- Updated vulnerable backend and frontend dependency resolutions; `npm audit --omit=dev` reported zero known vulnerabilities for both packages after remediation.

## Remaining risks and required operational actions

1. **Production deployment is not verified.** Configure an HTTPS load balancer/reverse proxy, ensure HTTP redirects to HTTPS, restrict EC2 and database security groups, set the exact trusted proxy count, and verify all API origins use HTTPS. The application cannot configure the cloud network for you.
2. **Backups and recovery are not configured or tested by this change.** Establish encrypted automated backups, retention, access controls, and a documented recovery objective with the institution's DPO/IT owner. Test restore only in an isolated non-production environment.
3. **Rate limiting uses the package's in-memory store.** It is process-local and resets on restart; use a shared store (such as Redis) for multiple instances and monitor rate-limit events.
4. **XSS prevention still matters.** HttpOnly cookies prevent scripts from reading the session token, but a successful same-origin script injection could still make authenticated requests. Add a restrictive Content Security Policy and continue reviewing HTML/script injection paths.
5. **Application-level audit logs need operational protection.** Restrict read access, monitor changes, define retention and disposal, and alert on suspicious access. Confirm the audit-log retention period with the DPO.
6. **External assurance remains outstanding.** Both backend and frontend production dependency audits currently report zero known advisories; continue monitoring and commission an authorized security assessment before production use. No live or destructive penetration testing was performed.
7. **Privacy governance is institution-specific.** This implementation is not a legal compliance determination. The school/clinic should have its DPO review the lawful basis, privacy notices, data-subject rights process, retention/disposal, access reviews, processor agreements, and breach-response procedures under Republic Act No. 10173 (Data Privacy Act of 2012), its IRR, and applicable NPC issuances.

## Backup and recovery runbook

This is a procedure to configure and test; it is not evidence that backups currently exist.

1. Have the database owner configure automated MySQL/RDS backups with encryption at rest, encrypted transport, restricted backup access, and retention approved by the DPO. Keep backup encryption keys separate from application credentials.
2. For a manual logical backup, use a protected MySQL option file supplied by the secret manager (mode `0600` on Linux); never put a password in a command argument or shell history. Write only to an access-restricted encrypted volume. For example:

   ```sh
   umask 077
   mysqldump --defaults-extra-file="$MYSQL_CNF" --single-transaction --routines --triggers "$DB_NAME" > "$BACKUP_FILE"
   ```

3. Verify the dump completed, record its timestamp and checksum, encrypt it with the organization's approved key, and transfer it to private, access-logged storage. Do not put database dumps in the repository or a public bucket.
4. On a scheduled cadence, restore a copy into an isolated non-production database using a separate restore identity and protected option file. Never run restore tests against production.
5. Verify schema/migration completion, row counts and relationships using non-sensitive aggregate checks, then run application smoke tests using synthetic accounts/data. Record the restore duration and any failures; remediate and repeat until recovery objectives are met.
6. Retain and securely dispose of backup copies according to the approved retention schedule, including any encrypted off-site copies.

## Verification status

Backend tests, frontend lint/build, and production dependency audits were run after the fixes. Schema migrations, backup creation, and restore were not run against production; test migrations only on a disposable local or staging database.
