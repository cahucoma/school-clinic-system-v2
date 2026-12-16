const test = require('node:test');
const assert = require('node:assert/strict');
const pool = require('../config/db');
const {
    canTransitionAppointmentStatus,
    buildAppointmentCounts,
    isValidScheduleRange,
    createStaffSchedules,
    updateAppointmentStatus,
} = require('../controllers/adminController');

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

test('appointment status transitions only allow valid admin workflow steps', () => {
    assert.equal(canTransitionAppointmentStatus('pending', 'confirmed'), true);
    assert.equal(canTransitionAppointmentStatus('pending', 'rejected'), true);
    assert.equal(canTransitionAppointmentStatus('pending', 'cancelled'), true);
    assert.equal(canTransitionAppointmentStatus('confirmed', 'completed'), true);
    assert.equal(canTransitionAppointmentStatus('confirmed', 'cancelled'), true);
    assert.equal(canTransitionAppointmentStatus('completed', 'confirmed'), false);
    assert.equal(canTransitionAppointmentStatus('rejected', 'completed'), false);
    assert.equal(canTransitionAppointmentStatus('pending', 'completed'), false);
});

test('schedule range accepts valid ordered ranges up to one year', () => {
    assert.equal(isValidScheduleRange('2025-01-01', '2025-12-31'), true);
    assert.equal(isValidScheduleRange('2025-01-01', '2026-01-03'), false);
    assert.equal(isValidScheduleRange('2025-02-02', '2025-02-01'), false);
    assert.equal(isValidScheduleRange('2025-02-30', '2025-03-01'), false);
});

test('dashboard appointment totals sum database string counts numerically', () => {
    assert.deepEqual(buildAppointmentCounts([
        { status: 'pending', count: '12' },
        { status: 'confirmed', count: '8' },
        { status: 'completed', count: '5' },
        { status: 'cancelled', count: '3' },
        { status: 'rejected', count: '2' },
    ]), {
        total: 30,
        pending: 12,
        confirmed: 8,
        completed: 5,
        cancelled: 3,
        rejected: 2,
    });
});

test('staff schedule creation saves each selected weekday in one transaction', async () => {
    const previousGetConnection = pool.getConnection;
    const insertedDays = [];
    let committed = false;
    const connection = {
        async beginTransaction() {},
        async commit() {
            committed = true;
        },
        async rollback() {},
        release() {},
        async query(sql, params = []) {
            if (sql.includes('SELECT setting_key, setting_value FROM clinic_settings')) {
                return [[
                    { setting_key: 'opening_time', setting_value: '08:00' },
                    { setting_key: 'closing_time', setting_value: '17:00' },
                    { setting_key: 'appointment_duration_minutes', setting_value: '30' },
                ]];
            }
            if (sql.includes('FROM staff sf')) return [[{ staff_id: 7 }]];
            if (sql.includes("DATE_FORMAT(CURRENT_DATE(), '%Y-%m-%d')")) return [[{ today: '2025-01-01' }]];
            if (sql.includes('FROM appointments a')) return [[]];
            if (sql.includes('FROM staff_schedules') && sql.includes('FOR UPDATE')) return [[]];
            if (sql.includes('INSERT INTO staff_schedules')) {
                insertedDays.push(params[1]);
                return [{ insertId: insertedDays.length }];
            }
            if (sql.includes('INSERT INTO security_audit_log')) return [{ insertId: 1 }];
            throw new Error(`Unexpected SQL in staff schedule creation test: ${sql}`);
        },
    };
    pool.getConnection = async () => connection;
    const response = createResponse();

    try {
        await createStaffSchedules({
            body: {
                staffId: 7,
                workingDays: [1, 3],
                startTime: '09:00',
                endTime: '17:00',
                breakStart: '12:00',
                breakEnd: '13:00',
                effectiveDate: '2099-01-01',
            },
            user: { userId: 4 },
        }, response);
        assert.equal(response.statusCode, 201);
        assert.deepEqual(insertedDays, [1, 3]);
        assert.equal(committed, true);
    } finally {
        pool.getConnection = previousGetConnection;
    }
});

