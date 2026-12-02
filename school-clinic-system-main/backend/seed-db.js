const mysql = require('mysql2/promise');
require('dotenv').config({ path: './.env' });
const bcrypt = require('bcryptjs');
const { validateDatabaseEnvironment, getDatabaseTlsOptions } = require('./config/security');
const { isValidEmail, isValidPassword } = require('./utils/validation');

async function seedDatabase() {
    if (process.env.NODE_ENV === 'production' || process.env.ENABLE_DEMO_SEED !== 'true') {
        throw new Error('Demo seeding is disabled. Explicitly enable it only in a local or isolated test environment.');
    }
    validateDatabaseEnvironment();
    const email = process.env.DEMO_STAFF_EMAIL?.trim().toLowerCase();
    const password = process.env.DEMO_STAFF_PASSWORD;
    if (!isValidEmail(email) || !isValidPassword(password)) {
        throw new Error('Set DEMO_STAFF_EMAIL and DEMO_STAFF_PASSWORD to valid, unique demo credentials.');
    }

    let connection;
    try {
        connection = await mysql.createConnection({
            host: process.env.DB_HOST,
            user: process.env.DB_USER,
            password: process.env.DB_PASSWORD,
            database: process.env.DB_NAME,
            ...getDatabaseTlsOptions(),
        });
        
        const [existing] = await connection.query(
            'SELECT user_id FROM users WHERE email = ? LIMIT 1',
            [email]
        );
        if (existing.length > 0) {
            console.log('Demo staff account already exists.');
        } else {
            const hash = await bcrypt.hash(password, 12);
            const [userRes] = await connection.query(
                "INSERT INTO users (email, password_hash, role) VALUES (?, ?, 'staff')",
                [email, hash]
            );
            const userId = userRes.insertId;

            const [staffRes] = await connection.query(
                'INSERT INTO staff (user_id, first_name, last_name, specialization, room_number) VALUES (?, ?, ?, ?, ?)',
                [userId, 'Demo', 'Clinician', 'General Physician', 'Clinic']
            );
            const staffId = staffRes.insertId;

            // Insert Slots (Today and Tomorrow)
            const today = new Date().toISOString().split('T')[0];
            const tomorrow = new Date(Date.now() + 86400000).toISOString().split('T')[0];
            
            const slots = [
                [staffId, today, '09:00:00', '09:30:00'],
                [staffId, today, '10:00:00', '10:30:00'],
                [staffId, tomorrow, '11:00:00', '11:30:00'],
                [staffId, tomorrow, '14:00:00', '14:30:00'],
            ];

            for (const slot of slots) {
                await connection.query(
                    "INSERT INTO time_slots (staff_id, slot_date, start_time, end_time) VALUES (?, ?, ?, ?)",
                    slot
                );
            }
            console.log('Demo staff and time slots inserted.');
        }
    } finally {
        if (connection) await connection.end();
    }
}
seedDatabase().catch((error) => {
    console.error('Demo seed failed:', error.message);
    process.exitCode = 1;
});
