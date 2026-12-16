const pool = require('../config/db');
const {
    isValidIsoDate,
    isNonEmptyText,
    isValidMedicalText,
} = require('../utils/validation');
const {
    NOTIFICATION_TYPES,
    createNotification,
    notifyActiveAdminsOfAppointmentRequest,
} = require('../services/notificationService');
const {
    isScheduleSlotValid,
    materializeStaffSlotsForRange,
} = require('../services/staffScheduleService');
const { syncAppointmentReminder } = require('../services/appointmentReminder');

async function getClinicSettings(connection = pool) {
    const [rows] = await connection.query(
        'SELECT setting_key, setting_value FROM clinic_settings'
    );
    const settings = Object.fromEntries(rows.map((row) => [row.setting_key, row.setting_value]));
    return {
        openingTime: settings.opening_time || '08:00',
        closingTime: settings.closing_time || '17:00',
        appointmentDurationMinutes: Number(settings.appointment_duration_minutes || 30),
        maxDailyAppointments: Number(settings.max_daily_appointments || 50),
    };
}

function timeInRange(timeValue, openingTime, closingTime) {
    const normalize = (value) => String(value).slice(0, 5);
    return normalize(timeValue) >= openingTime && normalize(timeValue) <= closingTime;
}

exports.getAvailableSlots = async (req, res) => {
    const { includeUnavailable, date } = req.query || {};
    if (includeUnavailable !== undefined && !['true', 'false'].includes(includeUnavailable)) {
        return res.status(400).json({ message: 'Choose a valid availability filter.' });
    }
    if (date !== undefined && !isValidIsoDate(date)) {
        return res.status(400).json({ message: 'Choose a valid appointment date.' });
    }

    try {
        const settings = await getClinicSettings();
        const [slots] = await pool.query(`
            SELECT t.slot_id, t.staff_id, t.is_booked,
                   DATE_FORMAT(t.slot_date, '%Y-%m-%d') AS slot_date,
                   TIME_FORMAT(t.start_time, '%H:%i') AS start_time,
                   TIME_FORMAT(t.end_time, '%H:%i') AS end_time,
                   s.first_name AS staff_first_name, s.last_name AS staff_last_name,
                   s.position AS staff_position,
                   CASE
                       WHEN t.is_booked = FALSE AND NOT EXISTS (
                           SELECT 1
                           FROM appointments active_appointment
                           WHERE active_appointment.slot_id = t.slot_id
                             AND active_appointment.status IN ('pending', 'confirmed')
                       ) AND NOT EXISTS (
                           SELECT 1
                           FROM appointments overlapping_appointment
                           JOIN time_slots overlapping_slot
                             ON overlapping_slot.slot_id = overlapping_appointment.slot_id
                           WHERE overlapping_slot.staff_id = t.staff_id
                             AND overlapping_slot.slot_date = t.slot_date
                             AND overlapping_slot.slot_id <> t.slot_id
                             AND overlapping_slot.start_time < t.end_time
                             AND overlapping_slot.end_time > t.start_time
                             AND overlapping_appointment.status IN ('pending', 'confirmed')
                       ) THEN TRUE
                       ELSE FALSE
                   END AS is_available
            FROM time_slots t 
            JOIN staff s ON t.staff_id = s.staff_id 
            JOIN users u ON u.user_id = s.user_id AND u.account_status = 'active'
            WHERE (t.slot_date > CURRENT_DATE()
                   OR (t.slot_date = CURRENT_DATE() AND t.start_time > CURRENT_TIME()))
              AND (? IS NULL OR t.slot_date = ?)
              AND (t.schedule_id IS NULL OR EXISTS (
                  SELECT 1
                  FROM staff_schedules assigned_schedule
                  WHERE assigned_schedule.schedule_id = t.schedule_id
                    AND assigned_schedule.is_active = TRUE
                    AND t.slot_date >= assigned_schedule.effective_date
                    AND WEEKDAY(t.slot_date) + 1 = assigned_schedule.day_of_week
                    AND t.start_time >= assigned_schedule.start_time
                    AND t.end_time <= assigned_schedule.end_time
                    AND (assigned_schedule.break_start IS NULL
                         OR t.start_time >= assigned_schedule.break_end
                         OR t.end_time <= assigned_schedule.break_start)
              ))
            ORDER BY t.slot_date, t.start_time
        `, [date || null, date || null]);
        const clinicSlots = slots.filter((slot) =>
            timeInRange(slot.start_time, settings.openingTime, settings.closingTime)
            && timeInRange(slot.end_time, settings.openingTime, settings.closingTime)
        );
        res.json(includeUnavailable === 'true'
            ? clinicSlots
            : clinicSlots.filter((slot) => Boolean(Number(slot.is_available))));
    } catch (error) {
        console.error('Error fetching available slots:', error);
        res.status(500).json({ message: 'Unable to fetch available appointments.' });
    }
};

