# Deployment Evidence Portfolio

## Current status

No AWS/cloud resources or production deployment were provisioned or verified during the QA work. Do not fabricate screenshots, claim deployed infrastructure, or display public application access unless those resources are genuinely created and authorized. Use [QA-TEST-REPORT.md](../QA-TEST-REPORT.md) for verified evidence and [DEPLOYMENT.md](../DEPLOYMENT.md) for prerequisites.

## Evidence checklist for a future authorized deployment

Capture evidence only after the institution approves and deploys an isolated or production environment. Redact account identifiers, public IPs, hostnames where sensitive, student information, medical details, access tokens, and secrets.

- **Repository and release:** commit/tag, dependency versions, and build/test output.
- **Network controls:** security group rules showing only intended HTTPS ingress and private application/database paths.
- **Identity and secrets:** least-privilege application role and secret-manager policy, with secret values hidden.
- **Database:** availability, encryption/TLS, backup policy, and migration outcome without exposing student rows.
- **Application:** HTTPS domain, successful health checks, session/CSRF behavior, and role-based workflows using synthetic test accounts.
- **Monitoring and recovery:** alert configuration and a successful isolated restore drill with timestamp and measured recovery duration.
- **Privacy governance:** school approval, responsible DPO/IT contacts, retention and incident-response procedures; do not include confidential policy or personal data in a public portfolio.

If deployment has not occurred, present the capstone demo and local QA results as such. Follow [CAPSTONE-DEFENSE-GUIDE.md](../CAPSTONE-DEFENSE-GUIDE.md) and do not describe the deployment checklist as completed.
