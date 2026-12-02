const pool = require('./config/db');
const { ensureDefaultAdmin } = require('./services/defaultAdmin');

async function seedAdmin() {
    try {
        const result = await ensureDefaultAdmin();
        console.log(
            result.created
                ? 'Default administrator account seeded successfully.'
                : 'No changes were needed.'
        );
    } catch (error) {
        console.error('Error seeding admin:', error);
        process.exitCode = 1;
    } finally {
        await pool.end();
    }
}

seedAdmin();
