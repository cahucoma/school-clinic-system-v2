const pool = require('../config/db');
const bcrypt = require('bcryptjs');
const {
    isValidEmail,
    isValidIsoDate,
    isValidTimeRange,
    isNonEmptyText,
    isValidStudentNumber,
    isValidPassword,
    isValidMedicalText,
} = require('../utils/validation');
const { writeSecurityAudit } = require('../services/securityAuditLog');
const {
    buildScheduleSlots,
    isScheduleSlotValid,
    materializeStaffSlotsForRange,
    timeToMinutes,
} = require('../services/staffScheduleService');
const {
    NOTIFICATION_TYPES,
    createNotification,
} = require('../services/notificationService');
const { syncAppointmentReminder } = require('../services/appointmentReminder');

const APPOINTMENT_STATUSES = new Set(['pending', 'confirmed', 'rejected', 'cancelled', 'completed']);
const STAFF_POSITIONS = new Set(['Doctor', 'Nurse', 'Clinic Staff']);
const APPOINTMENT_TRANSITIONS = {
    pending: new Set(['confirmed', 'rejected', 'cancelled']),
    confirmed: new Set(['cancelled', 'completed']),
};

function canTransitionAppointmentStatus(currentStatus, nextStatus) {
    return APPOINTMENT_TRANSITIONS[currentStatus]?.has(nextStatus) === true;
}

