const { rateLimit } = require('express-rate-limit');

function createAuthRateLimiter(windowMs, limit) {
    return rateLimit({
        windowMs,
        limit,
        standardHeaders: 'draft-8',
        legacyHeaders: false,
        message: { message: 'Too many authentication attempts. Try again later.' },
    });
}

exports.loginRateLimiter = createAuthRateLimiter(15 * 60 * 1000, 10);
exports.registrationRateLimiter = createAuthRateLimiter(60 * 60 * 1000, 5);