exports.materializeAvailableSlots = async (req, res) => {
    const date = req.body?.date;
    if (!isValidIsoDate(date)) {
        return res.status(400).json({ message: 'Choose a valid appointment date.' });
    }
    try {
        const materialized = await materializeStaffSlotsForRange(pool, date, date);
        return res.json({ message: 'Staff availability prepared for the selected date.', materialized });
    } catch (error) {
        console.error('Appointment slot materialization error:', error);
        return res.status(500).json({ message: 'Unable to prepare staff availability for this date.' });
    }
};

exports.bookAppointment = async (req, res) => {
    const userId = req.user.userId;
    const {
        slotId,
        reason,
        symptoms = '',
        additionalNotes = '',
    } = req.body || {};
    const parsedSlotId = Number(slotId);

    if (!Number.isSafeInteger(parsedSlotId) || parsedSlotId < 1) {
        return res.status(400).json({ message: 'A valid slotId is required' });
    }

    if (!isNonEmptyText(reason, 2000)) {
        return res.status(400).json({ message: 'Enter an appointment reason of 1 to 2000 characters.' });
    }
    if (!isValidMedicalText(symptoms, 1000) || !isValidMedicalText(additionalNotes, 2000)) {
        return res.status(400).json({ message: 'Symptoms and additional notes must be text within the allowed length.' });
    }

    let connection;
    let transactionStarted = false;

    try {
        connection = await pool.getConnection();
        await connection.beginTransaction();
        transactionStarted = true;

        const [students] = await connection.query(
            'SELECT student_id FROM students WHERE user_id = ? FOR UPDATE',
            [userId]
        );
        if (students.length === 0) {
            const error = new Error('Not a student');
            error.statusCode = 403;
            throw error;
        }

        const studentId = students[0].student_id;
        const settings = await getClinicSettings(connection);
        const [slots] = await connection.query(
            `SELECT slot_id, staff_id, schedule_id, is_booked, slot_date, start_time, end_time FROM time_slots
             WHERE slot_id = ?
               AND (slot_date > CURRENT_DATE()
                    OR (slot_date = CURRENT_DATE() AND start_time > CURRENT_TIME()))
             FOR UPDATE`,
            [parsedSlotId]
        );
        if (slots.length === 0) {
            const error = new Error('Time slot not found');
            error.statusCode = 404;
            throw error;
        }

        const [staff] = await connection.query(`
            SELECT sf.staff_id
            FROM staff sf
            JOIN users u ON u.user_id = sf.user_id
            WHERE sf.staff_id = ? AND u.account_status = 'active'
            FOR UPDATE
        `, [slots[0].staff_id]);
        if (staff.length === 0) {
            const error = new Error('This staff member is not currently available');
            error.statusCode = 409;
            throw error;
        }
        if (!(await isScheduleSlotValid(connection, slots[0]))) {
            const error = new Error("This time is outside the staff member's assigned schedule");
            error.statusCode = 409;
            throw error;
        }

        if (!timeInRange(slots[0].start_time, settings.openingTime, settings.closingTime)
            || !timeInRange(slots[0].end_time, settings.openingTime, settings.closingTime)) {
            const error = new Error('This schedule is outside clinic operating hours');
            error.statusCode = 409;
            throw error;
        }

        const [staffConflicts] = await connection.query(`
            SELECT a.appointment_id
            FROM appointments a
            JOIN time_slots occupied_slot ON occupied_slot.slot_id = a.slot_id
            WHERE occupied_slot.staff_id = ?
              AND occupied_slot.slot_date = ?
              AND occupied_slot.slot_id <> ?
              AND occupied_slot.start_time < ?
              AND occupied_slot.end_time > ?
              AND a.status IN ('pending', 'confirmed')
            LIMIT 1
            FOR UPDATE
        `, [
            slots[0].staff_id,
            slots[0].slot_date,
            parsedSlotId,
            slots[0].end_time,
            slots[0].start_time,
        ]);
        if (staffConflicts.length > 0) {
            const error = new Error('This staff member already has an appointment during this time');
            error.statusCode = 409;
            throw error;
        }

        await connection.query(
            `SELECT setting_value FROM clinic_settings
             WHERE setting_key = 'max_daily_appointments'
             FOR UPDATE`
        );

        const [dailyCount] = await connection.query(`
            SELECT COUNT(*) AS active_count
            FROM appointments a
            JOIN time_slots t ON t.slot_id = a.slot_id
            WHERE t.slot_date = ?
              AND a.status IN ('pending', 'confirmed')
        `, [slots[0].slot_date]);
        if (Number(dailyCount[0].active_count) >= settings.maxDailyAppointments) {
            const error = new Error('The maximum number of appointments for this date has been reached');
            error.statusCode = 409;
            throw error;
        }

        const [duplicateAppointments] = await connection.query(`
            SELECT a.appointment_id
            FROM appointments a
            JOIN time_slots existing_slot ON existing_slot.slot_id = a.slot_id
            WHERE a.student_id = ?
              AND a.status IN ('pending', 'confirmed')
              AND existing_slot.slot_date = ?
              AND existing_slot.start_time < ?
              AND existing_slot.end_time > ?
            LIMIT 1
            FOR UPDATE
        `, [studentId, slots[0].slot_date, slots[0].end_time, slots[0].start_time]);
        if (duplicateAppointments.length > 0) {
            const error = new Error('You already have an active appointment during this time.');
            error.statusCode = 409;
            throw error;
        }

        const [existingAppointments] = await connection.query(
            'SELECT appointment_id FROM appointments WHERE slot_id = ? AND status IN (?, ?) LIMIT 1',
            [parsedSlotId, 'pending', 'confirmed']
        );
        if (slots[0].is_booked || existingAppointments.length > 0) {
            const error = new Error('This time slot is no longer available');
            error.statusCode = 409;
            throw error;
        }

        const [appointmentResult] = await connection.query(
            `INSERT INTO appointments
                (student_id, slot_id, reason, symptoms, additional_notes)
             VALUES (?, ?, ?, ?, ?)`,
            [
                studentId,
                parsedSlotId,
                reason.trim(),
                symptoms?.trim() || null,
                additionalNotes?.trim() || null,
            ]
        );
        const appointmentId = appointmentResult.insertId;

        const [updateResult] = await connection.query(
            `UPDATE time_slots SET is_booked = TRUE
             WHERE slot_id = ? AND is_booked = FALSE
               AND (slot_date > CURRENT_DATE()
                    OR (slot_date = CURRENT_DATE() AND start_time > CURRENT_TIME()))`,
            [parsedSlotId]
        );
        if (updateResult.affectedRows !== 1) {
            const error = new Error('This time slot is no longer available');
            error.statusCode = 409;
            throw error;
        }

        const [staffAndStudent] = await connection.query(`
            SELECT st.user_id AS student_user_id, sf.user_id AS staff_user_id,
                   st.first_name AS student_first_name, st.last_name AS student_last_name,
                   st.student_number, sf.first_name AS staff_first_name,
                   sf.last_name AS staff_last_name, sf.position AS staff_position,
                   DATE_FORMAT(t.slot_date, '%Y-%m-%d') AS appointment_date,
                   TIME_FORMAT(t.start_time, '%H:%i') AS start_time,
                   TIME_FORMAT(t.end_time, '%H:%i') AS end_time,
                   DATE_FORMAT(a.created_at, '%Y-%m-%d %H:%i:%s') AS submitted_at
            FROM appointments a
            JOIN students st ON st.student_id = a.student_id
            JOIN time_slots t ON t.slot_id = a.slot_id
            JOIN staff sf ON sf.staff_id = t.staff_id
            WHERE a.appointment_id = ?
            LIMIT 1
        `, [appointmentId]);
        if (staffAndStudent.length === 0) {
            throw new Error('Unable to load appointment details for its notifications.');
        }
        const requestDetails = staffAndStudent[0];
        const studentName = [requestDetails.student_first_name, requestDetails.student_last_name]
            .filter(Boolean)
            .join(' ');
        const staffName = [requestDetails.staff_first_name, requestDetails.staff_last_name]
            .filter(Boolean)
            .join(' ');
        if (!studentName || !staffName || !requestDetails.appointment_date
            || !requestDetails.start_time || !requestDetails.end_time || !requestDetails.submitted_at) {
            throw new Error('Appointment details are incomplete for its notifications.');
        }

        const eventKey = `appointment:${appointmentId}:requested`;
        await createNotification(connection, {
            userId: requestDetails.student_user_id,
            appointmentId,
            type: NOTIFICATION_TYPES.APPOINTMENT_REQUESTED,
            message: 'Your clinic appointment request has been submitted and is pending review.',
            dedupeKey: `${eventKey}:user:${requestDetails.student_user_id}`,
        });
        await createNotification(connection, {
            userId: requestDetails.staff_user_id,
            appointmentId,
            type: NOTIFICATION_TYPES.APPOINTMENT_REQUESTED,
            message: 'A new student appointment request has been received.',
            dedupeKey: `${eventKey}:user:${requestDetails.staff_user_id}`,
        });
        const studentIdMessage = requestDetails.student_number
            ? ` (Student ID: ${requestDetails.student_number})`
            : '';
        const staffPosition = requestDetails.staff_position
            ? ` (${requestDetails.staff_position})`
            : '';
        const adminMessage = `New appointment request from ${studentName}${studentIdMessage}. `
            + `Appointment: ${requestDetails.appointment_date}, ${requestDetails.start_time}-${requestDetails.end_time}. `
            + `Assigned staff: ${staffName}${staffPosition}. `
            + `Request submitted: ${requestDetails.submitted_at}.`;
        await notifyActiveAdminsOfAppointmentRequest(connection, {
            appointmentId,
            message: adminMessage,
            dedupeKey: eventKey,
        });

        await connection.commit();
        transactionStarted = false;
        return res.status(201).json({ message: 'Appointment booked successfully' });
    } catch (error) {
        if (connection && transactionStarted) {
            try {
                await connection.rollback();
            } catch (rollbackError) {
                console.error('Error rolling back appointment booking:', rollbackError);
                error = rollbackError;
            }
        }

        if (error.code === 'ER_DUP_ENTRY') {
            return res.status(409).json({ message: 'This time slot is no longer available' });
        }
        if (error.statusCode) {
            return res.status(error.statusCode).json({ message: error.message });
        }

        console.error('Error booking appointment:', error);
        return res.status(500).json({ message: 'Unable to book this appointment at this time.' });
    } finally {
        if (connection) {
            connection.release();
        }
    }
};