function isValidScheduleRange(from, to) {
    if (!isValidIsoDate(from) || !isValidIsoDate(to) || from > to) return false;
    const rangeDays = (Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86400000;
    return rangeDays <= 366;
}

function buildAppointmentCounts(appointmentStats) {
    const appointments = {
        total: 0,
        pending: 0,
        rejected: 0,
        completed: 0,
        cancelled: 0,
        confirmed: 0,
    };
    for (const stat of appointmentStats) {
        if (Object.prototype.hasOwnProperty.call(appointments, stat.status)) {
            const value = Number(stat.count || 0);
            appointments[stat.status] = value;
            appointments.total += value;
        }
    }
    return appointments;
}

function parseStaffScheduleInput(body, update = false) {
    const staffId = Number(body?.staffId);
    const dayValues = update ? [body?.dayOfWeek] : body?.workingDays;
    const workingDays = Array.isArray(dayValues) ? dayValues.map(Number) : [];
    const breakStart = body?.breakStart || null;
    const breakEnd = body?.breakEnd || null;
    const notes = typeof body?.notes === 'string' ? body.notes.trim() : '';

    if (!Number.isSafeInteger(staffId) || staffId < 1
        || workingDays.length === 0
        || workingDays.some((day) => !Number.isInteger(day) || day < 1 || day > 7)
        || new Set(workingDays).size !== workingDays.length
        || !isValidTimeRange(body?.startTime, body?.endTime)
        || !isValidIsoDate(body?.effectiveDate)
        || ((breakStart === null) !== (breakEnd === null))
        || (breakStart !== null && !isValidTimeRange(breakStart, breakEnd))
        || notes.length > 1000) {
        return null;
    }

    const startMinutes = timeToMinutes(body.startTime);
    const endMinutes = timeToMinutes(body.endTime);
    const breakStartMinutes = breakStart ? timeToMinutes(breakStart) : null;
    const breakEndMinutes = breakEnd ? timeToMinutes(breakEnd) : null;
    if (breakStartMinutes !== null
        && (breakStartMinutes < startMinutes || breakEndMinutes > endMinutes)) {
        return null;
    }

    return {
        staffId,
        workingDays,
        startTime: body.startTime,
        endTime: body.endTime,
        breakStart,
        breakEnd,
        effectiveDate: body.effectiveDate,
        notes: notes || null,
    };
}

async function hasAppointmentOutsideSchedule(connection, schedule, scheduleId = null) {
    const params = [
        schedule.staffId,
        schedule.workingDay,
        schedule.effectiveDate,
    ];
    let excludedScheduleClause = '';
    if (scheduleId !== null) {
        excludedScheduleClause = 'AND (t.schedule_id IS NULL OR t.schedule_id <> ?)';
        params.push(scheduleId);
    }
    const [appointments] = await connection.query(`
        SELECT t.slot_date,
               TIME_FORMAT(t.start_time, '%H:%i') AS start_time,
               TIME_FORMAT(t.end_time, '%H:%i') AS end_time
        FROM appointments a
        JOIN time_slots t ON t.slot_id = a.slot_id
        WHERE t.staff_id = ?
          AND WEEKDAY(t.slot_date) + 1 = ?
          AND t.slot_date >= ?
          AND a.status IN ('pending', 'confirmed')
          ${excludedScheduleClause}
        FOR UPDATE
    `, params);
    return appointments.some((appointment) => {
        const breakOverlaps = schedule.breakStart && schedule.breakEnd
            && appointment.start_time < schedule.breakEnd
            && appointment.end_time > schedule.breakStart;
        return appointment.start_time < schedule.startTime
            || appointment.end_time > schedule.endTime
            || breakOverlaps;
    });
}

exports.getDashboardStats = async (req, res) => {
    try {
        const [studentCount] = await pool.query('SELECT COUNT(*) as count FROM students');
        const [staffCount] = await pool.query('SELECT COUNT(*) as count FROM staff');
        const [appointmentStats] = await pool.query(`
            SELECT status, COUNT(*) as count 
            FROM appointments 
            GROUP BY status
        `);
        const [recentAppointments] = await pool.query(`
            SELECT a.appointment_id, a.status, a.created_at,
                   st.first_name as student_first, st.last_name as student_last,
                   sf.first_name as staff_first, sf.last_name as staff_last
            FROM appointments a
            JOIN students st ON a.student_id = st.student_id
            JOIN time_slots t ON a.slot_id = t.slot_id
            JOIN staff sf ON t.staff_id = sf.staff_id
            ORDER BY a.created_at DESC
            LIMIT 5
        `);

        const appointments = buildAppointmentCounts(appointmentStats);

        res.json({
            students: Number(studentCount[0].count),
            staff: Number(staffCount[0].count),
            appointments,
            recentAppointments
        });
    } catch (error) {
        console.error("Admin stats error:", error);
        res.status(500).json({ message: 'Unable to fetch dashboard statistics.' });
    }
};

exports.addStaff = async (req, res) => {
    const {
        email,
        password,
        firstName,
        lastName,
        contactNumber,
        position = 'Clinic Staff',
        specialization,
        roomNumber,
    } = req.body || {};
    const normalizedEmail = typeof email === 'string' ? email.trim().toLowerCase() : '';
    if (!isValidEmail(normalizedEmail)
        || !isValidPassword(password)
        || !isNonEmptyText(firstName, 100)
        || !isNonEmptyText(lastName, 100)
        || !STAFF_POSITIONS.has(position)
        || (contactNumber !== undefined && contactNumber !== null && (typeof contactNumber !== 'string' || contactNumber.trim().length > 20))
        || (specialization !== undefined && specialization !== null && (typeof specialization !== 'string' || specialization.length > 150))
        || (roomNumber !== undefined && roomNumber !== null && (typeof roomNumber !== 'string' || roomNumber.length > 20))) {
        return res.status(400).json({ message: 'Enter valid staff details and a password of at least 10 characters.' });
    }

    let connection;
    let transactionStarted = false;
    try {
        connection = await pool.getConnection();
        await connection.beginTransaction();
        transactionStarted = true;
        const hashedPassword = await bcrypt.hash(password, 12);
        const [userResult] = await connection.query(
            'INSERT INTO users (email, password_hash, role) VALUES (?, ?, ?)',
            [normalizedEmail, hashedPassword, 'staff']
        );
        const [staffResult] = await connection.query(
            `INSERT INTO staff
                (user_id, first_name, last_name, contact_number, position, specialization, room_number)
             VALUES (?, ?, ?, ?, ?, ?, ?)`,
            [
                userResult.insertId,
                firstName.trim(),
                lastName.trim(),
                contactNumber?.trim() || null,
                position,
                specialization?.trim() || null,
                roomNumber?.trim() || null,
            ]
        );
        await writeSecurityAudit(connection, {
            actorUserId: req.user.userId,
            action: 'staff.created',
            targetType: 'staff',
            targetId: staffResult.insertId,
        });
        await connection.commit();
        transactionStarted = false;
        return res.status(201).json({ message: 'Staff member added successfully!' });
    } catch (error) {
        if (connection && transactionStarted) {
            try {
                await connection.rollback();
            } catch (rollbackError) {
                console.error('Error rolling back staff creation:', rollbackError);
            }
        }
        console.error('Error adding staff member:', error);
        if (error.code === 'ER_DUP_ENTRY') {
            return res.status(400).json({ message: 'A user with this email already exists' });
        }
        return res.status(500).json({ message: 'Unable to add this staff member at this time.' });
    } finally {
        if (connection) connection.release();
    }
};

exports.getAppointments = async (req, res) => {
    const { from, to, status, search } = req.query || {};
    if ((from && !isValidIsoDate(from))
        || (to && !isValidIsoDate(to))
        || (from && to && from > to)
        || (status && status !== 'all' && !APPOINTMENT_STATUSES.has(status))
        || (search !== undefined && (typeof search !== 'string' || search.length > 100))) {
        return res.status(400).json({ message: 'Enter valid appointment filters.' });
    }

    const filters = [];
    const params = [];
    if (from) {
        filters.push('t.slot_date >= ?');
        params.push(from);
    }
    if (to) {
        filters.push('t.slot_date <= ?');
        params.push(to);
    }
    if (status && status !== 'all') {
        filters.push('a.status = ?');
        params.push(status);
    }
    if (search && search.trim()) {
        const searchTerm = `%${search.trim()}%`;
        filters.push("(st.first_name LIKE ? OR st.last_name LIKE ? OR CONCAT(st.first_name, ' ', st.last_name) LIKE ? OR st.student_number LIKE ?)");
        params.push(searchTerm, searchTerm, searchTerm, searchTerm);
    }

    const whereClause = filters.length ? `WHERE ${filters.join(' AND ')}` : '';
    try {
        const [appointments] = await pool.query(`
            SELECT a.appointment_id, a.slot_id, a.reason, a.symptoms,
                   a.additional_notes, a.admin_remarks, a.status, a.created_at,
                   st.first_name AS student_first_name, st.last_name AS student_last_name,
                   st.student_number, sf.first_name AS staff_first_name,
                   sf.last_name AS staff_last_name, sf.staff_id,
                   DATE_FORMAT(t.slot_date, '%Y-%m-%d') AS slot_date,
                   TIME_FORMAT(t.start_time, '%H:%i') AS start_time,
                   TIME_FORMAT(t.end_time, '%H:%i') AS end_time
            FROM appointments a
            JOIN students st ON a.student_id = st.student_id
            JOIN time_slots t ON a.slot_id = t.slot_id
            JOIN staff sf ON t.staff_id = sf.staff_id
            ${whereClause}
            ORDER BY t.slot_date DESC, t.start_time DESC
        `, params);
        res.json(appointments);
    } catch (error) {
        console.error('Admin appointments error:', error);
        res.status(500).json({ message: 'Unable to fetch appointments.' });
    }
};

exports.getSchedules = async (req, res) => {
    const { from, to } = req.query || {};
    if (!isValidScheduleRange(from, to)) {
        return res.status(400).json({ message: 'Select a valid date range of up to one year.' });
    }

    try {
        const [schedules] = await pool.query(`
            SELECT t.slot_id, t.staff_id,
                   CASE
                       WHEN t.schedule_id IS NOT NULL AND (
                           recurring.schedule_id IS NULL
                           OR recurring.is_active = FALSE
                           OR t.slot_date < recurring.effective_date
                           OR WEEKDAY(t.slot_date) + 1 <> recurring.day_of_week
                           OR t.start_time < recurring.start_time
                           OR t.end_time > recurring.end_time
                           OR (recurring.break_start IS NOT NULL
                               AND t.start_time < recurring.break_end
                               AND t.end_time > recurring.break_start)
                           OR su.account_status <> 'active'
                       ) THEN TRUE
                       WHEN su.account_status <> 'active' THEN TRUE
                       WHEN t.is_booked = TRUE OR EXISTS (
                           SELECT 1
                           FROM appointments active_appointment
                           WHERE active_appointment.slot_id = t.slot_id
                             AND active_appointment.status IN ('pending', 'confirmed')
                       ) THEN TRUE
                       ELSE FALSE
                   END AS is_booked,
                   DATE_FORMAT(t.slot_date, '%Y-%m-%d') AS slot_date,
                   TIME_FORMAT(t.start_time, '%H:%i') AS start_time,
                   TIME_FORMAT(t.end_time, '%H:%i') AS end_time,
                   sf.first_name AS staff_first_name, sf.last_name AS staff_last_name,
                   sf.position AS staff_position,
                   a.appointment_id, a.status, a.reason,
                   st.first_name AS student_first_name, st.last_name AS student_last_name,
                   st.student_number
            FROM time_slots t
            JOIN staff sf ON sf.staff_id = t.staff_id
            JOIN users su ON su.user_id = sf.user_id
            LEFT JOIN staff_schedules recurring ON recurring.schedule_id = t.schedule_id
            LEFT JOIN appointments a ON a.appointment_id = (
                SELECT a2.appointment_id
                FROM appointments a2
                WHERE a2.slot_id = t.slot_id
                ORDER BY
                    CASE WHEN a2.status IN ('pending', 'confirmed') THEN 0 ELSE 1 END,
                    a2.appointment_id DESC
                LIMIT 1
            )
            LEFT JOIN students st ON st.student_id = a.student_id
            WHERE t.slot_date BETWEEN ? AND ?
            ORDER BY t.slot_date, t.start_time, sf.last_name
        `, [from, to]);
        res.json(schedules);
    } catch (error) {
        console.error('Admin schedules error:', error);
        res.status(500).json({ message: 'Unable to fetch clinic schedules.' });
    }
};

exports.materializeAdminSchedules = async (req, res) => {
    const { from, to } = req.body || {};
    if (!isValidScheduleRange(from, to)) {
        return res.status(400).json({ message: 'Select a valid date range of up to one year.' });
    }
    try {
        const materialized = await materializeStaffSlotsForRange(pool, from, to);
        return res.json({ message: 'Recurring staff availability prepared.', materialized });
    } catch (error) {
        console.error('Admin schedule materialization error:', error);
        return res.status(500).json({ message: 'Unable to prepare recurring staff availability.' });
    }
};

exports.getStaff = async (req, res) => {
    const { search = '', status = 'active' } = req.query || {};
    if (typeof search !== 'string' || search.length > 100
        || !['active', 'inactive', 'all'].includes(status)) {
        return res.status(400).json({ message: 'Enter valid staff search filters.' });
    }

    const filters = [];
    const params = [];
    if (status !== 'all') {
        filters.push('u.account_status = ?');
        params.push(status);
    }
    if (search.trim()) {
        const searchTerm = `%${search.trim()}%`;
        filters.push(`(
            s.first_name LIKE ? OR s.last_name LIKE ?
            OR CONCAT(s.first_name, ' ', s.last_name) LIKE ?
            OR u.email LIKE ? OR s.contact_number LIKE ? OR s.position LIKE ?
        )`);
        params.push(searchTerm, searchTerm, searchTerm, searchTerm, searchTerm, searchTerm);
    }
    const whereClause = filters.length ? `WHERE ${filters.join(' AND ')}` : '';

    try {
        const [staff] = await pool.query(`
            SELECT s.staff_id, s.user_id, s.first_name, s.last_name,
                   s.contact_number, s.position, s.specialization, s.room_number,
                   u.email, u.account_status
            FROM staff s
            JOIN users u ON u.user_id = s.user_id
            ${whereClause}
            ORDER BY s.last_name, s.first_name
        `, params);
        res.json(staff);
    } catch (error) {
        console.error('Admin staff list error:', error);
        res.status(500).json({ message: 'Unable to fetch clinic staff.' });
    }
};

exports.updateStaff = async (req, res) => {
    const staffId = Number(req.params.id);
    const {
        email,
        firstName,
        lastName,
        contactNumber,
        position,
        specialization,
        roomNumber,
    } = req.body || {};
    const normalizedEmail = typeof email === 'string' ? email.trim().toLowerCase() : '';
    if (!Number.isSafeInteger(staffId) || staffId < 1
        || !isValidEmail(normalizedEmail)
        || !isNonEmptyText(firstName, 100)
        || !isNonEmptyText(lastName, 100)
        || !STAFF_POSITIONS.has(position)
        || (contactNumber !== undefined && contactNumber !== null && (typeof contactNumber !== 'string' || contactNumber.trim().length > 20))
        || (specialization !== undefined && specialization !== null && (typeof specialization !== 'string' || specialization.length > 150))
        || (roomNumber !== undefined && roomNumber !== null && (typeof roomNumber !== 'string' || roomNumber.length > 20))) {
        return res.status(400).json({ message: 'Enter valid staff information.' });
    }

    let connection;
    try {
        connection = await pool.getConnection();
        await connection.beginTransaction();
        const [staff] = await connection.query(
            'SELECT user_id FROM staff WHERE staff_id = ? FOR UPDATE',
            [staffId]
        );
        if (staff.length === 0) {
            await connection.rollback();
            return res.status(404).json({ message: 'Clinic staff member not found.' });
        }
        await connection.query(
            'UPDATE users SET email = ? WHERE user_id = ?',
            [normalizedEmail, staff[0].user_id]
        );
        await connection.query(`
            UPDATE staff
            SET first_name = ?, last_name = ?, contact_number = ?, position = ?,
                specialization = ?, room_number = ?
            WHERE staff_id = ?
        `, [
            firstName.trim(),
            lastName.trim(),
            contactNumber?.trim() || null,
            position,
            specialization?.trim() || null,
            roomNumber?.trim() || null,
            staffId,
        ]);
        await writeSecurityAudit(connection, {
            actorUserId: req.user.userId,
            action: 'staff.updated',
            targetType: 'staff',
            targetId: staffId,
        });
        await connection.commit();
        return res.json({ message: 'Staff information updated successfully.' });
    } catch (error) {
        if (connection) await connection.rollback();
        if (error.code === 'ER_DUP_ENTRY') {
            return res.status(409).json({ message: 'Another account already uses this email.' });
        }
        console.error('Error updating staff member:', error);
        return res.status(500).json({ message: 'Unable to update this staff member.' });
    } finally {
        if (connection) connection.release();
    }
};

exports.getStaffSchedules = async (req, res) => {
    const staffId = req.query?.staffId === undefined ? null : Number(req.query.staffId);
    if (staffId !== null && (!Number.isSafeInteger(staffId) || staffId < 1)) {
        return res.status(400).json({ message: 'Choose a valid staff member.' });
    }
    try {
        const [schedules] = await pool.query(`
            SELECT s.schedule_id, s.staff_id, s.day_of_week,
                   TIME_FORMAT(s.start_time, '%H:%i') AS start_time,
                   TIME_FORMAT(s.end_time, '%H:%i') AS end_time,
                   TIME_FORMAT(s.break_start, '%H:%i') AS break_start,
                   TIME_FORMAT(s.break_end, '%H:%i') AS break_end,
                   DATE_FORMAT(s.effective_date, '%Y-%m-%d') AS effective_date,
                   s.notes, s.is_active,
                   sf.first_name, sf.last_name, sf.position
            FROM staff_schedules s
            JOIN staff sf ON sf.staff_id = s.staff_id
            ${staffId === null ? '' : 'WHERE s.staff_id = ?'}
            ORDER BY sf.last_name, sf.first_name, s.day_of_week
        `, staffId === null ? [] : [staffId]);
        return res.json(schedules);
    } catch (error) {
        console.error('Admin staff schedules error:', error);
        return res.status(500).json({ message: 'Unable to fetch staff schedules.' });
    }
};

exports.createStaffSchedules = async (req, res) => {
    const schedule = parseStaffScheduleInput(req.body);
    if (!schedule) {
        return res.status(400).json({ message: 'Enter valid weekly schedule details and at least one working day.' });
    }

    let connection;
    try {
        connection = await pool.getConnection();
        await connection.beginTransaction();
        const [settingRows] = await connection.query(
            'SELECT setting_key, setting_value FROM clinic_settings'
        );
        const settings = Object.fromEntries(settingRows.map((row) => [row.setting_key, row.setting_value]));
        const openingTime = settings.opening_time || '08:00';
        const closingTime = settings.closing_time || '17:00';
        const duration = Number(settings.appointment_duration_minutes || 30);
        if (schedule.startTime < openingTime || schedule.endTime > closingTime
            || buildScheduleSlots({
                start_time: schedule.startTime,
                end_time: schedule.endTime,
                break_start: schedule.breakStart,
                break_end: schedule.breakEnd,
            }, { appointmentDurationMinutes: duration }).length === 0) {
            await connection.rollback();
            return res.status(409).json({
                message: `Schedules must fit clinic hours and allow at least one ${duration}-minute appointment.`,
            });
        }
        const [staff] = await connection.query(`
            SELECT sf.staff_id
            FROM staff sf
            JOIN users u ON u.user_id = sf.user_id
            WHERE sf.staff_id = ? AND u.account_status = 'active'
            FOR UPDATE
        `, [schedule.staffId]);
        if (staff.length === 0) {
            await connection.rollback();
            return res.status(404).json({ message: 'Active clinic staff member not found.' });
        }
        const [todayRows] = await connection.query(
            "SELECT DATE_FORMAT(CURRENT_DATE(), '%Y-%m-%d') AS today"
        );
        if (schedule.effectiveDate < todayRows[0].today) {
            await connection.rollback();
            return res.status(400).json({ message: 'The effective date cannot be in the past.' });
        }

        for (const workingDay of schedule.workingDays) {
            const daySchedule = { ...schedule, workingDay };
            if (await hasAppointmentOutsideSchedule(connection, daySchedule)) {
                await connection.rollback();
                return res.status(409).json({
                    message: 'This schedule would conflict with an existing appointment for the staff member.',
                });
            }
            const [existingSchedules] = await connection.query(`
                SELECT schedule_id, is_active
                FROM staff_schedules
                WHERE staff_id = ? AND day_of_week = ?
                FOR UPDATE
            `, [schedule.staffId, workingDay]);
            if (existingSchedules.length > 0 && Boolean(Number(existingSchedules[0].is_active))) {
                await connection.rollback();
                return res.status(409).json({
                    message: 'An active schedule already exists for one or more selected weekdays.',
                });
            }
            const scheduleValues = [
                schedule.startTime,
                schedule.endTime,
                schedule.breakStart,
                schedule.breakEnd,
                schedule.effectiveDate,
                schedule.notes,
            ];
            if (existingSchedules.length > 0) {
                await connection.query(`
                    UPDATE staff_schedules
                    SET start_time = ?, end_time = ?, break_start = ?, break_end = ?,
                        effective_date = ?, notes = ?, is_active = TRUE
                    WHERE schedule_id = ?
                `, [...scheduleValues, existingSchedules[0].schedule_id]);
            } else {
                await connection.query(`
                    INSERT INTO staff_schedules
                        (staff_id, day_of_week, start_time, end_time, break_start, break_end, effective_date, notes)
                    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
                `, [
                schedule.staffId,
                workingDay,
                    ...scheduleValues,
                ]);
            }
        }
        await writeSecurityAudit(connection, {
            actorUserId: req.user.userId,
            action: 'staff_schedule.created',
            targetType: 'staff',
            targetId: schedule.staffId,
            metadata: { workingDays: schedule.workingDays },
        });
        await connection.commit();
        return res.status(201).json({ message: 'Weekly staff schedule created successfully.' });
    } catch (error) {
        if (connection) await connection.rollback();
        if (error.code === 'ER_DUP_ENTRY') {
            return res.status(409).json({ message: 'A schedule already exists for one or more selected weekdays.' });
        }
        console.error('Staff schedule creation error:', error);
        return res.status(500).json({ message: 'Unable to create the weekly staff schedule.' });
    } finally {
        if (connection) connection.release();
    }
};

exports.updateStaffSchedule = async (req, res) => {
    const scheduleId = Number(req.params.id);
    const schedule = parseStaffScheduleInput(req.body, true);
    if (!Number.isSafeInteger(scheduleId) || scheduleId < 1 || !schedule) {
        return res.status(400).json({ message: 'Enter valid weekly schedule details.' });
    }

    let connection;
    try {
        connection = await pool.getConnection();
        await connection.beginTransaction();
        const [settingRows] = await connection.query(
            'SELECT setting_key, setting_value FROM clinic_settings'
        );
        const settings = Object.fromEntries(settingRows.map((row) => [row.setting_key, row.setting_value]));
        const openingTime = settings.opening_time || '08:00';
        const closingTime = settings.closing_time || '17:00';
        const duration = Number(settings.appointment_duration_minutes || 30);
        if (schedule.startTime < openingTime || schedule.endTime > closingTime
            || buildScheduleSlots({
                start_time: schedule.startTime,
                end_time: schedule.endTime,
                break_start: schedule.breakStart,
                break_end: schedule.breakEnd,
            }, { appointmentDurationMinutes: duration }).length === 0) {
            await connection.rollback();
            return res.status(409).json({
                message: `Schedules must fit clinic hours and allow at least one ${duration}-minute appointment.`,
            });
        }
        const [existingRows] = await connection.query(
            'SELECT staff_id FROM staff_schedules WHERE schedule_id = ? FOR UPDATE',
            [scheduleId]
        );
        if (existingRows.length === 0) {
            await connection.rollback();
            return res.status(404).json({ message: 'Staff schedule not found.' });
        }
        if (Number(existingRows[0].staff_id) !== schedule.staffId) {
            await connection.rollback();
            return res.status(400).json({ message: 'The selected staff member does not own this schedule.' });
        }
        const [todayRows] = await connection.query(
            "SELECT DATE_FORMAT(CURRENT_DATE(), '%Y-%m-%d') AS today"
        );
        if (schedule.effectiveDate < todayRows[0].today) {
            await connection.rollback();
            return res.status(400).json({ message: 'The effective date cannot be in the past.' });
        }
        const daySchedule = { ...schedule, workingDay: schedule.workingDays[0] };
        if (await hasAppointmentOutsideSchedule(connection, daySchedule)) {
            await connection.rollback();
            return res.status(409).json({
                message: 'This change would conflict with an existing appointment for the staff member.',
            });
        }
        await connection.query(`
            UPDATE staff_schedules
            SET day_of_week = ?, start_time = ?, end_time = ?, break_start = ?,
                break_end = ?, effective_date = ?, notes = ?, is_active = TRUE
            WHERE schedule_id = ?
        `, [
            daySchedule.workingDay,
            schedule.startTime,
            schedule.endTime,
            schedule.breakStart,
            schedule.breakEnd,
            schedule.effectiveDate,
            schedule.notes,
            scheduleId,
        ]);
        await writeSecurityAudit(connection, {
            actorUserId: req.user.userId,
            action: 'staff_schedule.updated',
            targetType: 'staff_schedule',
            targetId: scheduleId,
        });
        await connection.commit();
        return res.json({ message: 'Weekly staff schedule updated successfully.' });
    } catch (error) {
        if (connection) await connection.rollback();
        if (error.code === 'ER_DUP_ENTRY') {
            return res.status(409).json({ message: 'A schedule already exists for that weekday.' });
        }
        console.error('Staff schedule update error:', error);
        return res.status(500).json({ message: 'Unable to update the weekly staff schedule.' });
    } finally {
        if (connection) connection.release();
    }
};

exports.deleteStaffSchedule = async (req, res) => {
    const scheduleId = Number(req.params.id);
    if (!Number.isSafeInteger(scheduleId) || scheduleId < 1) {
        return res.status(400).json({ message: 'Choose a valid staff schedule.' });
    }
    let connection;
    try {
        connection = await pool.getConnection();
        await connection.beginTransaction();
        const [result] = await connection.query(
            'UPDATE staff_schedules SET is_active = FALSE WHERE schedule_id = ? AND is_active = TRUE',
            [scheduleId]
        );
        if (result.affectedRows === 0) {
            await connection.rollback();
            return res.status(404).json({ message: 'Active staff schedule not found.' });
        }
        await writeSecurityAudit(connection, {
            actorUserId: req.user.userId,
            action: 'staff_schedule.deactivated',
            targetType: 'staff_schedule',
            targetId: scheduleId,
        });
        await connection.commit();
        return res.json({ message: 'Weekly staff schedule removed from future availability.' });
    } catch (error) {
        if (connection) await connection.rollback();
        console.error('Staff schedule removal error:', error);
        return res.status(500).json({ message: 'Unable to remove the weekly staff schedule.' });
    } finally {
        if (connection) connection.release();
    }
};

exports.createSchedule = async (req, res) => {
    const { staffId, slotDate, startTime, endTime } = req.body || {};
    const parsedStaffId = Number(staffId);
    if (!Number.isSafeInteger(parsedStaffId) || parsedStaffId < 1
        || !isValidIsoDate(slotDate) || !isValidTimeRange(startTime, endTime)) {
        return res.status(400).json({ message: 'Enter a valid staff member, date, and time range.' });
    }

    let connection;
    try {
        connection = await pool.getConnection();
        await connection.beginTransaction();
        const [settingsRows] = await connection.query(
            'SELECT setting_key, setting_value FROM clinic_settings'
        );
        const settings = Object.fromEntries(settingsRows.map((row) => [row.setting_key, row.setting_value]));
        const openingTime = settings.opening_time || '08:00';
        const closingTime = settings.closing_time || '17:00';
        const durationMinutes = Number(settings.appointment_duration_minutes || 30);
        const toMinutes = (value) => {
            const [hours, minutes] = String(value).slice(0, 5).split(':').map(Number);
            return hours * 60 + minutes;
        };
        if (startTime < openingTime || endTime > closingTime
            || toMinutes(endTime) - toMinutes(startTime) !== durationMinutes) {
            await connection.rollback();
            return res.status(409).json({
                message: `Schedules must fit clinic hours and use the configured ${durationMinutes}-minute duration.`,
            });
        }
        const [staff] = await connection.query(`
            SELECT sf.staff_id
            FROM staff sf
            JOIN users u ON u.user_id = sf.user_id
            WHERE sf.staff_id = ? AND u.account_status = 'active'
            FOR UPDATE
        `,
            [parsedStaffId]
        );
        if (staff.length === 0) {
            await connection.rollback();
            return res.status(404).json({ message: 'Clinic staff member not found.' });
        }

        const [futureDate] = await connection.query(
            'SELECT (? > CURRENT_DATE() OR (? = CURRENT_DATE() AND ? > CURRENT_TIME())) AS is_future',
            [slotDate, slotDate, startTime]
        );
        if (!futureDate[0].is_future) {
            await connection.rollback();
            return res.status(400).json({ message: 'Schedules must be created for a future date and time.' });
        }

        const [assignedSchedules] = await connection.query(`
            SELECT start_time, end_time, break_start, break_end
            FROM staff_schedules
            WHERE staff_id = ? AND is_active = TRUE
              AND effective_date <= ?
              AND day_of_week = WEEKDAY(?) + 1
            LIMIT 1
            FOR UPDATE
        `, [parsedStaffId, slotDate, slotDate]);
        if (assignedSchedules.length > 0) {
            const assigned = assignedSchedules[0];
            const overlapsBreak = assigned.break_start !== null
                && startTime < assigned.break_end
                && endTime > assigned.break_start;
            if (startTime < assigned.start_time || endTime > assigned.end_time || overlapsBreak) {
                await connection.rollback();
                return res.status(409).json({
                    message: "This time is outside the staff member's assigned weekly schedule.",
                });
            }
        }

        const [overlaps] = await connection.query(`
            SELECT slot_id FROM time_slots
            WHERE staff_id = ? AND slot_date = ?
              AND start_time < ? AND end_time > ?
            LIMIT 1
            FOR UPDATE
        `, [parsedStaffId, slotDate, endTime, startTime]);
        if (overlaps.length > 0) {
            await connection.rollback();
            return res.status(409).json({ message: 'This schedule conflicts with an existing time slot.' });
        }

        const [result] = await connection.query(
            'INSERT INTO time_slots (staff_id, slot_date, start_time, end_time) VALUES (?, ?, ?, ?)',
            [parsedStaffId, slotDate, startTime, endTime]
        );
        await connection.commit();
        return res.status(201).json({ message: 'Schedule created successfully.', slotId: result.insertId });
    } catch (error) {
        if (connection) await connection.rollback();
        if (error.code === 'ER_DUP_ENTRY') {
            return res.status(409).json({ message: 'This schedule already exists for the selected staff member.' });
        }
        console.error('Admin schedule creation error:', error);
        return res.status(500).json({ message: 'Unable to create this schedule.' });
    } finally {
        if (connection) connection.release();
    }
};

exports.updateAppointmentStatus = async (req, res) => {
    const appointmentId = Number(req.params.id);
    const { status, remarks } = req.body || {};
    if (!Number.isSafeInteger(appointmentId) || appointmentId < 1
        || !APPOINTMENT_STATUSES.has(status)) {
        return res.status(400).json({ message: 'Choose a valid appointment and status.' });
    }
    if ((status === 'rejected' && !isNonEmptyText(remarks, 1000))
        || (remarks !== undefined && !isValidMedicalText(remarks, 1000))) {
        return res.status(400).json({
            message: status === 'rejected'
                ? 'Enter a rejection reason of 1 to 1000 characters.'
                : 'Remarks must be text of no more than 1000 characters.',
        });
    }

    let connection;
    try {
        connection = await pool.getConnection();
        await connection.beginTransaction();
        const [appointments] = await connection.query(`
            SELECT a.status, a.slot_id, a.student_id,
                   t.staff_id, t.schedule_id,
                   st.user_id AS student_user_id,
                   DATE_FORMAT(t.slot_date, '%Y-%m-%d') AS slot_date,
                   TIME_FORMAT(t.start_time, '%H:%i:%s') AS start_time,
                   TIME_FORMAT(t.end_time, '%H:%i:%s') AS end_time
            FROM appointments a
            JOIN students st ON a.student_id = st.student_id
            JOIN time_slots t ON t.slot_id = a.slot_id
            WHERE a.appointment_id = ?
            FOR UPDATE
        `, [appointmentId]);
        if (appointments.length === 0) {
            await connection.rollback();
            return res.status(404).json({ message: 'Appointment not found.' });
        }
        const appointment = appointments[0];
        if (!canTransitionAppointmentStatus(appointment.status, status)) {
            await connection.rollback();
            return res.status(409).json({ message: 'This appointment cannot be moved to the selected status.' });
        }
        const [timeState] = await connection.query(
            `SELECT
                (? > CURRENT_DATE() OR (? = CURRENT_DATE() AND ? > CURRENT_TIME())) AS is_future,
                (? < CURRENT_DATE() OR (? = CURRENT_DATE() AND ? <= CURRENT_TIME())) AS has_passed`,
            [
                appointment.slot_date, appointment.slot_date, appointment.start_time,
                appointment.slot_date, appointment.slot_date, appointment.end_time,
            ]
        );
        if (status === 'confirmed' && !timeState[0].is_future) {
            await connection.rollback();
            return res.status(409).json({ message: 'Past appointments cannot be approved.' });
        }
        if (status === 'completed' && !timeState[0].has_passed) {
            await connection.rollback();
            return res.status(409).json({ message: 'An appointment can only be completed after its scheduled time.' });
        }

        if (status === 'confirmed') {
            await connection.query(
                'SELECT student_id FROM students WHERE student_id = ? FOR UPDATE',
                [appointment.student_id]
            );
            const [staff] = await connection.query(`
                SELECT sf.staff_id
                FROM staff sf
                JOIN users u ON u.user_id = sf.user_id
                WHERE sf.staff_id = ? AND u.account_status = 'active'
                FOR UPDATE
            `, [appointment.staff_id]);
            if (staff.length === 0 || !(await isScheduleSlotValid(connection, {
                schedule_id: appointment.schedule_id,
                slot_date: appointment.slot_date,
                start_time: appointment.start_time,
                end_time: appointment.end_time,
            }))) {
                await connection.rollback();
                return res.status(409).json({ message: 'This staff member is unavailable for the selected schedule.' });
            }
            await connection.query(
                'SELECT slot_id FROM time_slots WHERE slot_id = ? FOR UPDATE',
                [appointment.slot_id]
            );
            const [slotConflicts] = await connection.query(`
                SELECT appointment_id
                FROM appointments
                WHERE slot_id = ?
                  AND appointment_id <> ?
                  AND status IN ('pending', 'confirmed')
                LIMIT 1
                FOR UPDATE
            `, [appointment.slot_id, appointmentId]);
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
                appointment.student_id,
                appointmentId,
                appointment.slot_date,
                appointment.end_time,
                appointment.start_time,
            ]);
            const [staffConflicts] = await connection.query(`
                SELECT a.appointment_id
                FROM appointments a
                JOIN time_slots occupied_slot ON occupied_slot.slot_id = a.slot_id
                WHERE occupied_slot.staff_id = ?
                  AND occupied_slot.slot_date = ?
                  AND a.appointment_id <> ?
                  AND a.status IN ('pending', 'confirmed')
                  AND occupied_slot.start_time < ?
                  AND occupied_slot.end_time > ?
                LIMIT 1
                FOR UPDATE
            `, [
                appointment.staff_id,
                appointment.slot_date,
                appointmentId,
                appointment.end_time,
                appointment.start_time,
            ]);
            if (slotConflicts.length > 0 || studentConflicts.length > 0 || staffConflicts.length > 0) {
                await connection.rollback();
                return res.status(409).json({ message: 'This approval would conflict with another active appointment.' });
            }
        }

        if (status === 'rejected') {
            await connection.query(
                'UPDATE appointments SET status = ?, admin_remarks = ? WHERE appointment_id = ?',
                [status, remarks.trim(), appointmentId]
            );
        } else {
            await connection.query(
                'UPDATE appointments SET status = ? WHERE appointment_id = ?',
                [status, appointmentId]
            );
        }
        await syncAppointmentReminder(connection, appointmentId);
        const [historyResult] = await connection.query(`
            INSERT INTO appointment_history
                (appointment_id, action, previous_status, new_status, previous_slot_id, new_slot_id, changed_by)
            VALUES (?, 'status_changed', ?, ?, ?, ?, ?)
        `, [appointmentId, appointment.status, status, appointment.slot_id, appointment.slot_id, req.user.userId]);
        if (status === 'rejected' || status === 'cancelled') {
            await connection.query(
                `UPDATE time_slots
                 SET is_booked = FALSE
                 WHERE slot_id = ? AND slot_date >= CURRENT_DATE()
                   AND NOT EXISTS (
                       SELECT 1 FROM appointments
                       WHERE slot_id = ? AND status IN ('pending', 'confirmed')
                   )`,
                [appointment.slot_id, appointment.slot_id]
            );
        }
        const rejectionReason = status === 'rejected' ? ` Reason: ${remarks.trim()}` : '';
        const notifications = {
            confirmed: {
                type: NOTIFICATION_TYPES.APPOINTMENT_APPROVED,
                message: 'Your appointment has been approved by the clinic.',
            },
            rejected: {
                type: NOTIFICATION_TYPES.APPOINTMENT_REJECTED,
                message: `Your appointment was declined by the clinic.${rejectionReason}`,
            },
            cancelled: {
                type: NOTIFICATION_TYPES.APPOINTMENT_CANCELLED,
                message: 'Your appointment has been cancelled by the clinic.',
            },
            completed: {
                type: NOTIFICATION_TYPES.APPOINTMENT_COMPLETED,
                message: 'Your appointment has been marked as completed.',
            },
        };
        const notification = notifications[status];
        await createNotification(connection, {
            userId: appointment.student_user_id,
            appointmentId,
            type: notification.type,
            message: notification.message,
            dedupeKey: `appointment:${appointmentId}:history:${historyResult.insertId}:user:${appointment.student_user_id}`,
        });
        await connection.commit();
        res.json({ message: 'Appointment status updated.' });
    } catch (error) {
        if (connection) await connection.rollback();
        console.error('Admin appointment update error:', error);
        res.status(500).json({ message: 'Unable to update this appointment.' });
    } finally {
        if (connection) connection.release();
    }
};

