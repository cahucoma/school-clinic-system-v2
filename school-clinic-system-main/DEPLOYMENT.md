# Deployment Guidance

## Status

No cloud resources have been provisioned and no production deployment has been performed or verified. This document describes a deployment approach, not evidence that the system is production-ready. Obtain written authorization from the school and complete the gates below before using real student or health information.

## Recommended topology

- Serve the compiled frontend and API behind an HTTPS load balancer or reverse proxy with an approved DNS name and managed TLS certificate.
- Keep application instances and MySQL in private network segments. Expose only HTTPS publicly; permit the database port only from the application security group.
- Run a currently supported Node.js release meeting the project requirement (Node.js 22.12+ for Vite 8). Pin and patch runtime and dependencies.
- Provide production secrets through a secret manager. Use a least-privilege runtime database identity for normal API access and a separate, short-lived migration identity for schema changes. Never use a database master account for the app.
- Configure the trusted-proxy hop count to match the actual network topology. Configure exact HTTPS CORS origins, verified database TLS with a current CA bundle, and secure session cookies.
- Store backups encrypted and access-controlled, with retention and recovery ownership defined by the institution. Practice restore only against an isolated database.
- Do not enable profile-image uploads for confidential content: private/signed image delivery is not implemented. Do not grant broad S3 access such as `AmazonS3FullAccess`.

The application depends on same-site secure cookies and CSRF protection. Validate the real frontend/API domain arrangement and proxy behavior in staging before production; do not weaken cookie or origin protections to work around deployment configuration.

## Release procedure

1. Get school authorization and have the DPO/IT owner approve the privacy notice, lawful basis, access roles, retention, incident response, and vendor/cloud agreements applicable under the Philippine Data Privacy Act of 2012.
2. Deploy to an isolated staging environment with synthetic data. Review [QA-TEST-REPORT.md](./QA-TEST-REPORT.md), complete its outstanding end-to-end checks, and resolve failures.
3. Take a verified, encrypted backup of any existing database. Restore it to isolated staging and test migrations against the restored copy. Do not run migration or restore commands on production during a demonstration.
4. Provision private network paths, HTTPS, exact CORS origins, trusted-proxy settings, runtime DB credentials, and secret-manager injection. Verify logs do not include passwords, tokens, or clinical values.
5. Run initial schema setup and migrations using the dedicated migration identity as described in [DATABASE.md](./DATABASE.md). Keep migration credentials out of the long-running API environment.
6. Build and deploy the frontend and backend from reviewed, pinned release artifacts. Bootstrap or rotate the administrator credentials through an approved secure process; do not reuse demo credentials.
7. Verify login/logout, CSRF, role restrictions, appointment workflow, notifications, reports, alarms, backup monitoring, and recovery procedures in staging. Obtain explicit owner sign-off before handling live data.

## Operations and recovery

- Restrict administrative access and periodically review user roles and audit events.
- Monitor application availability, database health, backup completion, and security events without logging credentials or unnecessary medical data.
- Document who can declare an incident, preserve relevant audit logs, notify the school's privacy officer, and follow legally applicable breach-response timelines.
- Perform routine encrypted backups and periodically conduct a restore drill into an isolated environment. A backup that has not been restored successfully is not verified.
- Keep an owner-maintained patch and vulnerability response process for the OS, Node.js, npm dependencies, database, and cloud services.

Deployment must be assessed against the institution's security and privacy requirements; this project documentation is not legal advice or a certification of compliance.
