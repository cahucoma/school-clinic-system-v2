const pool = require('../config/db');

const REMINDER_INTERVAL_MS = 60 * 1000;

function formatManilaDateTime(date = new Date()) {
    if (!(date instanceof Date) || Number.isNaN(date.getTime())) {
        throw new TypeError('A valid date is required to calculate appointment reminders.');
    }

    const parts = new Intl.DateTimeFormat('en-CA', {
        timeZone: 'Asia/Manila',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
        hourCycle: 'h23',
    }).formatToParts(date);
    const values = Object.fromEntries(
        parts.filter((part) => part.type !== 'literal').map((part) => [part.type, part.value])
    );
    return `${values.year}-${values.month}-${values.day} ${values.hour}:${values.minute}:${values.second}`;
}

async function syncAppointmentReminder(connection, appointmentId, now = new Date()) {
    const manilaNow = formatManilaDateTime(now);
    await connection.query(`
        INSERT INTO appointment_reminders (appointment_id, reminder_at, status)
        SELECT a.appointment_id,
               DATE_SUB(TIMESTAMP(t.slot_date, t.start_time), INTERVAL 1 DAY),
               'pending'
        FROM appointments a
        JOIN time_slots t ON t.slot_id = a.slot_id
        WHERE a.appointment_id = ?
          AND a.status = 'confirmed'
          AND TIMESTAMP(t.slot_date, t.start_time) > ?
        ON DUPLICATE KEY UPDATE
            status = IF(appointment_reminders.reminder_at <> VALUES(reminder_at),
                        'pending', appointment_reminders.status),
            sent_at = IF(appointment_reminders.reminder_at <> VALUES(reminder_at),
                         NULL, appointment_reminders.sent_at),
            reminder_at = VALUES(reminder_at)
    `, [appointmentId, manilaNow]);

    await connection.query(`
        UPDATE appointment_reminders r
        JOIN appointments a ON a.appointment_id = r.appointment_id
        JOIN time_slots t ON t.slot_id = a.slot_id
        SET r.status = 'cancelled'
        WHERE r.appointment_id = ?
          AND r.status = 'pending'
          AND (a.status <> 'confirmed'
               OR TIMESTAMP(t.slot_date, t.start_time) <= ?)
    `, [appointmentId, manilaNow]);
}

async function synchronizeAppointmentReminders(connection, manilaNow) {
    await connection.query(`
        INSERT INTO appointment_reminders (appointment_id, reminder_at, status)
        SELECT a.appointment_id,
               DATE_SUB(TIMESTAMP(t.slot_date, t.start_time), INTERVAL 1 DAY),
               'pending'
        FROM appointments a
        JOIN time_slots t ON t.slot_id = a.slot_id
        WHERE a.status = 'confirmed'
          AND TIMESTAMP(t.slot_date, t.start_time) > ?
        ON DUPLICATE KEY UPDATE
            status = IF(appointment_reminders.reminder_at <> VALUES(reminder_at),
                        'pending', appointment_reminders.status),
            sent_at = IF(appointment_reminders.reminder_at <> VALUES(reminder_at),
                         NULL, appointment_reminders.sent_at),
            reminder_at = VALUES(reminder_at)
    `, [manilaNow]);

    await connection.query(`
        UPDATE appointment_reminders r
        JOIN appointments a ON a.appointment_id = r.appointment_id
        JOIN time_slots t ON t.slot_id = a.slot_id
        SET r.status = 'cancelled'
        WHERE r.status = 'pending'
          AND (a.status <> 'confirmed'
               OR TIMESTAMP(t.slot_date, t.start_time) <= ?)
    `, [manilaNow]);
}

async function sendUpcomingAppointmentReminders(connection = pool, now = new Date()) {
    const manilaNow = formatManilaDateTime(now);
    await synchronizeAppointmentReminders(connection, manilaNow);

    const [result] = await connection.query(`
        INSERT INTO notifications (user_id, appointment_id, type, message, dedupe_key)
        SELECT st.user_id,
               a.appointment_id,
               'appointment_reminder',
               CONCAT('Appointment reminder: Your approved appointment is scheduled for ',
                      DATE_FORMAT(t.slot_date, '%b %e, %Y'), ' at ',
                      TIME_FORMAT(t.start_time, '%h:%i %p'), ' Asia/Manila time.'),
               CONCAT('appointment:', a.appointment_id, ':reminder:', t.slot_id, ':user:', st.user_id)
        FROM appointment_reminders r
        JOIN appointments a ON a.appointment_id = r.appointment_id
        JOIN students st ON st.student_id = a.student_id
        JOIN time_slots t ON t.slot_id = a.slot_id
        WHERE r.status = 'pending'
          AND r.reminder_at <= ?
          AND a.status = 'confirmed'
          AND TIMESTAMP(t.slot_date, t.start_time) > ?
        ON DUPLICATE KEY UPDATE notification_id = notification_id
    `, [manilaNow, manilaNow]);

    await connection.query(`
        UPDATE appointment_reminders r
        JOIN appointments a ON a.appointment_id = r.appointment_id
        JOIN time_slots t ON t.slot_id = a.slot_id
        SET r.status = 'sent', r.sent_at = COALESCE(r.sent_at, ?)
        WHERE r.status = 'pending'
          AND r.reminder_at <= ?
          AND a.status = 'confirmed'
          AND TIMESTAMP(t.slot_date, t.start_time) > ?
    `, [manilaNow, manilaNow, manilaNow]);

    return result.affectedRows;
}

function startAppointmentReminderScheduler() {
    const run = async () => {
        try {
            await sendUpcomingAppointmentReminders();
        } catch (error) {
            console.error('Unable to queue appointment reminders:', error);
        }
    };
    const timer = setInterval(run, REMINDER_INTERVAL_MS);
    timer.unref();
    void run();
    return timer;
}

module.exports = {
    formatManilaDateTime,
    sendUpcomingAppointmentReminders,
    startAppointmentReminderScheduler,
    syncAppointmentReminder,
};
