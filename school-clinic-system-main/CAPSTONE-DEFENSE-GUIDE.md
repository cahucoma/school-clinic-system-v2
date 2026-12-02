# Capstone Defense Guide

## Safety and preparation

- Demonstrate only on a disposable local/staging database with synthetic student, staff, and appointment data.
- Do not use production accounts, real student details, real clinical notes, or real credentials.
- Create synthetic student, administrator, and clinic staff accounts before the defense.
- Configure at least two synthetic staff providers and a few future time slots.
- For the consultation demo, prepare a synthetic confirmed appointment whose scheduled end time has passed; the API intentionally blocks early completion.
- Check the API, database `SELECT 1`, frontend build, and the smoke tests before the panel arrives.
- Keep secrets out of screenshots, recordings, terminal history, and slide decks.

## Demonstration sequence (about 8–12 minutes)

1. **Purpose and roles:** explain Student, Clinic Staff, and Administrator capabilities and the separation between clinic administration and clinical records.
2. **Student registration/login:** register a synthetic student, log in, point out that the browser receives HttpOnly session cookies rather than a JavaScript-readable JWT.
3. **Appointment request:** book a future synthetic slot with a non-sensitive reason; show the pending state.
4. **Administrator workflow:** log in as admin, approve the request, then demonstrate the appointment history and notification update. If time permits, review a reschedule request and move it to an available slot.
5. **Cancellation:** demonstrate cancellation with a separate synthetic appointment and show that the slot/history/notifications update appropriately.
6. **Clinic staff consultation:** log in as assigned clinic staff and save a consultation for the pre-prepared eligible appointment using fabricated clinical text. Explain that medical access is staff-only and updates are provider-scoped.
7. **Privacy test:** attempt a medical-record route as a student and as an admin; both should be denied. Do not show actual clinical data.
8. **Reports:** set a date range, view aggregate appointment/status trends, export PDF and Excel, and compare totals against the synthetic fixtures.
9. **Quality/security summary:** report automated checks and clearly state what has not been tested or deployed. Never claim production readiness based only on the local demo.

## End-to-end test scenarios

Execute only in an isolated test database. Use unique synthetic identifiers for each run and clean test data using the database's approved test reset process (never reset or delete production data).

| ID | Scenario | Steps | Expected result |
|---|---|---|---|
| E2E-01 | Student registration and login | Register a new synthetic student; log in; reload the page; sign out. | Student is created once; authenticated role is student; session restores from HttpOnly cookie; logout clears session; no JWT appears in local storage or login response. |
| E2E-02 | Appointment booking | Create a future provider slot; book as the student; reload student appointments. | One pending appointment exists for the student and slot; duplicate booking is prevented; appropriate staff/admin notification is persisted. |
| E2E-03 | Admin approval | Sign in as admin and approve E2E-02. | Status becomes confirmed; student notification and appointment history are recorded; no clinical fields are returned. |
| E2E-04 | Appointment rescheduling | Submit a student reschedule request; admin moves it to an available future slot. | New slot and status are correct; previous/new slot history is stored; student gets one reschedule notification; unavailable slots are rejected. |
| E2E-05 | Appointment cancellation | Cancel a separate pending/confirmed appointment as its owner (or authorized staff). | Appointment remains in history as cancelled; slot becomes bookable only when workflow rules permit; recipients get deduplicated notifications. |
| E2E-06 | Staff consultation documentation | Use an appointment assigned to the signed-in staff member and whose end time passed; enter synthetic symptoms/observations/diagnosis/treatment. | Medical record links to student and appointment; creator is recorded; appointment completes; audit stores changed field names, not clinical values. |
| E2E-07 | Medical-history authorization | Request patient history as the student, an admin, assigned staff, and a different staff provider. | Student/admin are denied. Assigned clinic staff can read. A different provider cannot update the record; denial does not reveal record existence. |
| E2E-08 | Reports and export | Generate reports for a known fixture date range; export PDF and Excel. | Aggregates match fixture queries; filters work; exports contain aggregate figures without unnecessary patient/medical detail. |
| E2E-09 | Notifications | Trigger request, approval, rejection, reschedule, cancellation, reminder, and completion events; read and mark all read. | Per-user history and unread count match; read-all is scoped to the current user; retries do not duplicate events. |
| E2E-10 | Validation and errors | Submit malformed dates, IDs, overlong clinical text, invalid passwords, unauthorized roles, and invalid CSRF/origin. | API rejects invalid requests with safe 4xx responses; no SQL/stack trace, credential, token, or clinical values are returned. |

## Defense questions to be ready for

- Why are medical records not exposed to student or administrator roles?
- How are appointment reschedules and notifications made consistent?
- How does a password change revoke existing sessions?
- What audit fields are retained, and how is clinical text kept out of security metadata?
- Which checks are automated, which were tested manually, and what remains unverified?
- What additional institutional safeguards are required under the Philippine Data Privacy Act?

The prepared test status is in [QA-TEST-REPORT.md](./QA-TEST-REPORT.md).
