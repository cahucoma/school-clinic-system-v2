const pool = require('../config/db');

async function sendUpcomingAppointmentReminders(connection = pool) {
    const [result] = await connection.query(`
        INSERT INTO notifications (user_id, appointment_id, type, message, dedupe_key)
        SELECT st.user_id,
               a.appointment_id,
               'appointment_reminder',
               CONCAT('Reminder: your clinic appointment is scheduled for ',
                      DATE_FORMAT(t.slot_date, '%b %e'), ' at ',
                      TIME_FORMAT(t.start_time, '%h:%i %p'), '.'),
               CONCAT('appointment:', a.appointment_id, ':reminder:', t.slot_id, ':user:', st.user_id)
        FROM appointments a
        JOIN students st ON st.student_id = a.student_id
        JOIN time_slots t ON t.slot_id = a.slot_id
        WHERE a.status = 'confirmed'
          AND TIMESTAMP(t.slot_date, t.start_time) > CURRENT_TIMESTAMP()
          AND TIMESTAMP(t.slot_date, t.start_time) <= DATE_ADD(CURRENT_TIMESTAMP(), INTERVAL 24 HOUR)
        ON DUPLICATE KEY UPDATE notification_id = notification_id
    `);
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
    const timer = setInterval(run, 15 * 60 * 1000);
    timer.unref();
    void run();
    return timer;
}

module.exports = { sendUpcomingAppointmentReminders, startAppointmentReminderScheduler };
