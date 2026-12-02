const bcrypt = require('bcryptjs');
const pool = require('../config/db');
const { isValidEmail, isValidPassword } = require('../utils/validation');

const DEFAULT_ADMIN_EMAIL = typeof process.env.DEFAULT_ADMIN_EMAIL === 'string'
    ? process.env.DEFAULT_ADMIN_EMAIL.trim().toLowerCase()
    : '';
const DEFAULT_ADMIN_PASSWORD = process.env.DEFAULT_ADMIN_PASSWORD;

async function findDefaultAdmin() {
    if (!isValidEmail(DEFAULT_ADMIN_EMAIL)) {
        throw new Error('Set DEFAULT_ADMIN_EMAIL to a valid administrator email address.');
    }
    const [users] = await pool.query(
        'SELECT user_id, role FROM users WHERE email = ? LIMIT 1',
        [DEFAULT_ADMIN_EMAIL]
    );

    return users[0];
}

async function ensureDefaultAdmin() {
    const existingUser = await findDefaultAdmin();

    if (existingUser) {
        if (existingUser.role !== 'admin') {
            throw new Error('The configured default administrator email is assigned to a non-admin account.');
        }

        console.log('Default administrator account already exists.');
        return { created: false, userId: existingUser.user_id };
    }

    if (!isValidPassword(DEFAULT_ADMIN_PASSWORD) || DEFAULT_ADMIN_PASSWORD.length < 12) {
        throw new Error('Set DEFAULT_ADMIN_PASSWORD to a unique strong password with at least 12 characters.');
    }

    const hashedPassword = await bcrypt.hash(DEFAULT_ADMIN_PASSWORD, 12);

    try {
        const [result] = await pool.query(
            'INSERT INTO users (email, password_hash, role) VALUES (?, ?, ?)',
            [DEFAULT_ADMIN_EMAIL, hashedPassword, 'admin']
        );

        console.log('Default administrator account created.');
        return { created: true, userId: result.insertId };
    } catch (error) {
        // Another server instance may have created the account between the
        // initial lookup and insert. Treat that as a successful initialization.
        if (error.code === 'ER_DUP_ENTRY') {
            const concurrentlyCreatedUser = await findDefaultAdmin();
            if (concurrentlyCreatedUser?.role === 'admin') {
                console.log('Default administrator account already exists.');
                return { created: false, userId: concurrentlyCreatedUser.user_id };
            }
        }

        throw error;
    }
}

module.exports = {
    DEFAULT_ADMIN_EMAIL,
    ensureDefaultAdmin
};
