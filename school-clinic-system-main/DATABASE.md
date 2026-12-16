# Database Architecture and Setup

The application uses MySQL. The canonical initial schema is [backend/schema.sql](./backend/schema.sql); [backend/migrate.js](./backend/migrate.js) contains additive upgrades for existing installations.

## Tables

| Table | Purpose |
|---|---|
| `users` | Login identity, role, account status, password hash, and authentication version. |
| `students` | Student profile linked to a user. |
| `staff` | Clinic staff profile linked to a user, including clinic position and contact number. |
| `staff_schedules` | One recurring weekly work schedule per staff member and weekday, with break, effective date, notes, and active state. |
| `time_slots` | Date-specific availability and appointment slot state; generated occurrences optionally reference their recurring staff schedule. |
| `appointments` | Student booking, assigned slot, reason, optional symptoms/additional notes, admin remarks, and current status. |
| `appointment_reminders` | One persistent Asia/Manila-local reminder schedule per appointment, with pending/sent/cancelled state. |
| `appointment_history` | Status and reschedule history with actor and old/new slot references. |
| `reschedule_requests` | Student reschedule request and admin decision. |
| `medical_records` | Appointment-linked consultation and clinical documentation. |
| `medical_record_audit` | Creator/editor actions and changed field names; clinical text is not copied into audit metadata. |
| `security_audit_log` | Sensitive account, profile, role/status, password, and clinic-settings events. |
| `notifications` | Per-user in-app message, read state, type, and deduplication key. |
| `clinic_settings` | Clinic operating hours and appointment configuration. |

Foreign keys and unique/index constraints support integrity and search. Medical records are not exposed through student routes or administrator reports.

## Fresh local database

1. Create a new local database and a dedicated runtime account. Keep DDL privileges in a separate migrator account; see [INSTALLATION.md](./INSTALLATION.md).
2. Execute `backend/schema.sql` against the fresh database using a local schema administrator.
3. Configure `DB_HOST`, `DB_USER`, `DB_PASSWORD`, and `DB_NAME` in a private `backend/.env`.
4. Run `npm run migrate` from `backend` using the migrator account for the one-off operation.
5. Start with `npm start`; never use production data for a capstone demo.

## Existing databases and preservation

The migration checks for schema changes and retains existing appointment, student, medical-record, and notification rows. It creates the additive `appointment_reminders` table without changing existing notification history; confirmed appointments are synchronized by the reminder worker. Staff scheduling adds nullable contact numbers, a defaulted staff position, the `staff_schedules` table, and a nullable `time_slots.schedule_id` reference; existing profiles and slots are retained. The migration also adds appointment intake and remark fields when missing, may add other columns/indexes or update appointment status definitions, and removes the old unique index on `appointments.slot_id` so cancelled slots can be reused while appointment history remains. Take a verified backup and test the migration on an isolated copy before any deployment. Do not run migration or restore commands against production as part of a defense demo.

## Safe connection check

From `backend`, `node test-db.js` checks configured database connectivity and lists schema metadata (not row data). Use it only when the environment is known to target a local/staging database. The automated QA smoke test used only `SELECT 1`; it did not read student or health records.