exports.rescheduleAppointment = async (req, res) => {
    const appointmentId = Number(req.params.id);
    const newSlotId = Number(req.body?.slotId);
    if (!Number.isSafeInteger(appointmentId) || appointmentId < 1
        || !Number.isSafeInteger(newSlotId) || newSlotId < 1) {
        return res.status(400).json({ message: 'Choose a valid appointment and available schedule.' });
    }

    let connection;
    try {
        connection = await pool.getConnection();
        await connection.beginTransaction();
        const [appointments] = await connection.query(`
            SELECT a.status, a.student_id, a.slot_id, st.user_id AS student_user_id
            FROM appointments a
            JOIN students st ON st.student_id = a.student_id
            WHERE a.appointment_id = ?
            FOR UPDATE
        `, [appointmentId]);
        if (appointments.length === 0) {
            await connection.rollback();
            return res.status(404).json({ message: 'Appointment not found.' });
        }

        const appointment = appointments[0];
        if (!['pending', 'confirmed'].includes(appointment.status)) {
            await connection.rollback();
            return res.status(409).json({ message: 'Only active appointments can be rescheduled.' });
        }
        if (Number(appointment.slot_id) === newSlotId) {
            await connection.rollback();
            return res.status(400).json({ message: 'Choose a different schedule.' });
        }
        await connection.query(
            'SELECT student_id FROM students WHERE student_id = ? FOR UPDATE',
            [appointment.student_id]
        );

        const [slots] = await connection.query(`
            SELECT slot_id, staff_id, schedule_id, is_booked, slot_date, start_time, end_time,
                   (slot_date > CURRENT_DATE() OR (slot_date = CURRENT_DATE() AND start_time > CURRENT_TIME())) AS is_future
            FROM time_slots
            WHERE slot_id = ?
            FOR UPDATE
        `, [newSlotId]);
        if (slots.length === 0) {
            await connection.rollback();
            return res.status(404).json({ message: 'Selected schedule was not found.' });
        }
        const [activeAppointments] = await connection.query(`
            SELECT appointment_id FROM appointments
            WHERE slot_id = ? AND status IN ('pending', 'confirmed')
            LIMIT 1
            FOR UPDATE
        `, [newSlotId]);
        if (slots[0].is_booked || !slots[0].is_future || activeAppointments.length > 0) {
            await connection.rollback();
            return res.status(409).json({ message: 'Selected schedule is no longer available.' });
        }
        const [staff] = await connection.query(`
            SELECT sf.staff_id
            FROM staff sf
            JOIN users u ON u.user_id = sf.user_id
            WHERE sf.staff_id = ? AND u.account_status = 'active'
            FOR UPDATE
        `, [slots[0].staff_id]);
        if (staff.length === 0 || !(await isScheduleSlotValid(connection, slots[0]))) {
            await connection.rollback();
            return res.status(409).json({ message: 'Selected staff member is unavailable for that time.' });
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
            appointment.student_id,
            appointmentId,
            slots[0].slot_date,
            slots[0].end_time,
            slots[0].start_time,
        ]);
        if (studentConflicts.length > 0) {
            await connection.rollback();
            return res.status(409).json({ message: 'This reschedule would conflict with another active appointment.' });
        }
        const [staffConflicts] = await connection.query(`
            SELECT a.appointment_id
            FROM appointments a
            JOIN time_slots occupied_slot ON occupied_slot.slot_id = a.slot_id
            WHERE occupied_slot.staff_id = ?
              AND occupied_slot.slot_date = ?
              AND a.appointment_id <> ?
              AND a.status IN ('pending', 'confirmed')
              AND occupied_slot.start_time < ?
              AND occupied_slot.end_time > ?
            LIMIT 1
            FOR UPDATE
        `, [
            slots[0].staff_id,
            slots[0].slot_date,
            appointmentId,
            slots[0].end_time,
            slots[0].start_time,
        ]);
        if (staffConflicts.length > 0) {
            await connection.rollback();
            return res.status(409).json({ message: 'This reschedule would conflict with another staff appointment.' });
        }

        await connection.query(
            'UPDATE time_slots SET is_booked = TRUE WHERE slot_id = ? AND is_booked = FALSE',
            [newSlotId]
        );
        await connection.query(
            'UPDATE appointments SET slot_id = ? WHERE appointment_id = ?',
            [newSlotId, appointmentId]
        );
        await syncAppointmentReminder(connection, appointmentId);
        await connection.query(`
            UPDATE time_slots
            SET is_booked = FALSE
            WHERE slot_id = ? AND slot_date >= CURRENT_DATE()
              AND NOT EXISTS (
                  SELECT 1 FROM appointments
                  WHERE slot_id = ? AND status IN ('pending', 'confirmed')
              )
        `, [appointment.slot_id, appointment.slot_id]);
        const [historyResult] = await connection.query(`
            INSERT INTO appointment_history
                (appointment_id, action, previous_status, new_status, previous_slot_id, new_slot_id, changed_by)
            VALUES (?, 'rescheduled', ?, ?, ?, ?, ?)
        `, [
            appointmentId,
            appointment.status,
            appointment.status,
            appointment.slot_id,
            newSlotId,
            req.user.userId,
        ]);
        await createNotification(connection, {
            userId: appointment.student_user_id,
            appointmentId,
            type: NOTIFICATION_TYPES.APPOINTMENT_RESCHEDULED,
            message: 'Your appointment has been rescheduled by the clinic.',
            dedupeKey: `appointment:${appointmentId}:history:${historyResult.insertId}:user:${appointment.student_user_id}`,
        });

        await connection.commit();
        return res.json({ message: 'Appointment rescheduled successfully.' });
    } catch (error) {
        if (connection) await connection.rollback();
        console.error('Admin appointment reschedule error:', error);
        return res.status(500).json({ message: 'Unable to reschedule this appointment.' });
    } finally {
        if (connection) connection.release();
    }
};