test('invalid recurring schedule breaks are rejected before database access', async () => {
    const previousGetConnection = pool.getConnection;
    let connectionRequested = false;
    pool.getConnection = async () => {
        connectionRequested = true;
        throw new Error('A database connection should not be requested.');
    };
    const response = createResponse();

    try {
        await createStaffSchedules({
            body: {
                staffId: 7,
                workingDays: [1],
                startTime: '09:00',
                endTime: '17:00',
                breakStart: '18:00',
                breakEnd: '19:00',
                effectiveDate: '2099-01-01',
            },
            user: { userId: 4 },
        }, response);
        assert.equal(response.statusCode, 400);
        assert.equal(connectionRequested, false);
    } finally {
        pool.getConnection = previousGetConnection;
    }
});

test('rejecting an appointment requires a reason before opening a database connection', async () => {
    const previousGetConnection = pool.getConnection;
    let connectionRequested = false;
    pool.getConnection = async () => {
        connectionRequested = true;
        throw new Error('A database connection should not be requested.');
    };
    const response = createResponse();

    try {
        await updateAppointmentStatus({
            params: { id: '18' },
            body: { status: 'rejected' },
            user: { userId: 4 },
        }, response);
        assert.equal(response.statusCode, 400);
        assert.equal(connectionRequested, false);
    } finally {
        pool.getConnection = previousGetConnection;
    }
});

test('admin rejection stores trimmed remarks with the status change', async () => {
    const previousGetConnection = pool.getConnection;
    let savedRemarks;
    let notificationParams;
    let committed = false;
    const connection = {
        async beginTransaction() {},
        async commit() {
            committed = true;
        },
        async rollback() {},
        release() {},
        async query(sql, params = []) {
            if (sql.includes('FROM appointments a')) {
                return [[{
                    status: 'pending',
                    slot_id: 29,
                    staff_id: 9,
                    schedule_id: null,
                    student_id: 7,
                    student_user_id: 81,
                    slot_date: '2099-01-02',
                    start_time: '09:00:00',
                    end_time: '09:30:00',
                }]];
            }
            if (sql.includes('CURRENT_DATE()')) return [[{ is_future: 1, has_passed: 0 }]];
            if (sql.includes('SELECT student_id FROM students')) return [[]];
            if (sql.includes('UPDATE appointments SET status = ?, admin_remarks = ?')) {
                savedRemarks = params[1];
                return [{ affectedRows: 1 }];
            }
            if (sql.includes('INSERT INTO appointment_reminders')) return [{ affectedRows: 1 }];
            if (sql.includes('UPDATE appointment_reminders')) return [{ affectedRows: 1 }];
            if (sql.includes('INSERT INTO appointment_history')) return [{ insertId: 102 }];
            if (sql.includes('UPDATE time_slots')) return [{ affectedRows: 1 }];
            if (sql.includes('INSERT INTO notifications')) {
                notificationParams = params;
                return [{ affectedRows: 1 }];
            }
            throw new Error(`Unexpected SQL in admin rejection test: ${sql}`);
        },
    };
    pool.getConnection = async () => connection;
    const response = createResponse();

    try {
        await updateAppointmentStatus({
            params: { id: '18' },
            body: { status: 'rejected', remarks: '  Clinic capacity reached.  ' },
            user: { userId: 4 },
        }, response);
        assert.equal(response.statusCode, null);
        assert.equal(response.body.message, 'Appointment status updated.');
        assert.equal(savedRemarks, 'Clinic capacity reached.');
        assert.match(notificationParams[3], /Reason: Clinic capacity reached\./);
        assert.equal(committed, true);
    } finally {
        pool.getConnection = previousGetConnection;
    }
});

