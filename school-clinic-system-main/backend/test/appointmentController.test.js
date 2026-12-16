const test = require('node:test');
const assert = require('node:assert/strict');
const pool = require('../config/db');
const appointmentController = require('../controllers/appointmentController');

function createResponse() {
    return {
        statusCode: null,
        body: null,
        status(code) {
            this.statusCode = code;
            return this;
        },
        json(body) {
            this.body = body;
            return this;
        },
    };
}

function createBookingConnection({
    studentConflict = false,
    staffConflict = false,
    scheduleId = null,
    scheduleValid = true,
} = {}) {
    const statements = [];
    const insertParams = [];
    const notificationParams = [];
    const connection = {
        async beginTransaction() {},
        async commit() {},
        async rollback() {},
        release() {},
        async query(sql, params = []) {
            statements.push(sql);
            if (sql.includes('SELECT student_id FROM students')) return [[{ student_id: 7 }]];
            if (sql.includes('SELECT setting_key, setting_value FROM clinic_settings')) {
                return [[
                    { setting_key: 'opening_time', setting_value: '08:00' },
                    { setting_key: 'closing_time', setting_value: '17:00' },
                    { setting_key: 'max_daily_appointments', setting_value: '50' },
                ]];
            }
            if (sql.includes('SELECT setting_value FROM clinic_settings')) return [[]];
            if (sql.includes('FROM time_slots') && sql.includes('FOR UPDATE')) {
                return [[{
                    slot_id: 21,
                    staff_id: 9,
                    schedule_id: scheduleId,
                    is_booked: 0,
                    slot_date: '2099-01-02',
                    start_time: '09:00:00',
                    end_time: '09:30:00',
                }]];
            }
            if (sql.includes('FROM staff sf')) return [[{ staff_id: 9 }]];
            if (sql.includes('FROM staff_schedules')) {
                return [scheduleValid ? [{ schedule_id: scheduleId }] : []];
            }
            if (sql.includes('COUNT(*) AS active_count')) return [[{ active_count: 0 }]];
            if (sql.includes('JOIN time_slots occupied_slot')) {
                return [staffConflict ? [{ appointment_id: 43 }] : []];
            }
            if (sql.includes('JOIN time_slots existing_slot')) {
                return [studentConflict ? [{ appointment_id: 42 }] : []];
            }
            if (sql.includes('SELECT appointment_id FROM appointments WHERE slot_id')) return [[]];
            if (sql.includes('INSERT INTO appointments')) {
                insertParams.push(params);
                return [{ insertId: 55 }];
            }
            if (sql.includes('UPDATE time_slots SET is_booked = TRUE')) return [{ affectedRows: 1 }];
            if (sql.includes('SELECT st.user_id AS student_user_id')) {
                return [[{
                    student_user_id: 11,
                    staff_user_id: 12,
                    student_first_name: 'Jamie',
                    student_last_name: 'Rivera',
                    student_number: 'STU-204',
                    staff_first_name: 'Alex',
                    staff_last_name: 'Nurse',
                    staff_position: 'Nurse',
                    appointment_date: '2099-01-02',
                    start_time: '09:00',
                    end_time: '09:30',
                    submitted_at: '2098-12-01 10:11:12',
                }]];
            }
            if (sql.includes("WHERE role = 'admin'")) return [[{ user_id: 13 }]];
            if (sql.includes('INSERT INTO notifications')) {
                notificationParams.push(params);
                return [{ affectedRows: 1 }];
            }
            throw new Error(`Unexpected SQL in booking test: ${sql}`);
        },
    };
    return { connection, statements, insertParams, notificationParams };
}

test('student availability can show occupied slots without exposing appointment details', async () => {
    const previousQuery = pool.query;
    const rows = [
        {
            slot_id: 1,
            slot_date: '2099-01-02',
            start_time: '09:00',
            end_time: '09:30',
            is_available: 1,
        },
        {
            slot_id: 2,
            slot_date: '2099-01-02',
            start_time: '09:30',
            end_time: '10:00',
            is_available: 0,
        },
    ];
    pool.query = async (sql) => {
        if (sql.includes('FROM clinic_settings')) {
            return [[
                { setting_key: 'opening_time', setting_value: '08:00' },
                { setting_key: 'closing_time', setting_value: '17:00' },
            ]];
        }
        assert.match(sql, /CASE[\s\S]*AS is_available/);
        assert.doesNotMatch(sql, /student_first_name|appointment_id/);
        return [rows];
    };

    try {
        const allResponse = createResponse();
        await appointmentController.getAvailableSlots({ query: { includeUnavailable: 'true' } }, allResponse);
        assert.deepEqual(allResponse.body.map((slot) => slot.is_available), [1, 0]);

        const availableResponse = createResponse();
        await appointmentController.getAvailableSlots({ query: {} }, availableResponse);
        assert.deepEqual(availableResponse.body.map((slot) => slot.slot_id), [1]);
    } finally {
        pool.query = previousQuery;
    }
});