exports.getStudentAppointments = async (req, res) => {
    try {
        const [appointments] = await pool.query(`
            SELECT a.appointment_id, a.reason, a.symptoms, a.additional_notes,
                   a.admin_remarks, a.status, a.created_at,
                   a.slot_id,
                   DATE_FORMAT(t.slot_date, '%Y-%m-%d') AS slot_date,
                   TIME_FORMAT(t.start_time, '%H:%i') AS start_time,
                   TIME_FORMAT(t.end_time, '%H:%i') AS end_time,
                   s.first_name AS staff_first_name, s.last_name AS staff_last_name,
                   s.specialization, s.room_number
            FROM appointments a
            JOIN students st ON a.student_id = st.student_id
            JOIN time_slots t ON a.slot_id = t.slot_id
            JOIN staff s ON t.staff_id = s.staff_id
            WHERE st.user_id = ?
            ORDER BY t.slot_date DESC, t.start_time DESC
        `, [req.user.userId]);
        res.json(appointments);
    } catch (error) {
        console.error('Error fetching student appointments:', error);
        res.status(500).json({ message: 'Unable to fetch your appointments.' });
    }
};

exports.cancelByStudent = async (req, res) => {
    const appointmentId = Number(req.params.id);
    if (!Number.isSafeInteger(appointmentId) || appointmentId < 1) {
        return res.status(400).json({ message: 'A valid appointment id is required.' });
    }

    let connection;
    try {
        connection = await pool.getConnection();
        await connection.beginTransaction();
        const [appointments] = await connection.query(`
            SELECT a.appointment_id, a.slot_id, a.status
            FROM appointments a
            JOIN students st ON a.student_id = st.student_id
            WHERE a.appointment_id = ? AND st.user_id = ?
            FOR UPDATE
        `, [appointmentId, req.user.userId]);
        if (appointments.length === 0) {
            await connection.rollback();
            return res.status(404).json({ message: 'Appointment not found.' });
        }
        if (!['pending', 'confirmed'].includes(appointments[0].status)) {
            await connection.rollback();
            return res.status(409).json({ message: 'Only active appointments can be cancelled.' });
        }

        await connection.query(
            'UPDATE appointments SET status = ? WHERE appointment_id = ?',
            ['cancelled', appointmentId]
        );
        await syncAppointmentReminder(connection, appointmentId);
        await connection.query(
            `UPDATE time_slots
             SET is_booked = FALSE
             WHERE slot_id = ?
               AND slot_date >= CURRENT_DATE()
               AND NOT EXISTS (
                   SELECT 1 FROM appointments
                   WHERE slot_id = ? AND status IN ('pending', 'confirmed')
               )`,
            [appointments[0].slot_id, appointments[0].slot_id]
        );
        const [historyResult] = await connection.query(`
            INSERT INTO appointment_history
                (appointment_id, action, previous_status, new_status, previous_slot_id, new_slot_id, changed_by)
            VALUES (?, 'status_changed', ?, 'cancelled', ?, ?, ?)
        `, [
            appointmentId,
            appointments[0].status,
            appointments[0].slot_id,
            appointments[0].slot_id,
            req.user.userId,
        ]);
        const [staffUsers] = await connection.query(`
            SELECT sf.user_id AS staff_user_id
            FROM time_slots t
            JOIN staff sf ON sf.staff_id = t.staff_id
            WHERE t.slot_id = ?
            LIMIT 1
        `, [appointments[0].slot_id]);
        if (staffUsers.length > 0) {
            await createNotification(connection, {
                userId: staffUsers[0].staff_user_id,
                appointmentId,
                type: NOTIFICATION_TYPES.APPOINTMENT_CANCELLED,
                message: 'A student has cancelled an appointment.',
                dedupeKey: `appointment:${appointmentId}:cancelled:${historyResult.insertId}:user:${staffUsers[0].staff_user_id}`,
            });
        }
        const eventKey = `appointment:${appointmentId}:cancelled:${historyResult.insertId}`;
        await createNotification(connection, {
            userId: req.user.userId,
            appointmentId,
            type: NOTIFICATION_TYPES.APPOINTMENT_CANCELLED,
            message: 'Your appointment has been cancelled.',
            dedupeKey: `${eventKey}:user:${req.user.userId}`,
        });
        await connection.commit();
        return res.json({ message: 'Appointment cancelled successfully.' });
    } catch (error) {
        if (connection) await connection.rollback();
        console.error('Error cancelling student appointment:', error);
        return res.status(500).json({ message: 'Unable to cancel this appointment at this time.' });
    } finally {
        if (connection) connection.release();
    }
};

