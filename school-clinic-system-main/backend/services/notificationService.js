const NOTIFICATION_TYPES = Object.freeze({
    APPOINTMENT_REQUESTED: 'appointment_requested',
    APPOINTMENT_APPROVED: 'appointment_approved',
    APPOINTMENT_REJECTED: 'appointment_rejected',
    APPOINTMENT_RESCHEDULE_REQUESTED: 'appointment_reschedule_requested',
    APPOINTMENT_RESCHEDULED: 'appointment_rescheduled',
    APPOINTMENT_RESCHEDULE_REJECTED: 'appointment_reschedule_rejected',
    APPOINTMENT_CANCELLED: 'appointment_cancelled',
    APPOINTMENT_COMPLETED: 'appointment_completed',
    APPOINTMENT_REMINDER: 'appointment_reminder',
});

async function createNotification(connection, {
    userId,
    appointmentId,
    type,
    message,
    dedupeKey,
}) {
    await connection.query(`
        INSERT INTO notifications (user_id, appointment_id, type, message, dedupe_key)
        VALUES (?, ?, ?, ?, ?)
        ON DUPLICATE KEY UPDATE notification_id = notification_id
    `, [userId, appointmentId || null, type, message, dedupeKey]);
}

async function notifyActiveAdminsOfAppointmentRequest(connection, {
    appointmentId,
    message,
    dedupeKey,
}) {
    const [admins] = await connection.query(`
        SELECT user_id
        FROM users
        WHERE role = 'admin' AND account_status = 'active'
        ORDER BY user_id
    `);
    for (const admin of admins) {
        await createNotification(connection, {
            userId: admin.user_id,
            appointmentId,
            type: NOTIFICATION_TYPES.APPOINTMENT_REQUESTED,
            message,
            dedupeKey: `${dedupeKey}:user:${admin.user_id}`,
        });
    }
}

module.exports = {
    NOTIFICATION_TYPES,
    createNotification,
    notifyActiveAdminsOfAppointmentRequest,
};
