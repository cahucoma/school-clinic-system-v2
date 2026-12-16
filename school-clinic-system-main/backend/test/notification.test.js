const test = require('node:test');
const assert = require('node:assert/strict');
const pool = require('../config/db');
const notificationController = require('../controllers/notificationController');
const {
    NOTIFICATION_TYPES,
    createNotification,
    notifyActiveAdminsOfAppointmentRequest,
} = require('../services/notificationService');
const {
    formatManilaDateTime,
    sendUpcomingAppointmentReminders,
} = require('../services/appointmentReminder');

function createResponse() {
    return {
        statusCode: null,
        body: null,
        headers: {},
        status(code) {
            this.statusCode = code;
            return this;
        },
        setHeader(name, value) {
            this.headers[name] = value;
        },
        json(body) {
            this.body = body;
            return this;
        },
    };
}

test('notification history is scoped independently to each authenticated user', async () => {
    const originalQuery = pool.query;
    const queryUsers = [];
    pool.query = async (sql, params) => {
        queryUsers.push(params[0]);
        if (sql.includes('COUNT(*)')) return [[{ unread_count: params[0] === 31 ? 1 : 0 }], []];
        return [[{
            notification_id: 100 + params[0],
            type: 'appointment_requested',
            message: `Private appointment notification for user ${params[0]}.`,
            is_read: 0,
        }], []];
    };

    try {
        for (const user of [
            { userId: 31, role: 'student' },
            { userId: 32, role: 'student' },
            { userId: 74, role: 'admin' },
        ]) {
            const response = createResponse();
            await notificationController.getNotifications({ user, query: {} }, response);
            assert.equal(response.statusCode, null);
            assert.equal(response.body.notifications[0].notification_id, 100 + user.userId);
            assert.match(response.body.notifications[0].message, new RegExp(String(user.userId)));
            assert.equal('user_id' in response.body.notifications[0], false);
            assert.equal(response.body.unreadCount, user.userId === 31 ? 1 : 0);
            assert.equal(response.headers['Cache-Control'], 'no-store');
        }
        assert.deepEqual(queryUsers, [31, 31, 32, 32, 74, 74]);
    } finally {
        pool.query = originalQuery;
    }
});

test('notification history cursor and read-all updates are user-scoped', async () => {
    const originalQuery = pool.query;
    const calls = [];
    pool.query = async (sql, params) => {
        calls.push({ sql, params });
        if (sql.includes('COUNT(*)')) return [[{ unread_count: 0 }], []];
        if (sql.includes('UPDATE notifications')) return [{ affectedRows: 3 }, []];
        return [[], []];
    };

    try {
        const historyResponse = createResponse();
        await notificationController.getNotifications({
            user: { userId: 74, role: 'admin' },
            query: { beforeId: '12', limit: '20' },
        }, historyResponse);
        assert.deepEqual(calls[0].params, [74, 12, 21]);

        const readAllResponse = createResponse();
        await notificationController.markAllAsRead({ user: { userId: 31, role: 'student' } }, readAllResponse);
        assert.deepEqual(calls[2].params, [31]);
        assert.equal(readAllResponse.body.unreadCount, 0);
    } finally {
        pool.query = originalQuery;
    }
});

test('mark-as-read cannot update another user notification and is idempotent for its owner', async () => {
    const originalQuery = pool.query;
    const calls = [];
    pool.query = async (sql, params) => {
        calls.push({ sql, params });
        if (sql.includes('UPDATE notifications')) return [{ affectedRows: 0 }, []];
        if (params[1] === 31) return [[{ notification_id: 8 }], []];
        return [[], []];
    };

    try {
        const deniedResponse = createResponse();
        await notificationController.markAsRead(
            { params: { id: '8' }, user: { userId: 31, role: 'student' } },
            deniedResponse
        );
        assert.deepEqual(calls[0].params, [8, 31]);
        assert.equal(deniedResponse.statusCode, null);

        calls.length = 0;
        const missingResponse = createResponse();
        await notificationController.markAsRead(
            { params: { id: '8' }, user: { userId: 74, role: 'admin' } },
            missingResponse
        );
        assert.deepEqual(calls[0].params, [8, 74]);
        assert.equal(missingResponse.statusCode, 404);
    } finally {
        pool.query = originalQuery;
    }
});

test('students cannot mark another students notification as read in either direction', async () => {
    const originalQuery = pool.query;
    const owners = new Map([[81, 31], [82, 32]]);
    const calls = [];
    pool.query = async (sql, params) => {
        calls.push({ sql, params });
        if (sql.includes('UPDATE notifications')) return [{ affectedRows: 0 }, []];
        return owners.get(params[0]) === params[1]
            ? [[{ notification_id: params[0] }], []]
            : [[], []];
    };

    try {
        for (const [userId, notificationId] of [[31, 82], [32, 81]]) {
            const response = createResponse();
            await notificationController.markAsRead({
                params: { id: String(notificationId) },
                user: { userId, role: 'student' },
            }, response);
            assert.equal(response.statusCode, 404);
        }
        assert.deepEqual(calls.map(({ params }) => params), [
            [82, 31], [82, 31],
            [81, 32], [81, 32],
        ]);
    } finally {
        pool.query = originalQuery;
    }
});