exports.requestReschedule = async (req, res) => {
    const appointmentId = Number(req.params.id);
    const requestedSlotId = Number(req.body?.slotId);
    const reason = typeof req.body?.reason === 'string' ? req.body.reason.trim() : '';
    if (!Number.isSafeInteger(appointmentId) || appointmentId < 1
        || !Number.isSafeInteger(requestedSlotId) || requestedSlotId < 1
        || reason.length > 1000) {
        return res.status(400).json({ message: 'Choose a valid appointment and available schedule.' });
    }

    let connection;
    try {
        connection = await pool.getConnection();
        await connection.beginTransaction();
        const [appointments] = await connection.query(`
            SELECT a.appointment_id, a.student_id, a.slot_id, a.status
            FROM appointments a
            JOIN students st ON st.student_id = a.student_id
            WHERE a.appointment_id = ? AND st.user_id = ?
            FOR UPDATE
        `, [appointmentId, req.user.userId]);
        if (appointments.length === 0) {
            await connection.rollback();
            return res.status(404).json({ message: 'Appointment not found.' });
        }
        if (!['pending', 'confirmed'].includes(appointments[0].status)) {
            await connection.rollback();
            return res.status(409).json({ message: 'Only active appointments can be rescheduled.' });
        }
        if (appointments[0].slot_id === requestedSlotId) {
            await connection.rollback();
            return res.status(400).json({ message: 'Choose a different schedule.' });
        }
        await connection.query(
            'SELECT student_id FROM students WHERE student_id = ? FOR UPDATE',
            [appointments[0].student_id]
        );
        const [pending] = await connection.query(`
            SELECT request_id FROM reschedule_requests
            WHERE appointment_id = ? AND status = 'pending'
            LIMIT 1
            FOR UPDATE
        `, [appointmentId]);
        if (pending.length > 0) {
            await connection.rollback();
            return res.status(409).json({ message: 'A reschedule request is already pending.' });
        }
        const [slots] = await connection.query(`
            SELECT slot_id, staff_id, schedule_id, is_booked, slot_date, start_time, end_time,
                   (slot_date > CURRENT_DATE() OR (slot_date = CURRENT_DATE() AND start_time > CURRENT_TIME())) AS is_future
            FROM time_slots
            WHERE slot_id = ?
            FOR UPDATE
        `, [requestedSlotId]);
        if (slots.length === 0) {
            await connection.rollback();
            return res.status(404).json({ message: 'Requested schedule was not found.' });
        }
        const settings = await getClinicSettings(connection);
        if (!slots[0].is_future
            || slots[0].is_booked
            || !timeInRange(slots[0].start_time, settings.openingTime, settings.closingTime)
            || !timeInRange(slots[0].end_time, settings.openingTime, settings.closingTime)) {
            await connection.rollback();
            return res.status(409).json({ message: 'The requested schedule is unavailable or outside clinic hours.' });
        }
        const [staff] = await connection.query(`
            SELECT sf.staff_id
            FROM staff sf
            JOIN users u ON u.user_id = sf.user_id
            WHERE sf.staff_id = ? AND u.account_status = 'active'
            FOR UPDATE
        `, [slots[0].staff_id]);
        if (staff.length === 0) {
            await connection.rollback();
            return res.status(409).json({ message: 'The requested staff member is not currently available.' });
        }
        if (!(await isScheduleSlotValid(connection, slots[0]))) {
            await connection.rollback();
            return res.status(409).json({ message: "The requested time is outside the staff member's assigned schedule." });
        }
        const [active] = await connection.query(`
            SELECT appointment_id FROM appointments
            WHERE slot_id = ? AND status IN ('pending', 'confirmed')
            LIMIT 1
            FOR UPDATE
        `, [requestedSlotId]);
        if (active.length > 0) {
            await connection.rollback();
            return res.status(409).json({ message: 'The requested schedule is no longer available.' });
        }
        const [staffConflicts] = await connection.query(`
            SELECT a.appointment_id
            FROM appointments a
            JOIN time_slots occupied_slot ON occupied_slot.slot_id = a.slot_id
            WHERE occupied_slot.staff_id = ?
              AND occupied_slot.slot_date = ?
              AND occupied_slot.slot_id <> ?
              AND occupied_slot.start_time < ?
              AND occupied_slot.end_time > ?
              AND a.status IN ('pending', 'confirmed')
            LIMIT 1
            FOR UPDATE
        `, [
            slots[0].staff_id,
            slots[0].slot_date,
            requestedSlotId,
            slots[0].end_time,
            slots[0].start_time,
        ]);
        if (staffConflicts.length > 0) {
            await connection.rollback();
            return res.status(409).json({ message: 'The requested staff member already has an appointment during this time.' });
        }
        const [studentConflicts] = await connection.query(`
            SELECT a.appointment_id
            FROM appointments a
            JOIN time_slots existing_slot ON existing_slot.slot_id = a.slot_id
            WHERE a.student_id = ?
              AND a.appointment_id <> ?
              AND a.status IN ('pending', 'confirmed')
              AND existing_slot.slot_date = ?
              AND existing_slot.start_time < ?
              AND existing_slot.end_time > ?
            LIMIT 1
            FOR UPDATE
        `, [
            appointments[0].student_id,
            appointmentId,
            slots[0].slot_date,
            slots[0].end_time,
            slots[0].start_time,
        ]);
        if (studentConflicts.length > 0) {
            await connection.rollback();
            return res.status(409).json({ message: 'You already have an active appointment during this time.' });
        }

        const [requestResult] = await connection.query(`
            INSERT INTO reschedule_requests
                (appointment_id, requested_slot_id, reason, status, requested_by)
            VALUES (?, ?, ?, 'pending', ?)
        `, [appointmentId, requestedSlotId, reason || null, req.user.userId]);
        const eventKey = `appointment:${appointmentId}:reschedule-request:${requestResult.insertId}`;
        await createNotification(connection, {
            userId: req.user.userId,
            appointmentId,
            type: NOTIFICATION_TYPES.APPOINTMENT_RESCHEDULE_REQUESTED,
            message: 'Your appointment reschedule request has been submitted.',
            dedupeKey: `${eventKey}:user:${req.user.userId}`,
        });
        await connection.commit();
        return res.status(201).json({ message: 'Reschedule request submitted for approval.' });
    } catch (error) {
        if (connection) await connection.rollback();
        console.error('Reschedule request error:', error);
        return res.status(500).json({ message: 'Unable to submit this reschedule request.' });
    } finally {
        if (connection) connection.release();
    }
};

