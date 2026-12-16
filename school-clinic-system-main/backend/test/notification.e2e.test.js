const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const test = require('node:test');
const bcrypt = require('bcryptjs');

const runIsolatedE2E = process.env.NOTIFICATION_E2E_TESTS === '1';
if (runIsolatedE2E && process.env.DB_NAME !== 'test') {
    throw new Error('Notification E2E tests require DB_NAME=test.');
}

const pool = require('../config/db');
const { app } = require('../server');
const {
    sendUpcomingAppointmentReminders,
    startAppointmentReminderScheduler,
} = require('../services/appointmentReminder');

function createApiClient(baseUrl) {
    const cookies = new Map();
    const getCookieHeader = () => [...cookies]
        .map(([name, value]) => `${name}=${value}`)
        .join('; ');

    function storeCookies(response) {
        const headers = typeof response.headers.getSetCookie === 'function'
            ? response.headers.getSetCookie()
            : [response.headers.get('set-cookie')].filter(Boolean);
        for (const header of headers) {
            const cookie = header.split(';', 1)[0];
            const separator = cookie.indexOf('=');
            if (separator > 0) cookies.set(cookie.slice(0, separator), cookie.slice(separator + 1));
        }
    }

    async function request(method, path, body) {
        const headers = { Accept: 'application/json' };
        if (cookies.size) headers.Cookie = getCookieHeader();
        if (body !== undefined) headers['Content-Type'] = 'application/json';
        if (!['GET', 'HEAD', 'OPTIONS'].includes(method)) {
            const csrfCookieName = [...cookies.keys()].find((name) => name.endsWith('clinic_csrf'));
            assert.ok(csrfCookieName, 'CSRF cookie must be present for write requests.');
            headers['X-CSRF-Token'] = decodeURIComponent(cookies.get(csrfCookieName));
        }

        const response = await fetch(`${baseUrl}${path}`, {
            method,
            headers,
            body: body === undefined ? undefined : JSON.stringify(body),
        });
        storeCookies(response);
        return {
            status: response.status,
            data: response.status === 204 ? null : await response.json(),
        };
    }

    return {
        request,
        async login(email, password) {
            await request('GET', '/auth/csrf');
            const response = await request('POST', '/auth/login', { email, password });
            assert.equal(response.status, 200, `Unable to sign in test account ${email}.`);
        },
    };
}

function previousManilaReminderUtc(reminderAt) {
    const [year, month, day] = reminderAt.slice(0, 10).split('-').map(Number);
    const [hour, minute, second] = reminderAt.slice(11).split(':').map(Number);
    return Date.UTC(year, month - 1, day, hour - 8, minute, second);
}

