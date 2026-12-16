# User Manual

Use the system only with accounts authorized by the school clinic. Do not enter real health details in a demo or capstone environment. The system does not provide automated diagnoses or treatment recommendations.

## Student

1. Choose **Register**, enter your student details, email, and a strong password, then submit.
2. Log in using your account. Your session is managed by a protected browser cookie.
3. In **My Clinic**, choose a date, review available and unavailable time slots and the staff member's name and position, then select an available time.
4. Enter the reason for your visit and, if useful, optional symptoms or additional notes. Submit the request; it appears as **pending** until clinic staff/admin acts.
5. Use **Upcoming appointments** and **Appointment history** to review dates, status, and clinic remarks. You can cancel an active appointment or submit a reschedule request when offered; a reschedule request is not final until reviewed.
6. Open **Notifications** to view appointment updates, upcoming reminders, and read/unread history.
7. Update your account password from the dashboard settings. Sign out from the navigation when finished.

Students can see their own appointment information and profile only. The application does not provide students access to consultation notes or another student's medical record.

## Clinic staff

1. Sign in with an account created by clinic administration.
2. Use **Appointments** to see your upcoming and assigned appointments, review appointment details, and view your assigned weekly schedule and available time slots.
3. Open an eligible confirmed appointment to document the consultation. Enter the diagnosis and applicable symptoms, observations, treatment, prescription, and notes based on clinical assessment.
4. Save the consultation after the appointment's scheduled end time. The appointment is marked completed; the student receives an in-app notification.
5. Use **Patient records** to search and review patient history. Edit only records for appointments assigned to you.
6. Do not enter credentials, unrelated personal details, or unnecessary information into clinical notes. Follow the clinic's privacy and retention procedures.

Only authenticated clinic staff have medical-record API access. A record update by a different assigned provider is rejected.

## Administrator

1. Sign in with an administrator account.
2. Use **Dashboard** and **Reports & analytics** for aggregate counts, trends, filters, and PDF/XLSX exports.
3. Use **Appointment schedule** to review, approve, reject with a reason, reschedule, complete, or cancel appointment requests. Reschedule requests are reviewed separately.
4. Use **Staff & schedules** to add and update staff profiles, activate/deactivate staff accounts, and create, edit, or remove recurring weekly schedules. Schedules repeat from their effective date until changed or removed; available slots are generated according to clinic hours, appointment duration, and break times.
5. Use **User management** to manage student accounts and other account roles/statuses.
6. Review the in-app notifications for new requests and workflow changes.
7. Do not open or export clinical details as an administrator; the administrator role does not grant medical-record access.

## Troubleshooting

- **Cannot sign in:** verify the email/password, account status, and that the API is available. Password changes require signing in again elsewhere.
- **Page reports a loading/error state:** check the API and database connection, then refresh; contact the system administrator if it persists.
- **No appointment slots:** ask authorized clinic staff to create future availability.
- **Cannot save a consultation:** confirm the appointment belongs to you, is confirmed, and its scheduled end time has passed.
- **Sign out failed:** stay on the page and retry; the UI reports if the server could not clear the session.

For actual school deployment, contact the designated clinic/privacy officer for access, retention, privacy notices, and incident reporting.