exports.getRescheduleRequests = async (req, res) => {
    try {
        const [requests] = await pool.query(`
            SELECT rr.request_id, rr.appointment_id, rr.requested_slot_id, rr.reason,
                   rr.status, rr.created_at, rr.reviewed_at,
                   DATE_FORMAT(ts.slot_date, '%Y-%m-%d') AS requested_date,
                   TIME_FORMAT(ts.start_time, '%H:%i') AS requested_start_time,
                   TIME_FORMAT(ts.end_time, '%H:%i') AS requested_end_time
            FROM reschedule_requests rr
            JOIN appointments a ON a.appointment_id = rr.appointment_id
            JOIN students st ON st.student_id = a.student_id
            JOIN time_slots ts ON ts.slot_id = rr.requested_slot_id
            WHERE st.user_id = ?
            ORDER BY rr.created_at DESC
        `, [req.user.userId]);
        return res.json(requests);
    } catch (error) {
        console.error('Student reschedule request fetch error:', error);
        return res.status(500).json({ message: 'Unable to fetch reschedule requests.' });
    }
};

exports.getStaffAppointments = async (req, res) => {
    const userId = req.user.userId;
    try {
        // Find staff id
        const [staff] = await pool.query('SELECT staff_id FROM staff WHERE user_id = ?', [userId]);
        if (staff.length === 0) return res.status(403).json({ message: 'Not a staff member' });
        
        const staffId = staff[0].staff_id;

        const [appointments] = await pool.query(`
            SELECT a.appointment_id, a.reason, a.symptoms, a.additional_notes,
                   a.admin_remarks, a.status, a.created_at, a.student_id,
                   DATE_FORMAT(t.slot_date, '%Y-%m-%d') AS slot_date,
                   TIME_FORMAT(t.start_time, '%H:%i') AS start_time,
                   TIME_FORMAT(t.end_time, '%H:%i') AS end_time, t.staff_id,
                   st.first_name AS student_first_name,
                   st.last_name AS student_last_name,
                   st.student_number
            FROM appointments a
            JOIN time_slots t ON a.slot_id = t.slot_id
            JOIN students st ON a.student_id = st.student_id
            WHERE t.staff_id = ?
            ORDER BY t.slot_date, t.start_time
        `, [staffId]);
        
        res.json(appointments);
    } catch (error) {
        console.error('Error fetching staff appointments:', error);
        res.status(500).json({ message: 'Unable to fetch staff appointments.' });
    }
};

