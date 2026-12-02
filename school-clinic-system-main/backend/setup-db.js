const mysql = require('mysql2/promise');
require('dotenv').config({ path: './.env' });
const fs = require('fs');
const path = require('path');
const { validateDatabaseEnvironment, getDatabaseTlsOptions } = require('./config/security');

async function setupDatabase() {
    let connection;
    try {
        validateDatabaseEnvironment();
        const hasMigrationCredentials = Boolean(process.env.DB_MIGRATION_USER || process.env.DB_MIGRATION_PASSWORD);
        if (hasMigrationCredentials
            && (!process.env.DB_MIGRATION_USER || !process.env.DB_MIGRATION_PASSWORD)) {
            throw new Error('Both DB_MIGRATION_USER and DB_MIGRATION_PASSWORD must be configured together.');
        }
        if (process.env.NODE_ENV === 'production' && !hasMigrationCredentials) {
            throw new Error('Production schema setup requires a dedicated migration database identity.');
        }
        connection = await mysql.createConnection({
            host: process.env.DB_HOST,
            user: process.env.DB_MIGRATION_USER || process.env.DB_USER,
            password: process.env.DB_MIGRATION_PASSWORD || process.env.DB_PASSWORD,
            ...getDatabaseTlsOptions(),
            multipleStatements: true
        });
        
        const schemaPath = path.join(__dirname, 'schema.sql');
        const schemaSql = fs.readFileSync(schemaPath, 'utf8');
        
        console.log("Executing schema.sql...");
        await connection.query(schemaSql);
        console.log('Schema execution successful. The database is ready.');
        
    } catch (err) {
        console.error('Schema execution failed:', err.message);
        process.exitCode = 1;
    } finally {
        if (connection) await connection.end();
    }
}
setupDatabase();
