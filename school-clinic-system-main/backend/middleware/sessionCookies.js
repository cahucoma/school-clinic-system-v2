const crypto = require('node:crypto');

const isProduction = process.env.NODE_ENV === 'production';
const AUTH_COOKIE_NAME = isProduction ? '__Host-clinic_session' : 'clinic_session';
const CSRF_COOKIE_NAME = isProduction ? '__Host-clinic_csrf' : 'clinic_csrf';
const COOKIE_MAX_AGE = 60 * 60 * 1000;

function baseCookieOptions() {
    return {
        secure: isProduction,
        sameSite: 'strict',
        path: '/',
    };
}

function setSessionCookie(res, token) {
    res.cookie(AUTH_COOKIE_NAME, token, {
        ...baseCookieOptions(),
        httpOnly: true,
        maxAge: COOKIE_MAX_AGE,
    });
}

function setCsrfCookie(res) {
    const token = crypto.randomBytes(32).toString('hex');
    res.cookie(CSRF_COOKIE_NAME, token, {
        ...baseCookieOptions(),
        httpOnly: false,
        maxAge: COOKIE_MAX_AGE,
    });
}

function clearSessionCookies(res) {
    const options = baseCookieOptions();
    res.clearCookie(AUTH_COOKIE_NAME, { ...options, httpOnly: true });
    res.clearCookie(CSRF_COOKIE_NAME, { ...options, httpOnly: false });
}

module.exports = {
    AUTH_COOKIE_NAME,
    CSRF_COOKIE_NAME,
    setSessionCookie,
    setCsrfCookie,
    clearSessionCookies,
};
