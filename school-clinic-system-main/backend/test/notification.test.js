const test = require('node:test');
const assert = require('node:assert/strict');
const pool = require('../config/db');
const notificationController = require('../controllers/notificationController');
const {
    NOTIFICATION_TYPES,
    createNotification,
    notifyActiveAdmins,
} = require('../services/notificationService');
const { sendUpcomingAppointmentReminders } = require('../services/appointmentReminder');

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

test('notification history is scoped to the authenticated student and administrator', async () => {
    const originalQuery = pool.query;
    const queryUsers = [];
    pool.query = async (sql, params) => {
        queryUsers.push(params[0]);
        if (sql.includes('COUNT(*)')) return [[{ unread_count: 2 }], []];
        return [[{
            notification_id: params[0],
            type: 'appointment_requested',
            message: 'A new appointment request needs review.',
            is_read: 0,
        }], []];
    };

    try {
        for (const user of [{ userId: 31, role: 'student' }, { userId: 74, role: 'admin' }]) {
            const response = createResponse();
            await notificationController.getNotifications({ user, query: {} }, response);
            assert.equal(response.statusCode, null);
            assert.equal(response.body.notifications[0].notification_id, user.userId);
            assert.equal('user_id' in response.body.notifications[0], false);
            assert.equal(response.body.unreadCount, 2);
            assert.equal(response.headers['Cache-Control'], 'no-store');
        }
        assert.deepEqual(queryUsers, [31, 31, 74, 74]);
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
    const connection = {
        async query(sql, params) {
            if (sql.includes("WHERE role = 'admin'")) {
                return [[{ user_id: 74 }, { user_id: 75 }], []];
            }
            assert.match(sql, /ON DUPLICATE KEY UPDATE/);
            const dedupeKey = params[4];
            insertedUsers.push(params[0]);
            insertedKeys.add(dedupeKey);
            return [{ affectedRows: 1 }, []];
        },
    };
    const event = {
        appointmentId: 900,
        type: NOTIFICATION_TYPES.APPOINTMENT_REQUESTED,
        message: 'A new appointment request needs review.',
        dedupeKey: 'appointment:900:requested',
    };

    await createNotification(connection, {
        userId: 31,
        appointmentId: event.appointmentId,
        type: event.type,
        message: 'Your clinic appointment request has been submitted.',
        dedupeKey: 'appointment:900:requested:user:31',
    });
    await notifyActiveAdmins(connection, event);
    await notifyActiveAdmins(connection, event);
    assert.deepEqual(insertedUsers, [31, 74, 75, 74, 75]);
    assert.equal(insertedKeys.size, 3);
    assert.equal([...insertedKeys].every((key) => key.startsWith('appointment:900:requested:user:')), true);
});

test('appointment reminders are stored once per confirmed appointment and slot', async () => {
    let statement = '';
    const connection = {
        async query(sql) {
            statement = sql;
            return [{ affectedRows: 1 }, []];
        },
    };
    assert.equal(await sendUpcomingAppointmentReminders(connection), 1);
    assert.match(statement, /a\.status = 'confirmed'/);
    assert.match(statement, /INTERVAL 24 HOUR/);
    assert.match(statement, /ON DUPLICATE KEY UPDATE/);
    assert.match(statement, /t\.slot_id/);
});