exports.getMyStaffSchedules = async (req, res) => {
    try {
        const [schedules] = await pool.query(`
            SELECT ss.schedule_id, ss.day_of_week,
                   TIME_FORMAT(ss.start_time, '%H:%i') AS start_time,
                   TIME_FORMAT(ss.end_time, '%H:%i') AS end_time,
                   TIME_FORMAT(ss.break_start, '%H:%i') AS break_start,
                   TIME_FORMAT(ss.break_end, '%H:%i') AS break_end,
                   DATE_FORMAT(ss.effective_date, '%Y-%m-%d') AS effective_date,
                   ss.notes, sf.position
            FROM staff_schedules ss
            JOIN staff sf ON sf.staff_id = ss.staff_id
            WHERE sf.user_id = ? AND ss.is_active = TRUE
            ORDER BY ss.day_of_week
        `, [req.user.userId]);
        return res.json(schedules);
    } catch (error) {
        console.error('Staff schedule fetch error:', error);
        return res.status(500).json({ message: 'Unable to fetch your weekly schedules.' });
    }
};

exports.getStaffSlots = async (req, res) => {
    const userId = req.user.userId;
    try {
        // Find staff id
        const [staff] = await pool.query('SELECT staff_id FROM staff WHERE user_id = ?', [userId]);
        if (staff.length === 0) return res.status(403).json({ message: 'Not a staff member' });
        
        const staffId = staff[0].staff_id;

        const [slots] = await pool.query(`
            SELECT t.slot_id, t.staff_id,
                   DATE_FORMAT(t.slot_date, '%Y-%m-%d') AS slot_date,
                   TIME_FORMAT(t.start_time, '%H:%i') AS start_time,
                   TIME_FORMAT(t.end_time, '%H:%i') AS end_time
            FROM time_slots t
            WHERE t.staff_id = ?
              AND t.is_booked = FALSE
              AND (slot_date > CURRENT_DATE()
                   OR (slot_date = CURRENT_DATE() AND start_time > CURRENT_TIME()))
              AND (t.schedule_id IS NULL OR EXISTS (
                  SELECT 1
                  FROM staff_schedules assigned_schedule
                  WHERE assigned_schedule.schedule_id = t.schedule_id
                    AND assigned_schedule.is_active = TRUE
                    AND t.slot_date >= assigned_schedule.effective_date
                    AND WEEKDAY(t.slot_date) + 1 = assigned_schedule.day_of_week
                    AND t.start_time >= assigned_schedule.start_time
                    AND t.end_time <= assigned_schedule.end_time
                    AND (assigned_schedule.break_start IS NULL
                         OR t.start_time >= assigned_schedule.break_end
                         OR t.end_time <= assigned_schedule.break_start)
              ))
            ORDER BY slot_date, start_time
        `, [staffId]);
        
        res.json(slots);
    } catch (error) {
        console.error('Error fetching staff slots:', error);
        res.status(500).json({ message: 'Unable to fetch available schedules.' });
    }
};

