const test = require('node:test');
const assert = require('node:assert/strict');
const jwt = require('jsonwebtoken');
const pool = require('../config/db');
const { verifyRole, verifyToken } = require('../middleware/authMiddleware');
const { AUTH_COOKIE_NAME } = require('../middleware/sessionCookies');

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

test('role middleware allows an explicitly permitted role', () => {
    let continued = false;
    verifyRole(['staff'])({ user: { role: 'staff' } }, createResponse(), () => {
        continued = true;
    });
    assert.equal(continued, true);
});

test('role middleware rejects users without a permitted role', () => {
    const response = createResponse();
    verifyRole(['staff'])({ user: { role: 'student' } }, response, () => {
        assert.fail('denied users must not reach the handler');
    });
    assert.equal(response.statusCode, 403);
});

test('medical record staff role excludes administrator and student accounts', () => {
    for (const role of ['student', 'admin']) {
        const response = createResponse();
        verifyRole(['staff'])({ user: { role } }, response, () => {
            assert.fail(`${role} accounts must not reach medical record handlers`);
        });
        assert.equal(response.statusCode, 403);
    }
});

test('authentication accepts only HS256 tokens with the current password version', async () => {
    const previousSecret = process.env.JWT_SECRET;
    const previousQuery = pool.query;
    const secret = 'a-test-secret-with-at-least-32-bytes-long';
    process.env.JWT_SECRET = secret;
    pool.query = async () => [[{
        user_id: 42,
        role: 'staff',
        account_status: 'active',
        auth_version: 3,
    }]];

    try {
        const validToken = jwt.sign({
            userId: 42,
            role: 'staff',
            authVersion: 3,
        }, secret, { expiresIn: '1m', algorithm: 'HS256' });
        const validResponse = createResponse();
        let continued = false;
        await verifyToken(
            { cookies: { [AUTH_COOKIE_NAME]: validToken } },
            validResponse,
            () => { continued = true; }
        );
        assert.equal(continued, true);

        const staleToken = jwt.sign({
            userId: 42,
            role: 'staff',
            authVersion: 2,
        }, secret, { expiresIn: '1m', algorithm: 'HS256' });
        const staleResponse = createResponse();
        await verifyToken(
            { cookies: { [AUTH_COOKIE_NAME]: staleToken } },
            staleResponse,
            () => assert.fail('revoked tokens must not continue')
        );
        assert.equal(staleResponse.statusCode, 401);

        const alternateAlgorithmToken = jwt.sign({
            userId: 42,
            role: 'staff',
            authVersion: 3,
        }, secret, { expiresIn: '1m', algorithm: 'HS384' });
        const alternateAlgorithmResponse = createResponse();
        await verifyToken(
            { cookies: { [AUTH_COOKIE_NAME]: alternateAlgorithmToken } },
            alternateAlgorithmResponse,
            () => assert.fail('tokens using other algorithms must not continue')
        );
        assert.equal(alternateAlgorithmResponse.statusCode, 401);

        const bearerOnlyResponse = createResponse();
        await verifyToken(
            { headers: { authorization: `Bearer ${validToken}` }, cookies: {} },
            bearerOnlyResponse,
            () => assert.fail('bearer tokens must not be accepted from script-readable storage')
        );
        assert.equal(bearerOnlyResponse.statusCode, 401);
    } finally {
        pool.query = previousQuery;
        if (previousSecret === undefined) delete process.env.JWT_SECRET;
        else process.env.JWT_SECRET = previousSecret;
    }
});

test('login and registration routes apply independent rate limiters', () => {
    const router = require('../routes/authRoutes');
    const { loginRateLimiter, registrationRateLimiter } = require('../middleware/authRateLimit');
    const loginRoute = router.stack.find((layer) => layer.route?.path === '/login');
    const registrationRoute = router.stack.find((layer) => layer.route?.path === '/register');

    assert.equal(loginRoute.route.stack[0].handle, loginRateLimiter);
    assert.equal(registrationRoute.route.stack[0].handle, registrationRateLimiter);
});
