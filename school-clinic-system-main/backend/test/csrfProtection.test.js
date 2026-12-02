const test = require('node:test');
const assert = require('node:assert/strict');
const { csrfProtection } = require('../middleware/csrfProtection');
const {
    AUTH_COOKIE_NAME,
    CSRF_COOKIE_NAME,
    clearSessionCookies,
    setCsrfCookie,
    setSessionCookie,
} = require('../middleware/sessionCookies');

function createRequest(method, cookieToken, headerToken, origin) {
    const headers = {
        'x-csrf-token': headerToken,
        origin,
    };
    return {
        method,
        cookies: cookieToken ? { [CSRF_COOKIE_NAME]: cookieToken } : {},
        get(name) {
            return headers[name.toLowerCase()];
        },
    };
}

function createResponse() {
    return {
        statusCode: null,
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

test('unsafe requests require a matching CSRF cookie and request header', () => {
    const token = 'a'.repeat(64);
    for (const [cookieToken, headerToken] of [[null, null], [token, 'b'.repeat(64)]]) {
        const response = createResponse();
        csrfProtection(createRequest('POST', cookieToken, headerToken), response, () => {
            assert.fail('invalid CSRF submissions must not continue');
        });
        assert.equal(response.statusCode, 403);
    }

    let continued = false;
    csrfProtection(createRequest('POST', token, token), createResponse(), () => {
        continued = true;
    });
    assert.equal(continued, true);
});

test('safe requests do not require a CSRF token', () => {
    let continued = false;
    csrfProtection(createRequest('GET', null, null), createResponse(), () => {
        continued = true;
    });
    assert.equal(continued, true);
});

test('unsafe requests reject a cross-origin browser request', () => {
    const previousOrigins = process.env.CORS_ORIGINS;
    process.env.CORS_ORIGINS = 'https://clinic.example.invalid';
    try {
        const response = createResponse();
        csrfProtection(
            createRequest('POST', 'a'.repeat(64), 'a'.repeat(64), 'https://attacker.example.invalid'),
            response,
            () => assert.fail('untrusted origins must not continue')
        );
        assert.equal(response.statusCode, 403);
    } finally {
        if (previousOrigins === undefined) delete process.env.CORS_ORIGINS;
        else process.env.CORS_ORIGINS = previousOrigins;
    }
});

test('session cookies are HttpOnly and can both be cleared on logout', () => {
    const cookies = [];
    const response = {
        cookie(name, value, options) {
            cookies.push({ name, value, options });
        },
        clearCookie(name, options) {
            cookies.push({ name, value: null, options });
        },
    };

    setSessionCookie(response, 'test-session');
    setCsrfCookie(response);
    clearSessionCookies(response);

    assert.equal(cookies[0].name, AUTH_COOKIE_NAME);
    assert.equal(cookies[0].value, 'test-session');
    assert.equal(cookies[0].options.httpOnly, true);
    assert.equal(cookies[0].options.sameSite, 'strict');
    assert.equal(cookies[1].name, CSRF_COOKIE_NAME);
    assert.match(cookies[1].value, /^[a-f0-9]{64}$/);
    assert.equal(cookies[1].options.httpOnly, false);
    assert.equal(cookies[2].value, null);
    assert.equal(cookies[3].value, null);
});
