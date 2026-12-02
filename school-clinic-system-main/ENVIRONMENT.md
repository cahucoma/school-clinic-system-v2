# Environment Variables

Copy [backend/.env.example](./backend/.env.example) to `backend/.env` for local work. `.env` is private configuration: do not commit it, paste it into chat, or include it in screenshots. Production secrets must be injected from a secret manager.

| Variable | Required | Purpose |
|---|---|---|
| `NODE_ENV` | Recommended | `development` locally; set to `production` only behind the documented HTTPS proxy/load balancer. |
| `PORT` | No | API listen port; defaults to `5000`. |
| `DB_HOST` | Yes | MySQL hostname. |
| `DB_USER` | Yes | Runtime application DB identity. Use a least-privilege account, not the RDS master account. |
| `DB_PASSWORD` | Yes | Runtime application DB password. Never put it in command arguments or source control. |
| `DB_NAME` | Yes | Database name, normally `schoolclinic_db`. |
| `DB_SSL_CA` | Production | Filesystem path to the trusted MySQL/RDS CA bundle. Production startup requires verified TLS; the certificate is validated. |
| `DB_MIGRATION_USER` | Production migration only | Separate identity with DDL privileges. Inject only for the one-off schema/migration job; omit it from the long-running API environment. |
| `DB_MIGRATION_PASSWORD` | Production migration only | Password for the migration identity; inject from a secret manager. Set together with `DB_MIGRATION_USER`. |
| `JWT_SECRET` | Yes | At least 32 bytes of cryptographically random data. Generate with Node `crypto.randomBytes(32)`. Do not reuse the example or expose it. |
| `DEFAULT_ADMIN_EMAIL` | Yes | Email for the default admin check. Existing admin records are preserved. |
| `DEFAULT_ADMIN_PASSWORD` | When bootstrapping first admin | Unique strong password (at least 12 characters). It is used only if no default administrator exists. |
| `CORS_ORIGINS` | Production | Comma-separated exact browser origins. Production validation permits HTTPS origins only. Development usually uses `http://localhost:5173`. |
| `TRUST_PROXY_HOPS` | Only behind proxy | Exact trusted proxy hop count, integer 1–5. Do not set unless the deployment topology is known. |
| `AWS_REGION` | Only for S3 upload | AWS region; the code defaults to `us-east-1`. Prefer an instance role over static keys. |
| `AWS_S3_BUCKET_NAME` | Only for S3 upload | Bucket used for profile-image uploads. See the deployment warning: private/signed image delivery is not implemented. |
| `ENABLE_DEMO_SEED` | Local demos only | Must explicitly equal `true` to run `backend/seed-db.js`; demo seeding is forbidden when `NODE_ENV=production`. |
| `DEMO_STAFF_EMAIL` | Demo seed only | Synthetic demo account email. |
| `DEMO_STAFF_PASSWORD` | Demo seed only | Unique synthetic demo password; never use real clinic credentials. |
| `VITE_API_URL` | No | Frontend build-time API base URL; defaults to `http://localhost:5000/api`. Use the HTTPS URL in production builds. |

### Production configuration notes

- Set `NODE_ENV=production`, `DB_SSL_CA`, exact HTTPS `CORS_ORIGINS`, `JWT_SECRET`, and `DEFAULT_ADMIN_EMAIL`. The app fails closed for missing core settings.
- Session cookies are Secure in production, HttpOnly, SameSite Strict; all unsafe API requests also require a CSRF header matching the CSRF cookie.
- Do not share production secrets with the frontend; Vite variables are compiled into public client assets.
- Profile-picture upload writes S3 objects and stores a URL. Public/private signed delivery is not complete; do not enable this feature for confidential content.