test('student appointment notifications are isolated and reminders follow the appointment lifecycle', {
    skip: !runIsolatedE2E,
    timeout: 60000,
}, async (t) => {
    const accountPrefix = `notification-e2e-${randomUUID()}`;
    const password = 'TestAccount2026!';
    let server;

    t.after(async () => {
        if (server) {
            await new Promise((resolve, reject) => {
                server.close((error) => (error ? reject(error) : resolve()));
            });
        }

        const connection = await pool.getConnection();
        try {
            await connection.beginTransaction();
            const accountPattern = `${accountPrefix}-%@test.invalid`;
            await connection.query(
                'DELETE FROM notifications WHERE user_id IN (SELECT user_id FROM users WHERE email LIKE ?)',
                [accountPattern]
            );
            await connection.query(`
                DELETE FROM medical_records
                WHERE appointment_id IN (
                    SELECT a.appointment_id
                    FROM appointments a
                    JOIN students s ON s.student_id = a.student_id
                    JOIN users u ON u.user_id = s.user_id
                    WHERE u.email LIKE ?
                )
            `, [accountPattern]);
            await connection.query(`
                DELETE FROM appointments
                WHERE student_id IN (
                    SELECT s.student_id
                    FROM students s
                    JOIN users u ON u.user_id = s.user_id
                    WHERE u.email LIKE ?
                )
            `, [accountPattern]);
            await connection.query(`
                DELETE FROM time_slots
                WHERE staff_id IN (
                    SELECT s.staff_id
                    FROM staff s
                    JOIN users u ON u.user_id = s.user_id
                    WHERE u.email LIKE ?
                )
            `, [accountPattern]);
            await connection.query(`
                DELETE FROM staff_schedules
                WHERE staff_id IN (
                    SELECT s.staff_id
                    FROM staff s
                    JOIN users u ON u.user_id = s.user_id
                    WHERE u.email LIKE ?
                )
            `, [accountPattern]);
            await connection.query(`
                DELETE FROM students
                WHERE user_id IN (SELECT user_id FROM users WHERE email LIKE ?)
            `, [accountPattern]);
            await connection.query(`
                DELETE FROM staff
                WHERE user_id IN (SELECT user_id FROM users WHERE email LIKE ?)
            `, [accountPattern]);
            await connection.query('DELETE FROM users WHERE email LIKE ?', [accountPattern]);
            await connection.commit();
        } catch (error) {
            await connection.rollback();
            throw error;
        } finally {
            connection.release();
            await pool.end();
        }
    });

    const [[database]] = await pool.query('SELECT DATABASE() AS name');
    assert.equal(database.name, 'test');

    const email = (role) => `${accountPrefix}-${role}@test.invalid`;
    const passwordHash = await bcrypt.hash(password, 12);
    const userIds = {};
    for (const role of ['admin', 'student-a', 'student-b', 'staff']) {
        const accountRole = role.startsWith('student') ? 'student' : role;
        const [result] = await pool.query(
            'INSERT INTO users (email, password_hash, role) VALUES (?, ?, ?)',
            [email(role), passwordHash, accountRole]
        );
        userIds[role] = result.insertId;
    }

    const studentNumbers = {
        'student-a': `${accountPrefix.slice(-8)}A`,
        'student-b': `${accountPrefix.slice(-8)}B`,
    };
    const studentIds = {};
    for (const role of ['student-a', 'student-b']) {
        const [result] = await pool.query(`
            INSERT INTO students (user_id, student_number, first_name, last_name, dob)
            VALUES (?, ?, ?, 'Student', '2005-04-02')
        `, [userIds[role], studentNumbers[role], role === 'student-a' ? 'Avery' : 'Bailey']);
        studentIds[role] = result.insertId;
    }

    const [staffResult] = await pool.query(`
        INSERT INTO staff (user_id, first_name, last_name, position)
        VALUES (?, 'Casey', 'Clinicstaff', 'Clinic Nurse')
    `, [userIds.staff]);
    const staffId = staffResult.insertId;
    const [[today]] = await pool.query("SELECT DATE_FORMAT(CURRENT_DATE(), '%Y-%m-%d') AS value");
    const slotDate = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
    const weekday = ((new Date(`${slotDate}T00:00:00Z`).getUTCDay() + 6) % 7) + 1;
    const [scheduleResult] = await pool.query(`
        INSERT INTO staff_schedules
            (staff_id, day_of_week, start_time, end_time, effective_date, is_active)
        VALUES (?, ?, '08:00:00', '17:00:00', ?, TRUE)
    `, [staffId, weekday, today.value]);
    const slotIds = [];
    for (const startHour of [9, 10, 11, 12, 13]) {
        const startTime = `${String(startHour).padStart(2, '0')}:00:00`;
        const endTime = `${String(startHour).padStart(2, '0')}:30:00`;
        const [slotResult] = await pool.query(`
            INSERT INTO time_slots (staff_id, schedule_id, slot_date, start_time, end_time)
            VALUES (?, ?, ?, ?, ?)
        `, [staffId, scheduleResult.insertId, slotDate, startTime, endTime]);
        slotIds.push(slotResult.insertId);
    }

    server = app.listen(0, '127.0.0.1');
    await new Promise((resolve, reject) => {
        server.once('listening', resolve);
        server.once('error', reject);
    });
    const baseUrl = `http://127.0.0.1:${server.address().port}/api`;
    const clients = {
        admin: createApiClient(baseUrl),
        'student-a': createApiClient(baseUrl),
        'student-b': createApiClient(baseUrl),
        staff: createApiClient(baseUrl),
    };
    await Promise.all(Object.entries(clients).map(([role, client]) =>
        client.login(email(role), password)
    ));

    const book = async (role, slotId) => {
        const response = await clients[role].request('POST', '/appointments/book', {
            slotId,
            reason: 'Routine check-up',
        });
        assert.equal(response.status, 201);
        const [[appointment]] = await pool.query(
            'SELECT appointment_id FROM appointments WHERE slot_id = ? ORDER BY appointment_id DESC LIMIT 1',
            [slotId]
        );
        return appointment.appointment_id;
    };

    const appointmentA = await book('student-a', slotIds[0]);
    const appointmentBRejected = await book('student-b', slotIds[1]);
    const appointmentBCancelled = await book('student-b', slotIds[2]);
    const appointmentBOverdueReminder = await book('student-b', slotIds[4]);
    const duplicateBooking = await clients['student-a'].request('POST', '/appointments/book', {
        slotId: slotIds[0],
        reason: 'Duplicate request',
    });
    assert.equal(duplicateBooking.status, 409);

    const adminRequests = await clients.admin.request('GET', '/notifications/me');
    const adminBookingNotifications = adminRequests.data.notifications
        .filter((notification) => notification.type === 'appointment_requested');
    assert.equal(adminBookingNotifications.length, 4);
    const firstAdminMessage = adminBookingNotifications.find(
        (notification) => notification.appointment_id === appointmentA
    ).message;
    assert.match(firstAdminMessage, /Avery Student/);
    assert.ok(firstAdminMessage.includes(studentNumbers['student-a']));
    assert.match(firstAdminMessage, /Casey Clinicstaff/);
    assert.match(firstAdminMessage, new RegExp(slotDate));
    assert.match(firstAdminMessage, /Request submitted:/);

    const studentAInitial = await clients['student-a'].request('GET', '/notifications/me');
    const studentBInitial = await clients['student-b'].request('GET', '/notifications/me');
    assert.ok(studentAInitial.data.notifications.every(
        (notification) => notification.appointment_id === appointmentA
    ));
    assert.ok(studentBInitial.data.notifications.every(
        (notification) => [appointmentBRejected, appointmentBCancelled, appointmentBOverdueReminder]
            .includes(notification.appointment_id)
    ));
    const requestNotificationA = studentAInitial.data.notifications.find(
        (notification) => notification.type === 'appointment_requested'
    );
    const requestNotificationB = studentBInitial.data.notifications.find(
        (notification) => notification.type === 'appointment_requested'
    );
    assert.match(requestNotificationA.message, /pending review/i);
    assert.equal((await clients['student-a'].request(
        'PUT',
        `/notifications/${requestNotificationB.notification_id}/read`
    )).status, 404);
    assert.equal((await clients['student-b'].request(
        'PUT',
        `/notifications/${requestNotificationA.notification_id}/read`
    )).status, 404);
    assert.equal((await clients['student-a'].request('GET', '/admin/appointments')).status, 403);
    assert.equal((await clients['student-a'].request('GET', '/appointments/staff-appointments')).status, 403);
    assert.equal((await clients['student-a'].request(
        'POST',
        '/notifications',
        { userId: userIds['student-b'], message: 'forged' }
    )).status, 404);

    assert.equal((await clients.admin.request(
        'PUT',
        `/admin/appointments/${appointmentA}/status`,
        { status: 'confirmed' }
    )).status, 200);
    assert.equal((await clients.admin.request(
        'PUT',
        `/admin/appointments/${appointmentBRejected}/status`,
        { status: 'rejected', remarks: 'Clinic capacity reached.' }
    )).status, 200);
    assert.equal((await clients.admin.request(
        'PUT',
        `/admin/appointments/${appointmentBCancelled}/status`,
        { status: 'confirmed' }
    )).status, 200);
    assert.equal((await clients['student-b'].request(
        'PUT',
        `/appointments/${appointmentBCancelled}/cancel`
    )).status, 200);
    assert.equal((await clients.admin.request(
        'PUT',
        `/admin/appointments/${appointmentBOverdueReminder}/status`,
        { status: 'confirmed' }
    )).status, 200);
    const studentBStatusNotifications = await clients['student-b'].request('GET', '/notifications/me');
    assert.ok(studentBStatusNotifications.data.notifications.some(
        (notification) => notification.type === 'appointment_approved'
    ));
    assert.ok(studentBStatusNotifications.data.notifications.some(
        (notification) => notification.type === 'appointment_rejected'
            && notification.message.includes('Clinic capacity reached.')
    ));
    assert.ok(studentBStatusNotifications.data.notifications.some(
        (notification) => notification.type === 'appointment_cancelled'
    ));

    assert.equal((await clients.admin.request(
        'PUT',
        `/admin/appointments/${appointmentA}/reschedule`,
        { slotId: slotIds[3] }
    )).status, 200);
    const [[reminder]] = await pool.query(`
        SELECT DATE_FORMAT(r.reminder_at, '%Y-%m-%d %H:%i:%s') AS reminder_at,
               DATE_FORMAT(t.slot_date, '%Y-%m-%d') AS slot_date,
               TIME_FORMAT(t.start_time, '%H:%i:%s') AS start_time
        FROM appointment_reminders r
        JOIN appointments a ON a.appointment_id = r.appointment_id
        JOIN time_slots t ON t.slot_id = a.slot_id
        WHERE r.appointment_id = ?
    `, [appointmentA]);
    const previousDate = new Date(`${reminder.slot_date}T00:00:00Z`);
    previousDate.setUTCDate(previousDate.getUTCDate() - 1);
    assert.equal(reminder.reminder_at, `${previousDate.toISOString().slice(0, 10)} ${reminder.start_time}`);

    const reminderAtUtc = previousManilaReminderUtc(reminder.reminder_at);
    assert.equal(await sendUpcomingAppointmentReminders(pool, new Date(reminderAtUtc - 1000)), 0);
    assert.equal(await sendUpcomingAppointmentReminders(pool, new Date(reminderAtUtc)), 1);
    assert.equal(await sendUpcomingAppointmentReminders(pool, new Date(reminderAtUtc)), 0);
    const studentAReminders = await clients['student-a'].request('GET', '/notifications/me');
    const reminderNotifications = studentAReminders.data.notifications.filter(
        (notification) => notification.type === 'appointment_reminder'
    );
    assert.equal(reminderNotifications.length, 1);
    assert.match(reminderNotifications[0].message, /Asia\/Manila time/);
    assert.match(reminderNotifications[0].message, /12:00 PM/);
    const [[rejectedReminderCount]] = await pool.query(
        'SELECT COUNT(*) AS count FROM appointment_reminders WHERE appointment_id = ?',
        [appointmentBRejected]
    );
    const [[cancelledReminder]] = await pool.query(
        'SELECT status FROM appointment_reminders WHERE appointment_id = ?',
        [appointmentBCancelled]
    );
    assert.equal(Number(rejectedReminderCount.count), 0);
    assert.equal(cancelledReminder.status, 'cancelled');

    const [[overdueSchedule]] = await pool.query(`
        SELECT DATE_FORMAT(reminder_at, '%Y-%m-%d %H:%i:%s') AS reminder_at
        FROM appointment_reminders
        WHERE appointment_id = ?
    `, [appointmentBOverdueReminder]);
    const overdueUtc = previousManilaReminderUtc(overdueSchedule.reminder_at);
    assert.equal(await sendUpcomingAppointmentReminders(pool, new Date(overdueUtc + 60 * 60 * 1000)), 1);
    assert.equal(await sendUpcomingAppointmentReminders(pool, new Date(overdueUtc + 60 * 60 * 1000)), 0);
    const studentBReminders = await clients['student-b'].request('GET', '/notifications/me');
    const overdueNotifications = studentBReminders.data.notifications.filter(
        (notification) => notification.type === 'appointment_reminder'
            && notification.appointment_id === appointmentBOverdueReminder
    );
    assert.equal(overdueNotifications.length, 1);
    assert.match(overdueNotifications[0].message, /01:00 PM/);

    const unreadBeforeRead = studentAReminders.data.unreadCount;
    assert.equal((await clients['student-a'].request(
        'PUT',
        `/notifications/${requestNotificationA.notification_id}/read`
    )).status, 200);
    const refreshedStudentA = await clients['student-a'].request('GET', '/notifications/me');
    assert.equal(refreshedStudentA.data.notifications.find(
        (notification) => notification.notification_id === requestNotificationA.notification_id
    ).is_read, 1);
    assert.equal(refreshedStudentA.data.unreadCount, unreadBeforeRead - 1);
    assert.equal((await clients['student-b'].request('POST', '/notifications/me/read-all')).data.unreadCount, 0);
    assert.equal((await clients['student-b'].request('GET', '/notifications/me')).data.unreadCount, 0);
    assert.ok((await clients['student-a'].request('GET', '/notifications/me')).data.unreadCount > 0);

    const pastDate = '2020-01-02';
    const [pastSlot] = await pool.query(`
        INSERT INTO time_slots (staff_id, slot_date, start_time, end_time, is_booked)
        VALUES (?, ?, '09:00:00', '09:30:00', TRUE)
    `, [staffId, pastDate]);
    const [pastAppointment] = await pool.query(`
        INSERT INTO appointments (student_id, slot_id, reason, status)
        VALUES (?, ?, 'Routine check-up', 'confirmed')
    `, [studentIds['student-a'], pastSlot.insertId]);
    const completion = await clients.staff.request('POST', '/records/add', {
        studentId: studentIds['student-a'],
        appointmentId: pastAppointment.insertId,
        diagnosis: 'Routine check-up completed.',
    });
    assert.equal(completion.status, 201);
    const duplicateCompletion = await clients.staff.request('POST', '/records/add', {
        studentId: studentIds['student-a'],
        appointmentId: pastAppointment.insertId,
        diagnosis: 'Routine check-up completed.',
    });
    assert.equal(duplicateCompletion.status, 409);
    const completedNotifications = await clients['student-a'].request('GET', '/notifications/me');
    assert.equal(completedNotifications.data.notifications.filter(
        (notification) => notification.type === 'appointment_completed'
            && notification.appointment_id === pastAppointment.insertId
    ).length, 1);

    const [[tomorrow]] = await pool.query(`
        SELECT DATE_FORMAT(DATE_ADD(CURRENT_DATE(), INTERVAL 1 DAY), '%Y-%m-%d') AS date,
               WEEKDAY(DATE_ADD(CURRENT_DATE(), INTERVAL 1 DAY)) + 1 AS weekday
    `);
    const [tomorrowSchedule] = await pool.query(`
        INSERT INTO staff_schedules
            (staff_id, day_of_week, start_time, end_time, effective_date, is_active)
        VALUES (?, ?, '00:00:00', '23:59:00', ?, TRUE)
    `, [staffId, tomorrow.weekday, today.value]);
    const [tomorrowSlot] = await pool.query(`
        INSERT INTO time_slots (staff_id, schedule_id, slot_date, start_time, end_time, is_booked)
        VALUES (?, ?, ?, '00:00:00', '00:30:00', TRUE)
    `, [staffId, tomorrowSchedule.insertId, tomorrow.date]);
    const [tomorrowAppointment] = await pool.query(`
        INSERT INTO appointments (student_id, slot_id, reason, status)
        VALUES (?, ?, 'Routine check-up', 'confirmed')
    `, [studentIds['student-b'], tomorrowSlot.insertId]);

    const scheduler = startAppointmentReminderScheduler();
    try {
        const deadline = Date.now() + 5000;
        let scheduledReminder;
        do {
            const [[reminderRow]] = await pool.query(`
                SELECT n.notification_id, n.message, r.status
                FROM notifications n
                JOIN appointment_reminders r ON r.appointment_id = n.appointment_id
                WHERE n.appointment_id = ? AND n.user_id = ? AND n.type = 'appointment_reminder'
            `, [tomorrowAppointment.insertId, userIds['student-b']]);
            scheduledReminder = reminderRow;
            if (scheduledReminder && scheduledReminder.status === 'sent') break;
            await new Promise((resolve) => setTimeout(resolve, 100));
        } while (Date.now() < deadline);
        assert.ok(scheduledReminder);
        assert.equal(scheduledReminder.status, 'sent');
        assert.match(scheduledReminder.message, /Asia\/Manila time/);
    } finally {
        clearInterval(scheduler);
    }

    const finalAdminHistory = await clients.admin.request('GET', '/notifications/me');
    assert.equal(finalAdminHistory.data.notifications.length, 4);
    assert.ok(finalAdminHistory.data.notifications.every(
        (notification) => notification.type === 'appointment_requested'
    ));
});
