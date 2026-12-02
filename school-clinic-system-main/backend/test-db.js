const mysql = require('mysql2/promise');
require('dotenv').config({ path: './.env' });
const { validateDatabaseEnvironment, getDatabaseTlsOptions } = require('./config/security');

async function testConnection() {
    let connection;
    try {
        validateDatabaseEnvironment();
        connection = await mysql.createConnection({
            host: process.env.DB_HOST,
            user: process.env.DB_USER,
            password: process.env.DB_PASSWORD,
            ...getDatabaseTlsOptions(),
        });
        console.log("Connected successfully to MySQL instance.");
        
        const databaseName = process.env.DB_NAME;
        const [rows] = await connection.query('SHOW DATABASES LIKE ?', [databaseName]);
        if (rows.length === 0) {
            console.log(`Database '${databaseName}' does not exist. The schema script was likely not run.`);
        } else {
            console.log(`Database '${databaseName}' exists.`);
            await connection.query(`USE \`${databaseName.replace(/`/g, '``')}\``);
            const [tables] = await connection.query("SHOW TABLES");
            console.log(`Tables in ${databaseName}:`, tables);
        }
    } catch (err) {
        console.error("Connection failed:", err.message);
        process.exitCode = 1;
    } finally {
        if (connection) await connection.end();
    }
}
testConnection();