exports.getSettings = async (req, res) => {
    try {
        const [rows] = await pool.query(
            'SELECT setting_key, setting_value FROM clinic_settings'
        );
        const settings = Object.fromEntries(rows.map((row) => [row.setting_key, row.setting_value]));
        return res.json({
            openingTime: settings.opening_time || '08:00',
            closingTime: settings.closing_time || '17:00',
            appointmentDurationMinutes: Number(settings.appointment_duration_minutes || 30),
            maxDailyAppointments: Number(settings.max_daily_appointments || 50),
        });
    } catch (error) {
        console.error('Clinic settings fetch error:', error);
        return res.status(500).json({ message: 'Unable to fetch clinic settings.' });
    }
};

exports.updateSettings = async (req, res) => {
    const { openingTime, closingTime, appointmentDurationMinutes, maxDailyAppointments } = req.body || {};
    const TIME_PATTERN = /^([01]\d|2[0-3]):[0-5]\d$/;
    const duration = Number(appointmentDurationMinutes);
    const dailyLimit = Number(maxDailyAppointments);
    if (!TIME_PATTERN.test(openingTime || '') || !TIME_PATTERN.test(closingTime || '')
        || openingTime >= closingTime
        || !Number.isInteger(duration) || duration < 5 || duration > 240
        || !Number.isInteger(dailyLimit) || dailyLimit < 1 || dailyLimit > 500) {
        return res.status(400).json({
            message: 'Choose valid opening/closing hours, a 5–240 minute duration, and a daily limit from 1 to 500.',
        });
    }

    const values = {
        opening_time: openingTime,
        closing_time: closingTime,
        appointment_duration_minutes: String(duration),
        max_daily_appointments: String(dailyLimit),
    };
    let connection;
    try {
        connection = await pool.getConnection();
        await connection.beginTransaction();
        for (const [settingKey, settingValue] of Object.entries(values)) {
            await connection.query(`
                INSERT INTO clinic_settings (setting_key, setting_value, updated_by)
                VALUES (?, ?, ?)
                ON DUPLICATE KEY UPDATE setting_value = VALUES(setting_value), updated_by = VALUES(updated_by)
            `, [settingKey, settingValue, req.user.userId]);
        }
        await writeSecurityAudit(connection, {
            actorUserId: req.user.userId,
            action: 'clinic.settings_updated',
            targetType: 'clinic_settings',
            targetId: null,
            metadata: { changedSettings: Object.keys(values) },
        });
        await connection.commit();
        return res.json({ message: 'Clinic appointment settings updated.' });
    } catch (error) {
        if (connection) await connection.rollback();
        console.error('Clinic settings update error:', error);
        return res.status(500).json({ message: 'Unable to update clinic settings.' });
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
                   TIME_FORMAT(ts.end_time, '%H:%i') AS requested_end_time,
                   sf.first_name AS staff_first_name, sf.last_name AS staff_last_name,
                   st.first_name AS student_first_name, st.last_name AS student_last_name,
                   st.student_number
            FROM reschedule_requests rr
            JOIN appointments a ON a.appointment_id = rr.appointment_id
            JOIN students st ON st.student_id = a.student_id
            JOIN time_slots ts ON ts.slot_id = rr.requested_slot_id
            JOIN staff sf ON sf.staff_id = ts.staff_id
            ORDER BY rr.created_at DESC
        `);
        return res.json(requests);
    } catch (error) {
        console.error('Reschedule request fetch error:', error);
        return res.status(500).json({ message: 'Unable to fetch reschedule requests.' });
    }
};

exports.reviewRescheduleRequest = async (req, res) => {
    const requestId = Number(req.params.id);
    const decision = req.body?.status;
    if (!Number.isSafeInteger(requestId) || requestId < 1
        || !['approved', 'rejected'].includes(decision)) {
        return res.status(400).json({ message: 'Choose a valid request and review decision.' });
    }

    let connection;
    try {
        connection = await pool.getConnection();
        await connection.beginTransaction();
        const [requests] = await connection.query(`
            SELECT rr.request_id, rr.appointment_id, rr.requested_slot_id, rr.status,
                   a.status AS appointment_status, a.slot_id AS previous_slot_id,
                   a.student_id, st.user_id AS student_user_id
            FROM reschedule_requests rr
            JOIN appointments a ON a.appointment_id = rr.appointment_id
            JOIN students st ON st.student_id = a.student_id
            WHERE rr.request_id = ?
            FOR UPDATE
        `, [requestId]);
        if (requests.length === 0) {
            await connection.rollback();
            return res.status(404).json({ message: 'Reschedule request not found.' });
        }
        const request = requests[0];
        if (request.status !== 'pending') {
            await connection.rollback();
            return res.status(409).json({ message: 'This reschedule request has already been reviewed.' });
        }
        if (!['pending', 'confirmed'].includes(request.appointment_status)) {
            await connection.rollback();
            return res.status(409).json({ message: 'The appointment is no longer active.' });
        }

        if (decision === 'approved') {
            await connection.query(
                'SELECT student_id FROM students WHERE student_id = ? FOR UPDATE',
                [request.student_id]
            );
            const [slots] = await connection.query(`
                SELECT slot_id, staff_id, schedule_id, is_booked, slot_date, start_time, end_time,
                       (slot_date > CURRENT_DATE() OR (slot_date = CURRENT_DATE() AND start_time > CURRENT_TIME())) AS is_future
                FROM time_slots
                WHERE slot_id = ?
                FOR UPDATE
            `, [request.requested_slot_id]);
            const [active] = await connection.query(`
                SELECT appointment_id FROM appointments
                WHERE slot_id = ? AND status IN ('pending', 'confirmed')
                LIMIT 1
                FOR UPDATE
            `, [request.requested_slot_id]);
            if (slots.length === 0 || !slots[0].is_future || slots[0].is_booked || active.length > 0) {
                await connection.rollback();
                return res.status(409).json({ message: 'The requested schedule is no longer available.' });
            }
            const [staff] = await connection.query(`
                SELECT sf.staff_id
                FROM staff sf
                JOIN users u ON u.user_id = sf.user_id
                WHERE sf.staff_id = ? AND u.account_status = 'active'
                FOR UPDATE
            `, [slots[0].staff_id]);
            if (staff.length === 0 || !(await isScheduleSlotValid(connection, slots[0]))) {
                await connection.rollback();
                return res.status(409).json({ message: 'The requested staff member is unavailable for that time.' });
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
                request.student_id,
                request.appointment_id,
                slots[0].slot_date,
                slots[0].end_time,
                slots[0].start_time,
            ]);
            if (studentConflicts.length > 0) {
                await connection.rollback();
                return res.status(409).json({ message: 'The requested schedule conflicts with another active appointment.' });
            }
            const [staffConflicts] = await connection.query(`
                SELECT a.appointment_id
                FROM appointments a
                JOIN time_slots occupied_slot ON occupied_slot.slot_id = a.slot_id
                WHERE occupied_slot.staff_id = ?
                  AND occupied_slot.slot_date = ?
                  AND a.appointment_id <> ?
                  AND a.status IN ('pending', 'confirmed')
                  AND occupied_slot.start_time < ?
                  AND occupied_slot.end_time > ?
                LIMIT 1
                FOR UPDATE
            `, [
                slots[0].staff_id,
                slots[0].slot_date,
                request.appointment_id,
                slots[0].end_time,
                slots[0].start_time,
            ]);
            if (staffConflicts.length > 0) {
                await connection.rollback();
                return res.status(409).json({ message: 'The requested schedule conflicts with another staff appointment.' });
            }
            await connection.query(
                'UPDATE time_slots SET is_booked = TRUE WHERE slot_id = ?',
                [request.requested_slot_id]
            );
            await connection.query(
                'UPDATE appointments SET slot_id = ? WHERE appointment_id = ?',
                [request.requested_slot_id, request.appointment_id]
            );
            await syncAppointmentReminder(connection, request.appointment_id);
            await connection.query(`
                UPDATE time_slots
                SET is_booked = FALSE
                WHERE slot_id = ? AND NOT EXISTS (
                    SELECT 1 FROM appointments
                    WHERE slot_id = ? AND status IN ('pending', 'confirmed')
                )
            `, [request.previous_slot_id, request.previous_slot_id]);
            await connection.query(`
                INSERT INTO appointment_history
                    (appointment_id, action, previous_status, new_status, previous_slot_id, new_slot_id, changed_by)
                VALUES (?, 'rescheduled', ?, ?, ?, ?, ?)
            `, [
                request.appointment_id,
                request.appointment_status,
                request.appointment_status,
                request.previous_slot_id,
                request.requested_slot_id,
                req.user.userId,
            ]);
        }

        await connection.query(
            'UPDATE reschedule_requests SET status = ?, reviewed_by = ?, reviewed_at = CURRENT_TIMESTAMP WHERE request_id = ?',
            [decision, req.user.userId, requestId]
        );
        await createNotification(connection, {
            userId: request.student_user_id,
            appointmentId: request.appointment_id,
            type: decision === 'approved'
                ? NOTIFICATION_TYPES.APPOINTMENT_RESCHEDULED
                : NOTIFICATION_TYPES.APPOINTMENT_RESCHEDULE_REJECTED,
            message: decision === 'approved'
                ? 'Your reschedule request was approved.'
                : 'Your reschedule request was rejected.',
            dedupeKey: `appointment:${request.appointment_id}:reschedule-request:${requestId}:decision:${decision}:user:${request.student_user_id}`,
        });
        await connection.commit();
        return res.json({ message: decision === 'approved' ? 'Reschedule request approved.' : 'Reschedule request rejected.' });
    } catch (error) {
        if (connection) await connection.rollback();
        console.error('Reschedule request review error:', error);
        return res.status(500).json({ message: 'Unable to review this reschedule request.' });
    } finally {
        if (connection) connection.release();
    }
};

exports.getAppointmentHistory = async (req, res) => {
    const appointmentId = Number(req.params.id);
    if (!Number.isSafeInteger(appointmentId) || appointmentId < 1) {
        return res.status(400).json({ message: 'A valid appointment id is required.' });
    }

    try {
        const [history] = await pool.query(`
            SELECT h.history_id, h.action, h.previous_status, h.new_status, h.created_at,
                   DATE_FORMAT(old_slot.slot_date, '%Y-%m-%d') AS previous_date,
                   TIME_FORMAT(old_slot.start_time, '%H:%i') AS previous_start_time,
                   TIME_FORMAT(old_slot.end_time, '%H:%i') AS previous_end_time,
                   DATE_FORMAT(new_slot.slot_date, '%Y-%m-%d') AS new_date,
                   TIME_FORMAT(new_slot.start_time, '%H:%i') AS new_start_time,
                   TIME_FORMAT(new_slot.end_time, '%H:%i') AS new_end_time
            FROM appointment_history h
            LEFT JOIN time_slots old_slot ON old_slot.slot_id = h.previous_slot_id
            LEFT JOIN time_slots new_slot ON new_slot.slot_id = h.new_slot_id
            WHERE h.appointment_id = ?
            ORDER BY h.created_at DESC, h.history_id DESC
        `, [appointmentId]);
        res.json(history);
    } catch (error) {
        console.error('Admin appointment history error:', error);
        res.status(500).json({ message: 'Unable to fetch appointment history.' });
    }
};

exports.listStudents = async (req, res) => {
    const page = Math.max(1, Number.parseInt(req.query.page || '1', 10) || 1);
    const limit = Math.min(50, Math.max(1, Number.parseInt(req.query.limit || '10', 10) || 10));
    const offset = (page - 1) * limit;
    const search = typeof req.query.search === 'string' ? req.query.search.trim().slice(0, 100) : '';
    const status = req.query.status || 'all';
    const sort = ['student_number', 'first_name', 'last_name', 'created_at'].includes(req.query.sort)
        ? req.query.sort
        : 'created_at';
    const order = String(req.query.order).toLowerCase() === 'asc' ? 'ASC' : 'DESC';
    if (!['all', 'active', 'inactive'].includes(status)) {
        return res.status(400).json({ message: 'Choose a valid account status filter.' });
    }

    const filters = ["u.role = 'student'"];
    const params = [];
    if (search) {
        filters.push('(s.student_number LIKE ? OR s.first_name LIKE ? OR s.last_name LIKE ? OR u.email LIKE ?)');
        const term = `%${search}%`;
        params.push(term, term, term, term);
    }
    if (status !== 'all') {
        filters.push('u.account_status = ?');
        params.push(status);
    }
    const sortColumn = {
        student_number: 's.student_number',
        first_name: 's.first_name',
        last_name: 's.last_name',
        created_at: 'u.created_at',
    }[sort];

    try {
        const [[countRow]] = await pool.query(`
            SELECT COUNT(*) AS total
            FROM students s
            JOIN users u ON u.user_id = s.user_id
            WHERE ${filters.join(' AND ')}
        `, params);
        const [rows] = await pool.query(`
            SELECT s.student_id, s.user_id, s.student_number, s.first_name, s.last_name,
                   s.dob, s.contact_number, u.email, u.profile_picture_url,
                   u.account_status, u.created_at
            FROM students s
            JOIN users u ON u.user_id = s.user_id
            WHERE ${filters.join(' AND ')}
            ORDER BY ${sortColumn} ${order}
            LIMIT ? OFFSET ?
        `, [...params, limit, offset]);
        const total = Number(countRow.total);
        return res.json({
            students: rows,
            pagination: {
                page,
                limit,
                total,
                totalPages: Math.ceil(total / limit),
            },
        });
    } catch (error) {
        console.error('Student account list error:', error);
        return res.status(500).json({ message: 'Unable to fetch student accounts.' });
    }
};

exports.createStudent = async (req, res) => {
    const { email, password, firstName, lastName, dob, studentNumber, contactNumber } = req.body || {};
    const normalizedEmail = typeof email === 'string' ? email.trim().toLowerCase() : '';
    if (!isValidEmail(normalizedEmail)
        || !isValidPassword(password)
        || !isNonEmptyText(firstName, 100)
        || !isNonEmptyText(lastName, 100)
        || !isValidIsoDate(dob)
        || dob >= new Date().toISOString().slice(0, 10)
        || !isValidStudentNumber(studentNumber)
        || (contactNumber !== undefined && contactNumber !== null
            && (typeof contactNumber !== 'string'
                || contactNumber.trim().length < 7
                || contactNumber.trim().length > 20
                || !/^[0-9+(). -]+$/.test(contactNumber.trim())))) {
        return res.status(400).json({
            message: 'Enter valid student details, a valid student number, and a strong password.',
        });
    }

    let connection;
    try {
        connection = await pool.getConnection();
        await connection.beginTransaction();
        const passwordHash = await bcrypt.hash(password, 12);
        const [existing] = await connection.query(
            'SELECT user_id FROM users WHERE email = ? LIMIT 1',
            [normalizedEmail]
        );
        if (existing.length > 0) {
            await connection.rollback();
            return res.status(409).json({ message: 'A user with this email already exists.' });
        }
        const [existingNumber] = await connection.query(
            'SELECT student_id FROM students WHERE student_number = ? LIMIT 1',
            [studentNumber.trim()]
        );
        if (existingNumber.length > 0) {
            await connection.rollback();
            return res.status(409).json({ message: 'This student number is already in use.' });
        }
        const [userResult] = await connection.query(
            "INSERT INTO users (email, password_hash, role, account_status) VALUES (?, ?, 'student', 'active')",
            [normalizedEmail, passwordHash]
        );
        const [studentResult] = await connection.query(
            'INSERT INTO students (user_id, student_number, first_name, last_name, dob, contact_number) VALUES (?, ?, ?, ?, ?, ?)',
            [userResult.insertId, studentNumber.trim(), firstName.trim(), lastName.trim(), dob, contactNumber?.trim() || null]
        );
        await writeSecurityAudit(connection, {
            actorUserId: req.user.userId,
            action: 'student.created',
            targetType: 'student',
            targetId: studentResult.insertId,
        });
        await connection.commit();
        return res.status(201).json({ message: 'Student account created successfully.' });
    } catch (error) {
        if (connection) await connection.rollback();
        if (error.code === 'ER_DUP_ENTRY') {
            return res.status(409).json({ message: 'Email or student number is already in use.' });
        }
        console.error('Create student account error:', error);
        return res.status(500).json({ message: 'Unable to create the student account.' });
    } finally {
        if (connection) connection.release();
    }
};

exports.updateStudent = async (req, res) => {
    const studentId = Number(req.params.id);
    const { firstName, lastName, dob, studentNumber, contactNumber } = req.body || {};
    if (!Number.isSafeInteger(studentId) || studentId < 1
        || !isNonEmptyText(firstName, 100)
        || !isNonEmptyText(lastName, 100)
        || !isValidIsoDate(dob)
        || dob >= new Date().toISOString().slice(0, 10)
        || !isValidStudentNumber(studentNumber)
        || (contactNumber !== undefined && contactNumber !== null
            && (typeof contactNumber !== 'string'
                || contactNumber.trim().length < 7
                || contactNumber.trim().length > 20
                || !/^[0-9+(). -]+$/.test(contactNumber.trim())))) {
        return res.status(400).json({ message: 'Enter valid student profile details.' });
    }

    let connection;
    try {
        connection = await pool.getConnection();
        await connection.beginTransaction();
        const [students] = await connection.query(
            'SELECT student_id, user_id FROM students WHERE student_id = ? FOR UPDATE',
            [studentId]
        );
        if (students.length === 0) {
            await connection.rollback();
            return res.status(404).json({ message: 'Student account not found.' });
        }
        const [duplicates] = await connection.query(
            'SELECT student_id FROM students WHERE student_number = ? AND student_id <> ? LIMIT 1',
            [studentNumber.trim(), studentId]
        );
        if (duplicates.length > 0) {
            await connection.rollback();
            return res.status(409).json({ message: 'This student number is already in use.' });
        }
        await connection.query(`
            UPDATE students
            SET first_name = ?, last_name = ?, dob = ?, student_number = ?, contact_number = ?
            WHERE student_id = ?
        `, [
            firstName.trim(),
            lastName.trim(),
            dob,
            studentNumber.trim(),
            contactNumber?.trim() || null,
            studentId,
        ]);
        await writeSecurityAudit(connection, {
            actorUserId: req.user.userId,
            action: 'student.profile_updated',
            targetType: 'student',
            targetId: studentId,
        });
        await connection.commit();
        return res.json({ message: 'Student account updated successfully.' });
    } catch (error) {
        if (connection) await connection.rollback();
        if (error.code === 'ER_DUP_ENTRY') {
            return res.status(409).json({ message: 'This student number is already in use.' });
        }
        console.error('Update student account error:', error);
        return res.status(500).json({ message: 'Unable to update the student account.' });
    } finally {
        if (connection) connection.release();
    }
};

exports.setStudentStatus = async (req, res) => {
    const studentId = Number(req.params.id);
    const status = req.body?.status;
    if (!Number.isSafeInteger(studentId) || studentId < 1
        || !['active', 'inactive'].includes(status)) {
        return res.status(400).json({ message: 'Choose a valid student account status.' });
    }
    let connection;
    try {
        connection = await pool.getConnection();
        await connection.beginTransaction();
        const [students] = await connection.query(
            'SELECT user_id FROM students WHERE student_id = ? FOR UPDATE',
            [studentId]
        );
        if (students.length === 0) {
            await connection.rollback();
            return res.status(404).json({ message: 'Student account not found.' });
        }
        await connection.query(
            'UPDATE users SET account_status = ? WHERE user_id = ?',
            [status, students[0].user_id]
        );
        await writeSecurityAudit(connection, {
            actorUserId: req.user.userId,
            action: 'student.status_changed',
            targetType: 'student',
            targetId: studentId,
            metadata: { status },
        });
        await connection.commit();
        return res.json({
            message: status === 'active' ? 'Student account activated.' : 'Student account deactivated.',
        });
    } catch (error) {
        if (connection) await connection.rollback();
        console.error('Update student status error:', error);
        return res.status(500).json({ message: 'Unable to update student account status.' });
    } finally {
        if (connection) connection.release();
    }
};

exports.listAccounts = async (req, res) => {
    const page = Math.max(1, Number.parseInt(req.query.page || '1', 10) || 1);
    const limit = Math.min(50, Math.max(1, Number.parseInt(req.query.limit || '10', 10) || 10));
    const offset = (page - 1) * limit;
    const search = typeof req.query.search === 'string' ? req.query.search.trim().slice(0, 100) : '';
    const role = req.query.role || 'all';
    const status = req.query.status || 'all';
    const sort = ['email', 'role', 'created_at'].includes(req.query.sort) ? req.query.sort : 'created_at';
    const order = String(req.query.order).toLowerCase() === 'asc' ? 'ASC' : 'DESC';
    if (!['all', 'student', 'staff', 'admin'].includes(role)
        || !['all', 'active', 'inactive'].includes(status)) {
        return res.status(400).json({ message: 'Choose valid account filters.' });
    }
    const filters = [];
    const params = [];
    if (search) {
        filters.push('u.email LIKE ?');
        params.push(`%${search}%`);
    }
    if (role !== 'all') {
        filters.push('u.role = ?');
        params.push(role);
    }
    if (status !== 'all') {
        filters.push('u.account_status = ?');
        params.push(status);
    }
    const where = filters.length ? `WHERE ${filters.join(' AND ')}` : '';
    const sortColumn = { email: 'u.email', role: 'u.role', created_at: 'u.created_at' }[sort];
    try {
        const [[countRow]] = await pool.query(
            `SELECT COUNT(*) AS total FROM users u ${where}`,
            params
        );
        const [rows] = await pool.query(`
            SELECT u.user_id, u.email, u.role, u.account_status, u.password_changed_at, u.created_at,
                   CASE
                       WHEN u.role = 'student' THEN s.first_name
                       WHEN u.role = 'staff' THEN sf.first_name
                       ELSE NULL
                   END AS first_name,
                   CASE
                       WHEN u.role = 'student' THEN s.last_name
                       WHEN u.role = 'staff' THEN sf.last_name
                       ELSE NULL
                   END AS last_name
            FROM users u
            LEFT JOIN students s ON s.user_id = u.user_id
            LEFT JOIN staff sf ON sf.user_id = u.user_id
            ${where}
            ORDER BY ${sortColumn} ${order}
            LIMIT ? OFFSET ?
        `, [...params, limit, offset]);
        const total = Number(countRow.total);
        return res.json({
            accounts: rows,
            pagination: { page, limit, total, totalPages: Math.ceil(total / limit) },
        });
    } catch (error) {
        console.error('Account list error:', error);
        return res.status(500).json({ message: 'Unable to fetch accounts.' });
    }
};

exports.setAccountStatus = async (req, res) => {
    const userId = Number(req.params.id);
    const status = req.body?.status;
    if (!Number.isSafeInteger(userId) || userId < 1
        || !['active', 'inactive'].includes(status)) {
        return res.status(400).json({ message: 'Choose a valid account status.' });
    }
    if (userId === req.user.userId && status === 'inactive') {
        return res.status(400).json({ message: 'You cannot deactivate your own account.' });
    }
    let connection;
    try {
        connection = await pool.getConnection();
        await connection.beginTransaction();
        const [users] = await connection.query(
            'SELECT role, account_status FROM users WHERE user_id = ? FOR UPDATE',
            [userId]
        );
        if (users.length === 0) {
            await connection.rollback();
            return res.status(404).json({ message: 'Account not found.' });
        }
        if (users[0].role === 'admin' && users[0].account_status === 'active' && status === 'inactive') {
            const [activeAdmins] = await connection.query(
                "SELECT user_id FROM users WHERE role = 'admin' AND account_status = 'active' FOR UPDATE"
            );
            if (activeAdmins.length <= 1) {
                await connection.rollback();
                return res.status(409).json({ message: 'At least one active administrator must remain.' });
            }
        }
        await connection.query(
            'UPDATE users SET account_status = ? WHERE user_id = ?',
            [status, userId]
        );
        if (users[0].account_status !== status) {
            await writeSecurityAudit(connection, {
                actorUserId: req.user.userId,
                action: 'account.status_changed',
                targetType: 'account',
                targetId: userId,
                metadata: { from: users[0].account_status, to: status },
            });
        }
        await connection.commit();
        return res.json({ message: status === 'active' ? 'Account activated.' : 'Account deactivated.' });
    } catch (error) {
        if (connection) await connection.rollback();
        console.error('Account status error:', error);
        return res.status(500).json({ message: 'Unable to update account status.' });
    } finally {
        if (connection) connection.release();
    }
};

exports.updateAccountRole = async (req, res) => {
    const userId = Number(req.params.id);
    const role = req.body?.role;
    if (!Number.isSafeInteger(userId) || userId < 1
        || !['student', 'staff', 'admin'].includes(role)) {
        return res.status(400).json({ message: 'Choose a valid account role.' });
    }
    if (userId === req.user.userId) {
        return res.status(400).json({ message: 'You cannot change your own role.' });
    }
    let connection;
    try {
        connection = await pool.getConnection();
        await connection.beginTransaction();
        const [users] = await connection.query(
            'SELECT role, account_status FROM users WHERE user_id = ? FOR UPDATE',
            [userId]
        );
        if (users.length === 0) {
            await connection.rollback();
            return res.status(404).json({ message: 'Account not found.' });
        }
        if (users[0].role === 'admin' && role !== 'admin') {
            const [activeAdmins] = await connection.query(
                "SELECT user_id FROM users WHERE role = 'admin' AND account_status = 'active' FOR UPDATE"
            );
            if (activeAdmins.length <= 1) {
                await connection.rollback();
                return res.status(409).json({ message: 'At least one active administrator must remain.' });
            }
        }
        if (users[0].role === 'student' && role !== 'student') {
            await connection.rollback();
            return res.status(409).json({
                message: 'Student accounts cannot change roles while a student profile exists. Deactivate the account instead.',
            });
        }
        if (users[0].role !== 'student' && role === 'student') {
            await connection.rollback();
            return res.status(409).json({
                message: 'Use student account creation to add a student profile; a role change alone cannot create one.',
            });
        }
        if (users[0].role === 'admin' && role === 'staff') {
            const [staffProfiles] = await connection.query(
                'SELECT staff_id FROM staff WHERE user_id = ? LIMIT 1',
                [userId]
            );
            if (staffProfiles.length === 0) {
                await connection.rollback();
                return res.status(409).json({
                    message: 'Create a clinic staff profile before changing this account to staff.',
                });
            }
        }
        const previousRole = users[0].role;
        await connection.query('UPDATE users SET role = ? WHERE user_id = ?', [role, userId]);
        if (previousRole !== role) {
            await writeSecurityAudit(connection, {
                actorUserId: req.user.userId,
                action: 'account.role_changed',
                targetType: 'account',
                targetId: userId,
                metadata: { from: previousRole, to: role },
            });
        }
        await connection.commit();
        return res.json({ message: 'Account role updated successfully.' });
    } catch (error) {
        if (connection) await connection.rollback();
        console.error('Account role update error:', error);
        return res.status(500).json({ message: 'Unable to update account role.' });
    } finally {
        if (connection) connection.release();
    }
};

exports.canTransitionAppointmentStatus = canTransitionAppointmentStatus;
exports.isValidScheduleRange = isValidScheduleRange;
exports.buildAppointmentCounts = buildAppointmentCounts;
