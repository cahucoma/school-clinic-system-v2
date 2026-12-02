const crypto = require('node:crypto');
const { CSRF_COOKIE_NAME } = require('./sessionCookies');

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

function csrfProtection(req, res, next) {
    if (SAFE_METHODS.has(req.method)) return next();

    const origin = req.get('origin');
    const allowedOrigins = (process.env.CORS_ORIGINS || 'http://localhost:5173')
        .split(',')
        .map((value) => value.trim())
        .filter(Boolean);
    if (origin && !allowedOrigins.includes(origin)) {
        return res.status(403).json({ message: 'Request origin is not allowed.' });
    }

    const cookieToken = req.cookies?.[CSRF_COOKIE_NAME];
    const headerToken = req.get('x-csrf-token');
    if (typeof cookieToken !== 'string'
        || typeof headerToken !== 'string'
        || !/^[a-f0-9]{64}$/.test(cookieToken)
        || !/^[a-f0-9]{64}$/.test(headerToken)
        || !crypto.timingSafeEqual(Buffer.from(cookieToken), Buffer.from(headerToken))) {
        return res.status(403).json({ message: 'Request verification failed. Refresh and try again.' });
    }
    return next();
}

module.exports = { csrfProtection };