test('admin approval refuses a slot already reserved by another active appointment', async () => {
    const previousGetConnection = pool.getConnection;
    const statements = [];
    let rolledBack = false;
    const connection = {
        async beginTransaction() {},
        async commit() {},
        async rollback() {
            rolledBack = true;
        },
        release() {},
        async query(sql) {
            statements.push(sql);
            if (sql.includes('FROM appointments a')) {
                return [[{
                    status: 'pending',
                    slot_id: 29,
                    staff_id: 9,
                    schedule_id: null,
                    student_id: 7,
                    student_user_id: 81,
                    slot_date: '2099-01-02',
                    start_time: '09:00:00',
                    end_time: '09:30:00',
                }]];
            }
            if (sql.includes('CURRENT_DATE()')) return [[{ is_future: 1, has_passed: 0 }]];
            if (sql.includes('FROM staff sf')) return [[{ staff_id: 9 }]];
            if (sql.includes('SELECT student_id FROM students')) return [[]];
            if (sql.includes('SELECT slot_id FROM time_slots')) return [[]];
            if (sql.includes('FROM appointments') && sql.includes('slot_id = ?')) {
                return [[{ appointment_id: 99 }]];
            }
            if (sql.includes('JOIN time_slots occupied_slot')) return [[]];
            throw new Error(`Unexpected SQL in approval conflict test: ${sql}`);
        },
    };
    pool.getConnection = async () => connection;
    const response = createResponse();

    try {
        await updateAppointmentStatus({
            params: { id: '18' },
            body: { status: 'confirmed' },
            user: { userId: 4 },
        }, response);
        assert.equal(response.statusCode, 409);
        assert.match(response.body.message, /conflict/i);
        assert.equal(rolledBack, true);
        assert.equal(statements.some((sql) => sql.includes('UPDATE appointments SET status')), false);
    } finally {
        pool.getConnection = previousGetConnection;
    }
});

test('admin approval updates a pending appointment when the slot has no conflict', async () => {
    const previousGetConnection = pool.getConnection;
    let updatedStatus;
    let committed = false;
    const connection = {
        async beginTransaction() {},
        async commit() {
            committed = true;
        },
        async rollback() {},
        release() {},
        async query(sql, params = []) {
            if (sql.includes('FROM appointments a') && sql.includes('JOIN students st')) {
                return [[{
                    status: 'pending',
                    slot_id: 29,
                    staff_id: 9,
                    schedule_id: null,
                    student_id: 7,
                    student_user_id: 81,
                    slot_date: '2099-01-02',
                    start_time: '09:00:00',
                    end_time: '09:30:00',
                }]];
            }
            if (sql.includes('CURRENT_DATE()')) return [[{ is_future: 1, has_passed: 0 }]];
            if (sql.includes('FROM staff sf')) return [[{ staff_id: 9 }]];
            if (sql.includes('SELECT student_id FROM students')) return [[]];
            if (sql.includes('SELECT slot_id FROM time_slots')) return [[]];
            if (sql.includes('FROM appointments') && sql.includes('slot_id = ?')) return [[]];
            if (sql.includes('JOIN time_slots existing_slot')) return [[]];
            if (sql.includes('JOIN time_slots occupied_slot')) return [[]];
            if (sql.includes('UPDATE appointments SET status = ? WHERE')) {
                updatedStatus = params[0];
                return [{ affectedRows: 1 }];
            }
            if (sql.includes('INSERT INTO appointment_reminders')) return [{ affectedRows: 1 }];
            if (sql.includes('UPDATE appointment_reminders')) return [{ affectedRows: 1 }];
            if (sql.includes('INSERT INTO appointment_history')) return [{ insertId: 103 }];
            if (sql.includes('INSERT INTO notifications')) return [{ affectedRows: 1 }];
            throw new Error(`Unexpected SQL in approval success test: ${sql}`);
        },
    };
    pool.getConnection = async () => connection;
    const response = createResponse();

    try {
        await updateAppointmentStatus({
            params: { id: '18' },
            body: { status: 'confirmed' },
            user: { userId: 4 },
        }, response);
        assert.equal(response.body.message, 'Appointment status updated.');
        assert.equal(updatedStatus, 'confirmed');
        assert.equal(committed, true);
    } finally {
        pool.getConnection = previousGetConnection;
    }
});
