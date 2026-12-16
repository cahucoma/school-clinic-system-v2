const mysql = require('mysql2/promise');
require('dotenv').config({ path: './.env' });
const { validateDatabaseEnvironment, getDatabaseTlsOptions } = require('./config/security');

async function migrate() {
    try {
        validateDatabaseEnvironment();
        const hasMigrationCredentials = Boolean(process.env.DB_MIGRATION_USER || process.env.DB_MIGRATION_PASSWORD);
        if (hasMigrationCredentials
            && (!process.env.DB_MIGRATION_USER || !process.env.DB_MIGRATION_PASSWORD)) {
            throw new Error('Both DB_MIGRATION_USER and DB_MIGRATION_PASSWORD must be configured together.');
        }
        if (process.env.NODE_ENV === 'production' && !hasMigrationCredentials) {
            throw new Error('Production migrations require a dedicated DB_MIGRATION_USER and DB_MIGRATION_PASSWORD.');
        }
        const pool = mysql.createPool({
            host: process.env.DB_HOST,
            user: process.env.DB_MIGRATION_USER || process.env.DB_USER,
            password: process.env.DB_MIGRATION_PASSWORD || process.env.DB_PASSWORD,
            database: process.env.DB_NAME,
            ...getDatabaseTlsOptions(),
        });

        const [medicalRecordColumns] = await pool.query('SHOW COLUMNS FROM medical_records');
        const medicalRecordColumnNames = medicalRecordColumns.map((column) => column.Field);
        const medicalRecordAdditions = [
            ['symptoms', 'TEXT NULL'],
            ['clinical_observations', 'TEXT NULL'],
            ['treatment', 'TEXT NULL'],
            ['created_by', 'INT NULL'],
            ['updated_by', 'INT NULL'],
            ['updated_at', 'TIMESTAMP NULL DEFAULT NULL'],
        ];
        for (const [columnName, definition] of medicalRecordAdditions) {
            if (!medicalRecordColumnNames.includes(columnName)) {
                await pool.query(`ALTER TABLE medical_records ADD COLUMN ${columnName} ${definition}`);
            }
        }

        const [medicalRecordConstraints] = await pool.query(`
            SELECT CONSTRAINT_NAME
            FROM information_schema.KEY_COLUMN_USAGE
            WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'medical_records'
        `);
        const medicalRecordConstraintNames = medicalRecordConstraints.map((constraint) => constraint.CONSTRAINT_NAME);
        if (!medicalRecordConstraintNames.includes('fk_medical_records_created_by')) {
            await pool.query(`
                ALTER TABLE medical_records
                ADD CONSTRAINT fk_medical_records_created_by
                FOREIGN KEY (created_by) REFERENCES users(user_id) ON DELETE SET NULL
            `);
        }
        if (!medicalRecordConstraintNames.includes('fk_medical_records_updated_by')) {
            await pool.query(`
                ALTER TABLE medical_records
                ADD CONSTRAINT fk_medical_records_updated_by
                FOREIGN KEY (updated_by) REFERENCES users(user_id) ON DELETE SET NULL
            `);
        }
        await pool.query(`
            CREATE TABLE IF NOT EXISTS medical_record_audit (
                audit_id INT AUTO_INCREMENT PRIMARY KEY,
                record_id INT NOT NULL,
                action ENUM('created', 'updated') NOT NULL,
                actor_user_id INT NOT NULL,
                changed_fields JSON DEFAULT NULL,
                occurred_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                FOREIGN KEY (record_id) REFERENCES medical_records(record_id) ON DELETE CASCADE,
                FOREIGN KEY (actor_user_id) REFERENCES users(user_id) ON DELETE RESTRICT,
                INDEX idx_medical_record_audit_record (record_id, occurred_at)
            )
        `);
        const [medicalRecordAuditColumns] = await pool.query('SHOW COLUMNS FROM medical_record_audit');
        if (!medicalRecordAuditColumns.some((column) => column.Field === 'changed_fields')) {
            await pool.query('ALTER TABLE medical_record_audit ADD COLUMN changed_fields JSON NULL AFTER actor_user_id');
        }
        await pool.query(`
            CREATE TABLE IF NOT EXISTS security_audit_log (
                audit_id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
                actor_user_id INT DEFAULT NULL,
                action VARCHAR(80) NOT NULL,
                target_type VARCHAR(50) NOT NULL,
                target_id BIGINT UNSIGNED DEFAULT NULL,
                metadata JSON DEFAULT NULL,
                created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
                FOREIGN KEY (actor_user_id) REFERENCES users(user_id) ON DELETE SET NULL,
                INDEX idx_security_audit_actor_time (actor_user_id, created_at),
                INDEX idx_security_audit_target_time (target_type, target_id, created_at)
            )
        `);
        const [medicalRecordIndexes] = await pool.query('SHOW INDEX FROM medical_records');
        if (!medicalRecordIndexes.some((index) => index.Key_name === 'idx_medical_records_student_created')) {
            await pool.query(
                'CREATE INDEX idx_medical_records_student_created ON medical_records (student_id, created_at)'
            );
        }

        await pool.query(`
            CREATE TABLE IF NOT EXISTS notifications (
                notification_id INT AUTO_INCREMENT PRIMARY KEY,
                user_id INT NOT NULL,
                message TEXT NOT NULL,
                is_read BOOLEAN DEFAULT FALSE,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                FOREIGN KEY (user_id) REFERENCES users(user_id) ON DELETE CASCADE
            )
        `);

        const [notificationColumns] = await pool.query('SHOW COLUMNS FROM notifications');
        const notificationColumnNames = notificationColumns.map((column) => column.Field);
        const notificationAdditions = [
            ['appointment_id', 'INT NULL'],
            ['type', "VARCHAR(50) NOT NULL DEFAULT 'general'"],
            ['read_at', 'TIMESTAMP NULL DEFAULT NULL'],
            ['dedupe_key', 'VARCHAR(191) NULL'],
        ];
        for (const [columnName, definition] of notificationAdditions) {
            if (!notificationColumnNames.includes(columnName)) {
                await pool.query(`ALTER TABLE notifications ADD COLUMN ${columnName} ${definition}`);
            }
        }
        const [notificationConstraints] = await pool.query(`
            SELECT CONSTRAINT_NAME
            FROM information_schema.KEY_COLUMN_USAGE
            WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'notifications'
        `);
        if (!notificationConstraints.some((constraint) => constraint.CONSTRAINT_NAME === 'fk_notifications_appointment')) {
            await pool.query(`
                ALTER TABLE notifications
                ADD CONSTRAINT fk_notifications_appointment
                FOREIGN KEY (appointment_id) REFERENCES appointments(appointment_id) ON DELETE SET NULL
            `);
        }

        await pool.query(`
            CREATE TABLE IF NOT EXISTS appointment_history (
                history_id INT AUTO_INCREMENT PRIMARY KEY,
                appointment_id INT NOT NULL,
                action ENUM('status_changed', 'rescheduled') NOT NULL,
                previous_status ENUM('pending', 'confirmed', 'rejected', 'cancelled', 'completed') DEFAULT NULL,
                new_status ENUM('pending', 'confirmed', 'rejected', 'cancelled', 'completed') DEFAULT NULL,
                previous_slot_id INT DEFAULT NULL,
                new_slot_id INT DEFAULT NULL,
                changed_by INT NOT NULL,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                FOREIGN KEY (appointment_id) REFERENCES appointments(appointment_id) ON DELETE CASCADE,
                FOREIGN KEY (previous_slot_id) REFERENCES time_slots(slot_id) ON DELETE RESTRICT,
                FOREIGN KEY (new_slot_id) REFERENCES time_slots(slot_id) ON DELETE RESTRICT,
                FOREIGN KEY (changed_by) REFERENCES users(user_id) ON DELETE RESTRICT,
                INDEX idx_appointment_history_appointment (appointment_id, created_at)
            )
        `);

        const [studentDuplicates] = await pool.query(`
            SELECT user_id
            FROM students
            GROUP BY user_id
            HAVING COUNT(*) > 1
            LIMIT 1
        `);
        if (studentDuplicates.length === 0) {
            const [studentIndexes] = await pool.query('SHOW INDEX FROM students');
            if (!studentIndexes.some((index) => index.Column_name === 'user_id' && Number(index.Non_unique) === 0)) {
                await pool.query('CREATE UNIQUE INDEX uq_students_user_id ON students (user_id)');
            }
        }

        const [staffDuplicates] = await pool.query(`
            SELECT user_id
            FROM staff
            GROUP BY user_id
            HAVING COUNT(*) > 1
            LIMIT 1
        `);
        if (staffDuplicates.length === 0) {
            const [staffIndexes] = await pool.query('SHOW INDEX FROM staff');
            if (!staffIndexes.some((index) => index.Column_name === 'user_id' && Number(index.Non_unique) === 0)) {
                await pool.query('CREATE UNIQUE INDEX uq_staff_user_id ON staff (user_id)');
            }
        }

        const [notificationIndexes] = await pool.query('SHOW INDEX FROM notifications');
        if (!notificationIndexes.some((index) => index.Key_name === 'idx_notifications_user_read')) {
            await pool.query(
                'CREATE INDEX idx_notifications_user_read ON notifications (user_id, is_read, created_at)'
            );
        }
        if (!notificationIndexes.some((index) => index.Key_name === 'uq_notifications_dedupe_key')) {
            await pool.query('CREATE UNIQUE INDEX uq_notifications_dedupe_key ON notifications (dedupe_key)');
        }

        const [indexes] = await pool.query('SHOW INDEX FROM appointments');
        const hasNonUniqueSlotIndex = indexes.some((index) =>
            index.Column_name === 'slot_id' && Number(index.Non_unique) === 1
        );
        if (!hasNonUniqueSlotIndex) {
            await pool.query('CREATE INDEX idx_appointments_slot_id ON appointments (slot_id)');
        }

        const uniqueSlotIndex = indexes.find((index) =>
            index.Key_name !== 'PRIMARY'
            && index.Column_name === 'slot_id'
            && Number(index.Non_unique) === 0
        );
        if (uniqueSlotIndex) {
            const indexName = uniqueSlotIndex.Key_name.replace(/`/g, '``');
            await pool.query(`ALTER TABLE appointments DROP INDEX \`${indexName}\``);
        }

        const [statusColumns] = await pool.query("SHOW COLUMNS FROM appointments LIKE 'status'");
        if (!statusColumns[0].Type.includes("'rejected'")) {
            await pool.query(`
                ALTER TABLE appointments
                MODIFY COLUMN status ENUM('pending', 'confirmed', 'rejected', 'cancelled', 'completed')
                NULL DEFAULT 'pending'
            `);
        }

        const [appointmentColumns] = await pool.query('SHOW COLUMNS FROM appointments');
        const appointmentColumnNames = appointmentColumns.map((column) => column.Field);
        const appointmentAdditions = [
            ['symptoms', 'TEXT NULL'],
            ['additional_notes', 'TEXT NULL'],
            ['admin_remarks', 'TEXT NULL'],
        ];
        for (const [columnName, definition] of appointmentAdditions) {
            if (!appointmentColumnNames.includes(columnName)) {
                await pool.query(`ALTER TABLE appointments ADD COLUMN ${columnName} ${definition}`);
            }
        }

        await pool.query(`
            CREATE TABLE IF NOT EXISTS appointment_reminders (
                reminder_id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
                appointment_id INT NOT NULL,
                reminder_at DATETIME NOT NULL,
                status ENUM('pending', 'sent', 'cancelled') NOT NULL DEFAULT 'pending',
                sent_at DATETIME NULL DEFAULT NULL,
                created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
                updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
                CONSTRAINT uq_appointment_reminders_appointment UNIQUE (appointment_id),
                FOREIGN KEY (appointment_id) REFERENCES appointments(appointment_id) ON DELETE CASCADE,
                INDEX idx_appointment_reminders_due (status, reminder_at)
            )
        `);

        await pool.query(`
            CREATE TABLE IF NOT EXISTS clinic_settings (
                setting_key VARCHAR(50) PRIMARY KEY,
                setting_value VARCHAR(100) NOT NULL,
                updated_by INT DEFAULT NULL,
                updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
                FOREIGN KEY (updated_by) REFERENCES users(user_id) ON DELETE SET NULL
            )
        `);
        await pool.query(`
            INSERT IGNORE INTO clinic_settings (setting_key, setting_value) VALUES
                ('opening_time', '08:00'),
                ('closing_time', '17:00'),
                ('appointment_duration_minutes', '30'),
                ('max_daily_appointments', '50')
        `);
        const [staffColumns] = await pool.query('SHOW COLUMNS FROM staff');
        const staffColumnNames = staffColumns.map((column) => column.Field);
        if (!staffColumnNames.includes('contact_number')) {
            await pool.query('ALTER TABLE staff ADD COLUMN contact_number VARCHAR(20) NULL AFTER last_name');
        }
        if (!staffColumnNames.includes('position')) {
            await pool.query("ALTER TABLE staff ADD COLUMN position VARCHAR(50) NOT NULL DEFAULT 'Clinic Staff' AFTER contact_number");
        }
        await pool.query(`
            CREATE TABLE IF NOT EXISTS staff_schedules (
                schedule_id INT AUTO_INCREMENT PRIMARY KEY,
                staff_id INT NOT NULL,
                day_of_week TINYINT UNSIGNED NOT NULL,
                start_time TIME NOT NULL,
                end_time TIME NOT NULL,
                break_start TIME NULL,
                break_end TIME NULL,
                effective_date DATE NOT NULL,
                notes TEXT NULL,
                is_active BOOLEAN NOT NULL DEFAULT TRUE,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
                FOREIGN KEY (staff_id) REFERENCES staff(staff_id) ON DELETE CASCADE,
                CONSTRAINT uq_staff_schedules_staff_day UNIQUE (staff_id, day_of_week),
                INDEX idx_staff_schedules_effective (day_of_week, effective_date, is_active)
            )
        `);
        const [timeSlotColumns] = await pool.query('SHOW COLUMNS FROM time_slots');
        if (!timeSlotColumns.some((column) => column.Field === 'schedule_id')) {
            await pool.query('ALTER TABLE time_slots ADD COLUMN schedule_id INT NULL AFTER staff_id');
        }
        const [timeSlotIndexes] = await pool.query('SHOW INDEX FROM time_slots');
        if (!timeSlotIndexes.some((index) => index.Key_name === 'idx_time_slots_schedule')) {
            await pool.query('CREATE INDEX idx_time_slots_schedule ON time_slots (schedule_id)');
        }
        const [timeSlotConstraints] = await pool.query(`
            SELECT CONSTRAINT_NAME
            FROM information_schema.KEY_COLUMN_USAGE
            WHERE TABLE_SCHEMA = DATABASE()
              AND TABLE_NAME = 'time_slots'
              AND COLUMN_NAME = 'schedule_id'
              AND REFERENCED_TABLE_NAME = 'staff_schedules'
        `);
        if (!timeSlotConstraints.length) {
            await pool.query(`
                ALTER TABLE time_slots
                ADD CONSTRAINT fk_time_slots_staff_schedule
                FOREIGN KEY (schedule_id) REFERENCES staff_schedules(schedule_id) ON DELETE SET NULL
            `);
        }
        await pool.query(`
            CREATE TABLE IF NOT EXISTS reschedule_requests (
                request_id INT AUTO_INCREMENT PRIMARY KEY,
                appointment_id INT NOT NULL,
                requested_slot_id INT NOT NULL,
                reason TEXT,
                status ENUM('pending', 'approved', 'rejected') NOT NULL DEFAULT 'pending',
                requested_by INT NOT NULL,
                reviewed_by INT DEFAULT NULL,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                reviewed_at TIMESTAMP NULL DEFAULT NULL,
                FOREIGN KEY (appointment_id) REFERENCES appointments(appointment_id) ON DELETE CASCADE,
                FOREIGN KEY (requested_slot_id) REFERENCES time_slots(slot_id) ON DELETE RESTRICT,
                FOREIGN KEY (requested_by) REFERENCES users(user_id) ON DELETE RESTRICT,
                FOREIGN KEY (reviewed_by) REFERENCES users(user_id) ON DELETE SET NULL,
                INDEX idx_reschedule_requests_status (status, created_at)
            )
        `);

        const [userColumns] = await pool.query("SHOW COLUMNS FROM users");
        if (!userColumns.some((column) => column.Field === 'account_status')) {
            await pool.query(
                "ALTER TABLE users ADD COLUMN account_status ENUM('active', 'inactive') NOT NULL DEFAULT 'active' AFTER profile_picture_url"
            );
        }
        if (!userColumns.some((column) => column.Field === 'password_changed_at')) {
            await pool.query(
                'ALTER TABLE users ADD COLUMN password_changed_at TIMESTAMP NULL DEFAULT NULL AFTER account_status'
            );
        }
        if (!userColumns.some((column) => column.Field === 'auth_version')) {
            await pool.query(
                'ALTER TABLE users ADD COLUMN auth_version INT UNSIGNED NOT NULL DEFAULT 0 AFTER password_changed_at'
            );
        }
        await pool.query(
            'CREATE INDEX IF NOT EXISTS idx_users_role_status ON users (role, account_status)'
        ).catch(async () => {
            const [indexes] = await pool.query('SHOW INDEX FROM users');
            if (!indexes.some((index) => index.Key_name === 'idx_users_role_status')) {
                await pool.query('CREATE INDEX idx_users_role_status ON users (role, account_status)');
            }
        });

        console.log('Database migration completed. Existing appointment records were preserved.');
        await pool.end();
    } catch (error) {
        console.error("Migration failed:", error);
        process.exit(1);
    }
}

migrate();
