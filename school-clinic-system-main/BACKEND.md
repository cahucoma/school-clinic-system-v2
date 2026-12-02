# Backend Architecture & Guide ⚙️

The backend serves as the brain of the School Clinic Application, providing a secure RESTful API for the frontend to consume, and handling all complex database interactions.

## Technology Stack
- **Runtime:** Node.js
- **Framework:** Express.js (for routing and middleware handling)
- **Database Driver:** `mysql2` (specifically using the Promise-wrapper for async/await support)
- **Authentication:** `jsonwebtoken` (JWT for stateless authentication)
- **Security:** `bcryptjs` (for securely hashing user passwords)
- **Environment:** `dotenv` (for managing secret configuration variables)

## Directory Structure
```text
backend/
├── config/
│   └── db.js                 # MySQL database connection pool configuration
├── controllers/              # Core business logic (The "C" in MVC)
│   ├── adminController.js    # Analytics, staff, schedules, and appointment management
│   ├── appointmentController.js # Booking, fetching, and cancelling slots
│   ├── authController.js     # Login and registration
│   ├── notificationController.js # Managing student alerts
│   ├── recordController.js   # Creating medical records
│   └── studentController.js  # Updating student profiles
├── routes/                   # Endpoint definitions mapping to controllers
│   ├── adminRoutes.js
│   ├── appointmentRoutes.js
│   ├── authRoutes.js
│   ├── notificationRoutes.js
│   ├── recordRoutes.js
│   └── studentRoutes.js
├── server.js                 # Main Express server entry point
└── schema.sql                # The raw SQL file defining the database schema
```

## Key Features & Logic

### 1. Connection Pooling (`config/db.js`)
Instead of opening and closing a single database connection for every API request, we use a `Connection Pool`. This maintains a set of open connections to the MySQL database, significantly improving the performance and reliability of the application under heavy load.

### 2. Transaction Management
For operations that require multiple database queries to succeed simultaneously (like booking an appointment and updating a time slot), we use SQL **Transactions** (`await connection.beginTransaction()`). 
If any single query fails, the backend triggers a `rollback()`, ensuring the database is never left in an incomplete or corrupted state.

### 3. Password Hashing
We never store plain-text passwords. When a user registers, `bcryptjs` salts and hashes the password before saving it to MySQL. When they log in, `bcrypt` securely compares the inputted password against the hash.

## How to Run Locally

Follow [INSTALLATION.md](./INSTALLATION.md) for a fresh local database, `.env`, separate migration credentials, and startup steps. Use [ENVIRONMENT.md](./ENVIRONMENT.md) for the variable reference. Use only a local or isolated database populated with synthetic data.

For existing databases, back up and test the additive migrations on an isolated copy before applying them. Production requires a secret manager, separate DDL identity, verified DB TLS, HTTPS CORS origins, and a reviewed deployment topology. Existing account and clinical records are not intentionally replaced.

Run backend tests with `npm test`. The MCP server is a separate stdio process configured through the workspace MCP settings; its query tool is read-only, row-limited, and rejects medical-record/audit tables. Medical records are also excluded from its table preview and description tools.

### Administrator appointment schedule

The admin-only schedule UI uses these protected endpoints:

- `GET /api/admin/appointments` accepts optional `from`, `to`, `status`, and `search` filters.
- `GET /api/admin/schedules?from=YYYY-MM-DD&to=YYYY-MM-DD` lists clinic availability and the latest appointment associated with each slot (maximum range: one year).
- `POST /api/admin/schedules` creates a future staff schedule after checking date/time validity and overlap.
- `GET /api/admin/staff` lists providers for schedule creation.
- `PUT /api/admin/appointments/:id/status` handles valid approval, rejection, cancellation, and completion transitions.
- `PUT /api/admin/appointments/:id/reschedule` moves an active appointment only to an available future slot.
- `GET /api/admin/appointments/:id/history` returns recorded admin status changes and reschedules.

Rescheduling and status changes run transactionally, notify the student, and append an `appointment_history` record.

### Confidential medical records

Medical records remain linked to the appointment and student that already exist in the database. The additive migration adds symptoms, clinical observations, treatment, creator/editor attribution, and a medical-record audit table without replacing legacy records. Consultation creation and edits are transactional and append the acting staff account and timestamp to the audit table.

The medical-record API is protected at the router level by an active JWT account and the `staff` role. It provides staff-only patient search (`GET /api/records/students?search=...`), patient history (`GET /api/records/students/:studentId`, with optional clinical-text `search`), appointment-linked consultation creation (`POST /api/records/add`), and consultation editing (`PUT /api/records/:recordId`). Responses are marked `Cache-Control: no-store`; the student-facing medical-history endpoint has been removed. The student dashboard does not display consultation contents. Administrator accounts do not receive clinical-record access by virtue of their administrator role.

Medical details are validated and length-limited on the server. Patient search and history return only a minimal student profile alongside relevant visit data; they do not return contact details, date of birth, email, or authentication fields. The system does not generate diagnoses or treatment recommendations.

These controls support confidentiality and accountability but do not alone establish compliance with Republic Act No. 10173 (Data Privacy Act of 2012). The school/clinic remains responsible for a lawful basis and transparent notices, appropriate retention and secure disposal, access review, breach procedures, and other organizational safeguards required for its processing of sensitive personal information.

### Security operations

Login and registration attempts are rate-limited per client IP. The default limiter store is in-memory; multi-instance production deployments should configure a shared store and set `TRUST_PROXY_HOPS` to the exact trusted proxy count. JWTs use HS256, expire after one hour, and are checked against the current account role, status, and authentication version on each request. They are held in HttpOnly, SameSite cookies (Secure in production), not returned to browser JavaScript or stored in `localStorage`. Unsafe API requests also require a CSRF double-submit token and allowed origin. Password changes increment the version to revoke prior tokens. Production database connections require a trusted RDS CA bundle and verify the TLS certificate.

Security-sensitive account and clinic-setting changes are recorded in `security_audit_log`; medical-record audit metadata stores changed field names only, never clinical text. Keep database and application logs access-controlled, encrypted, and under an approved retention schedule. Email delivery is not configured, so no email credentials are used.

### In-app notifications

Notification writes use the same transaction as the appointment change that caused them. Each event is stored per recipient with a stable unique deduplication key; existing notification rows are preserved by the additive migration. New appointment requests and reschedule requests notify active administrators, while students receive appointment approval, rejection, cancellation, rescheduling, completion, and reschedule-decision updates. Staff receive new-request and cancellation notices. Confirmed visits within 24 hours receive a student reminder through a 15-minute server-side scheduler; database uniqueness prevents duplicate reminders across retries or multiple server instances.

The shared in-app notification center is available to student, staff, and administrator accounts. `GET /api/notifications/me` returns the authenticated user's unread count and a paginated history (`limit` up to 100 and optional `beforeId` cursor); `PUT /api/notifications/:id/read` marks one owned item as read; `POST /api/notifications/me/read-all` marks only that account's items as read. Responses are not cacheable, and there is no endpoint for reading another user's notification list. Email delivery is not configured or supported; no email credentials are required.