exports.cancelByStaff = async (req, res) => {
    const appointmentId = Number(req.params.id);
    if (!Number.isSafeInteger(appointmentId) || appointmentId < 1) {
        return res.status(400).json({ message: 'A valid appointment id is required.' });
    }
    
    let connection;
    try {
        connection = await pool.getConnection();
        await connection.beginTransaction();
        const [accessibleAppointments] = await connection.query(`
            SELECT a.status, a.slot_id
            FROM appointments a
            JOIN time_slots t ON a.slot_id = t.slot_id
            JOIN staff sf ON t.staff_id = sf.staff_id
            WHERE a.appointment_id = ? AND sf.user_id = ?
            FOR UPDATE
        `, [appointmentId, req.user.userId]);
        if (accessibleAppointments.length === 0) {
            await connection.rollback();
            return res.status(404).json({ message: 'Appointment not found for this staff member.' });
        }
        if (!['pending', 'confirmed'].includes(accessibleAppointments[0].status)) {
            await connection.rollback();
            return res.status(409).json({ message: 'Only active appointments can be cancelled.' });
        }

        await connection.query(
            'UPDATE appointments SET status = "cancelled" WHERE appointment_id = ?',
            [appointmentId]
        );
        await syncAppointmentReminder(connection, appointmentId);
        const [historyResult] = await connection.query(`
            INSERT INTO appointment_history
                (appointment_id, action, previous_status, new_status, previous_slot_id, new_slot_id, changed_by)
            VALUES (?, 'status_changed', ?, 'cancelled', ?, ?, ?)
        `, [
            appointmentId,
            accessibleAppointments[0].status,
            accessibleAppointments[0].slot_id,
            accessibleAppointments[0].slot_id,
            req.user.userId,
        ]);
        await connection.query(
            `UPDATE time_slots
             SET is_booked = FALSE
             WHERE slot_id = ?
               AND NOT EXISTS (
                   SELECT 1 FROM appointments
                   WHERE slot_id = ? AND status IN ('pending', 'confirmed')
               )`,
            [accessibleAppointments[0].slot_id, accessibleAppointments[0].slot_id]
        );
        const [appointmentData] = await connection.query(`
            SELECT st.user_id AS student_user_id
            FROM appointments a
            JOIN students st ON a.student_id = st.student_id
            JOIN time_slots t ON a.slot_id = t.slot_id
            JOIN staff sf ON t.staff_id = sf.staff_id
            WHERE a.appointment_id = ? AND sf.user_id = ?
        `, [appointmentId, req.user.userId]);
        const eventKey = `appointment:${appointmentId}:cancelled:${historyResult.insertId}`;
        await createNotification(connection, {
            userId: appointmentData[0].student_user_id,
            appointmentId,
            type: NOTIFICATION_TYPES.APPOINTMENT_CANCELLED,
            message: 'Your appointment was cancelled by clinic staff.',
            dedupeKey: `${eventKey}:user:${appointmentData[0].student_user_id}`,
        });
        await connection.commit();
        return res.json({ message: 'Appointment cancelled and student notified' });
    } catch (error) {
        if (connection) await connection.rollback();
        console.error('Error cancelling staff appointment:', error);
        return res.status(500).json({ message: 'Unable to cancel this appointment at this time.' });
    } finally {
        if (connection) connection.release();
    }
};