test('notification routes allow the authenticated user roles and expose no user-id lookup', () => {
    const router = require('../routes/notificationRoutes');
    const guards = router.stack.filter((layer) => !layer.route);
    const routes = router.stack.filter((layer) => layer.route);
    assert.equal(guards[1].handle.name, 'verifyToken');
    assert.equal(guards[2].handle.name, 'authorizeRole');
    assert.deepEqual(
        routes.map((layer) => `${Object.keys(layer.route.methods)[0].toUpperCase()} ${layer.route.path}`).sort(),
        ['GET /me', 'POST /me/read-all', 'PUT /:id/read'].sort()
    );

    for (const role of ['student', 'admin']) {
        let continued = false;
        const response = createResponse();
        guards[2].handle({ user: { role } }, response, () => {
            continued = true;
        });
        assert.equal(continued, true);
    }
});

test('notification writes use an idempotency key and target active administrators', async () => {
    const insertedKeys = new Set();
    const insertedUsers = [];
    const insertedTypes = [];
    const connection = {
        async query(sql, params) {
            if (sql.includes("WHERE role = 'admin'")) {
                return [[{ user_id: 74 }, { user_id: 75 }], []];
            }
            assert.match(sql, /ON DUPLICATE KEY UPDATE/);
            const dedupeKey = params[4];
            insertedUsers.push(params[0]);
            insertedTypes.push(params[2]);
            insertedKeys.add(dedupeKey);
            return [{ affectedRows: 1 }, []];
        },
    };
    const event = {
        appointmentId: 900,
        type: NOTIFICATION_TYPES.APPOINTMENT_CANCELLED,
        message: 'A new appointment request needs review.',
        dedupeKey: 'appointment:900:requested',
    };

    await createNotification(connection, {
        userId: 31,
        appointmentId: event.appointmentId,
        type: NOTIFICATION_TYPES.APPOINTMENT_REQUESTED,
        message: 'Your clinic appointment request has been submitted.',
        dedupeKey: 'appointment:900:requested:user:31',
    });
    await notifyActiveAdminsOfAppointmentRequest(connection, event);
    await notifyActiveAdminsOfAppointmentRequest(connection, event);
    assert.deepEqual(insertedUsers, [31, 74, 75, 74, 75]);
    assert.equal(insertedKeys.size, 3);
    assert.equal([...insertedKeys].every((key) => key.startsWith('appointment:900:requested:user:')), true);
    assert.deepEqual(insertedTypes, [
        NOTIFICATION_TYPES.APPOINTMENT_REQUESTED,
        NOTIFICATION_TYPES.APPOINTMENT_REQUESTED,
        NOTIFICATION_TYPES.APPOINTMENT_REQUESTED,
        NOTIFICATION_TYPES.APPOINTMENT_REQUESTED,
        NOTIFICATION_TYPES.APPOINTMENT_REQUESTED,
    ]);
});

test('appointment reminders use Manila-local times and persist a one-day schedule', async () => {
    const calls = [];
    const connection = {
        async query(sql, params = []) {
            calls.push({ sql, params });
            if (sql.includes('INSERT INTO notifications')) return [{ affectedRows: 1 }, []];
            return [{ affectedRows: 0 }, []];
        },
    };
    const runAt = new Date('2026-12-16T08:42:50.000Z');

    assert.equal(formatManilaDateTime(runAt), '2026-12-16 16:42:50');
    assert.equal(await sendUpcomingAppointmentReminders(connection, runAt), 1);
    assert.equal(calls.length, 4);
    assert.match(calls[0].sql, /DATE_SUB\(TIMESTAMP\(t\.slot_date, t\.start_time\), INTERVAL 1 DAY\)/);
    assert.match(calls[0].sql, /ON DUPLICATE KEY UPDATE/);
    assert.deepEqual(calls[0].params, ['2026-12-16 16:42:50']);
    assert.match(calls[2].sql, /r\.reminder_at <= \?/);
    assert.match(calls[2].sql, /a\.status = 'confirmed'/);
    assert.match(calls[2].sql, /Asia\/Manila time/);
    assert.match(calls[2].sql, /ON DUPLICATE KEY UPDATE/);
    assert.deepEqual(calls[2].params, ['2026-12-16 16:42:50', '2026-12-16 16:42:50']);
    assert.match(calls[3].sql, /SET r\.status = 'sent'/);
});