test('booking persists optional symptoms and notes with the appointment', async () => {
    const previousGetConnection = pool.getConnection;
    const { connection, insertParams, notificationParams } = createBookingConnection();
    pool.getConnection = async () => connection;
    const response = createResponse();

    try {
        await appointmentController.bookAppointment({
            user: { userId: 8 },
            body: {
                slotId: 21,
                reason: 'Headache',
                symptoms: 'Light sensitivity',
                additionalNotes: 'Please call before the visit',
            },
        }, response);
        assert.equal(response.statusCode, 201);
        assert.deepEqual(insertParams[0], [7, 21, 'Headache', 'Light sensitivity', 'Please call before the visit']);
        const adminNotifications = notificationParams.filter(([userId]) => userId === 13);
        assert.equal(adminNotifications.length, 1);
        assert.equal(adminNotifications[0][1], 55);
        assert.equal(adminNotifications[0][2], 'appointment_requested');
        const studentNotification = notificationParams.find(([userId]) => userId === 11);
        assert.equal(studentNotification[2], 'appointment_requested');
        assert.match(studentNotification[3], /submitted and is pending review/i);
        assert.match(adminNotifications[0][3], /Jamie Rivera/);
        assert.match(adminNotifications[0][3], /STU-204/);
        assert.match(adminNotifications[0][3], /2099-01-02/);
        assert.match(adminNotifications[0][3], /09:00-09:30/);
        assert.match(adminNotifications[0][3], /Alex Nurse \(Nurse\)/);
        assert.match(adminNotifications[0][3], /2098-12-01 10:11:12/);
        assert.doesNotMatch(adminNotifications[0][3], /Headache|Light sensitivity|call before/i);
        assert.equal(adminNotifications[0][4], 'appointment:55:requested:user:13');
    } finally {
        pool.getConnection = previousGetConnection;
    }
});

test('booking rejects overlapping active appointments for the same student', async () => {
    const previousGetConnection = pool.getConnection;
    const { connection, statements, insertParams } = createBookingConnection({ studentConflict: true });
    pool.getConnection = async () => connection;
    const response = createResponse();

    try {
        await appointmentController.bookAppointment({
            user: { userId: 8 },
            body: { slotId: 21, reason: 'Headache' },
        }, response);
        assert.equal(response.statusCode, 409);
        assert.match(response.body.message, /active appointment during this time/i);
        assert.equal(statements.some((sql) => sql.includes('INSERT INTO appointments')), false);
        assert.deepEqual(insertParams, []);
    } finally {
        pool.getConnection = previousGetConnection;
    }
});

test('booking rejects overlapping appointments for the assigned staff member', async () => {
    const previousGetConnection = pool.getConnection;
    const { connection, statements, insertParams } = createBookingConnection({ staffConflict: true });
    pool.getConnection = async () => connection;
    const response = createResponse();

    try {
        await appointmentController.bookAppointment({
            user: { userId: 8 },
            body: { slotId: 21, reason: 'Headache' },
        }, response);
        assert.equal(response.statusCode, 409);
        assert.match(response.body.message, /staff member already has an appointment/i);
        assert.equal(statements.some((sql) => sql.includes('INSERT INTO appointments')), false);
        assert.deepEqual(insertParams, []);
    } finally {
        pool.getConnection = previousGetConnection;
    }
});

test('booking rejects a generated slot after its assigned schedule is deactivated', async () => {
    const previousGetConnection = pool.getConnection;
    const { connection, statements } = createBookingConnection({ scheduleId: 17, scheduleValid: false });
    pool.getConnection = async () => connection;
    const response = createResponse();

    try {
        await appointmentController.bookAppointment({
            user: { userId: 8 },
            body: { slotId: 21, reason: 'Headache' },
        }, response);
        assert.equal(response.statusCode, 409);
        assert.match(response.body.message, /outside the staff member's assigned schedule/i);
        assert.equal(statements.some((sql) => sql.includes('INSERT INTO appointments')), false);
    } finally {
        pool.getConnection = previousGetConnection;
    }
});

test('booking rejects invalid optional medical text before opening a database connection', async () => {
    const previousGetConnection = pool.getConnection;
    let connectionRequested = false;
    pool.getConnection = async () => {
        connectionRequested = true;
        throw new Error('A database connection should not be requested.');
    };
    const response = createResponse();

    try {
        await appointmentController.bookAppointment({
            user: { userId: 8 },
            body: { slotId: 21, reason: 'Headache', symptoms: 'x'.repeat(1001) },
        }, response);
        assert.equal(response.statusCode, 400);
        assert.equal(connectionRequested, false);
    } finally {
        pool.getConnection = previousGetConnection;
    }
});
