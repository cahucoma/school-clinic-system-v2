const pool = require('../config/db');
const { isValidMedicalText } = require('../utils/validation');
const {
    NOTIFICATION_TYPES,
    createNotification,
} = require('../services/notificationService');
const { syncAppointmentReminder } = require('../services/appointmentReminder');

const MEDICAL_TEXT_FIELDS = [
    'diagnosis',
    'prescription',
    'notes',
    'symptoms',
    'clinicalObservations',
    'treatment',
];
const REQUIRED_MEDICAL_FIELDS = new Set(['diagnosis']);
const MAX_MEDICAL_TEXT_LENGTH = 4000;
const MEDICAL_COLUMNS = {
    diagnosis: 'diagnosis',
    prescription: 'prescription',
    notes: 'notes',
    symptoms: 'symptoms',
    clinicalObservations: 'clinical_observations',
    treatment: 'treatment',
};

function isValidRecordContent(body) {
    return MEDICAL_TEXT_FIELDS.every((field) =>
        isValidMedicalText(body[field], MAX_MEDICAL_TEXT_LENGTH, REQUIRED_MEDICAL_FIELDS.has(field))
    );
}

function recordContentValues(body) {
    return MEDICAL_TEXT_FIELDS.map((field) => {
        const value = body[field];
        return typeof value === 'string' && value.trim() ? value.trim() : null;
    });
}

function parsePositiveId(value) {
    if (typeof value === 'number') {
        return Number.isSafeInteger(value) && value > 0 ? value : null;
    }
    if (typeof value !== 'string' || !/^[1-9]\d*$/.test(value)) return null;
    const parsed = Number(value);
    return Number.isSafeInteger(parsed) ? parsed : null;
}

function getSearchTerm(value) {
    if (typeof value !== 'string') return null;
    const search = value.trim();
    return search.length >= 2 && search.length <= 100 ? search : null;
}

exports.createRecord = async (req, res) => {
    const body = req.body || {};
    const studentId = parsePositiveId(body.studentId);
    const appointmentId = parsePositiveId(body.appointmentId);
    if (!studentId || !appointmentId
        || !isValidRecordContent(body)) {
        return res.status(400).json({ message: 'Enter valid appointment details and medical record fields.' });
    }

    let connection;
    try {
        connection = await pool.getConnection();
        await connection.beginTransaction();

        try {
            const [appointments] = await connection.query(`
                SELECT a.appointment_id, a.status, a.slot_id,
                       DATE_FORMAT(t.slot_date, '%Y-%m-%d') AS slot_date,
                       TIME_FORMAT(t.end_time, '%H:%i:%s') AS end_time
                FROM appointments a
                JOIN time_slots t ON a.slot_id = t.slot_id
                JOIN staff s ON t.staff_id = s.staff_id
                WHERE a.appointment_id = ? AND a.student_id = ? AND s.user_id = ?
                FOR UPDATE
            `, [appointmentId, studentId, req.user.userId]);
            if (appointments.length === 0) {
                await connection.rollback();
                return res.status(404).json({ message: 'Appointment not found for this staff member.' });
            }
            if (appointments[0].status !== 'confirmed') {
                await connection.rollback();
                return res.status(409).json({ message: 'Only confirmed appointments can be completed.' });
            }
            const [timeState] = await connection.query(
                'SELECT (? < CURRENT_DATE() OR (? = CURRENT_DATE() AND ? <= CURRENT_TIME())) AS has_passed',
                [appointments[0].slot_date, appointments[0].slot_date, appointments[0].end_time]
            );
            if (!timeState[0].has_passed) {
                await connection.rollback();
                return res.status(409).json({ message: 'The appointment can only be completed after its scheduled end time.' });
            }

            const [diagnosis, prescription, notes, symptoms, clinicalObservations, treatment] = recordContentValues(body);
            const [insertResult] = await connection.query(`
                INSERT INTO medical_records
                    (student_id, appointment_id, diagnosis, prescription, notes,
                     symptoms, clinical_observations, treatment, created_by)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
            `, [
                studentId, appointmentId, diagnosis, prescription, notes,
                symptoms, clinicalObservations, treatment, req.user.userId,
            ]);
            await connection.query(
                `INSERT INTO medical_record_audit
                    (record_id, action, actor_user_id, changed_fields)
                 VALUES (?, 'created', ?, ?)`,
                [
                    insertResult.insertId,
                    req.user.userId,
                    JSON.stringify(MEDICAL_TEXT_FIELDS.filter((_, index) => [
                        diagnosis, prescription, notes, symptoms, clinicalObservations, treatment,
                    ][index] !== null)),
                ]
            );

            const [updateResult] = await connection.query(
                'UPDATE appointments SET status = ? WHERE appointment_id = ? AND status = ?',
                ['completed', appointmentId, 'confirmed']
            );
            if (updateResult.affectedRows !== 1) {
                await connection.rollback();
                return res.status(409).json({ message: 'This appointment cannot be completed.' });
            }
            await syncAppointmentReminder(connection, appointmentId);

            await connection.query(`
                INSERT INTO appointment_history
                    (appointment_id, action, previous_status, new_status, previous_slot_id, new_slot_id, changed_by)
                VALUES (?, 'status_changed', 'confirmed', 'completed', ?, ?, ?)
            `, [appointmentId, appointments[0].slot_id, appointments[0].slot_id, req.user.userId]);

            const [studentUser] = await connection.query(`
                SELECT st.user_id
                FROM appointments a
                JOIN students st ON st.student_id = a.student_id
                WHERE a.appointment_id = ?
                LIMIT 1
            `, [appointmentId]);
            if (studentUser.length > 0) {
                await createNotification(connection, {
                    userId: studentUser[0].user_id,
                    appointmentId,
                    type: NOTIFICATION_TYPES.APPOINTMENT_COMPLETED,
                    message: 'Your clinic appointment has been completed.',
                    dedupeKey: `appointment:${appointmentId}:completed:record:${insertResult.insertId}:user:${studentUser[0].user_id}`,
                });
            }

            await connection.commit();
            res.status(201).json({ message: 'Medical record created successfully' });
        } catch (error) {
            await connection.rollback();
            if (error.code === 'ER_DUP_ENTRY') {
                return res.status(409).json({ message: 'A medical record already exists for this appointment.' });
            }
            throw error;
        }
    } catch (error) {
        console.error('Error creating medical record:', error);
        res.status(500).json({ message: 'Unable to save the medical record at this time.' });
    } finally {
        if (connection) connection.release();
    }
};

exports.searchStudents = async (req, res) => {
    const search = getSearchTerm(req.query.search);
    if (!search) {
        return res.status(400).json({ message: 'Enter between 2 and 100 characters to search patient profiles.' });
    }

    try {
        const pattern = `%${search}%`;
        const [students] = await pool.query(`
            SELECT student_id, student_number, first_name, last_name
            FROM students
            WHERE student_number LIKE ? OR first_name LIKE ? OR last_name LIKE ?
            ORDER BY last_name, first_name
            LIMIT 25
        `, [pattern, pattern, pattern]);
        res.setHeader('Cache-Control', 'no-store');
        res.json(students);
    } catch (error) {
        console.error('Error searching patient profiles:', error);
        res.status(500).json({ message: 'Unable to search patient profiles.' });
    }
};

exports.getStudentRecords = async (req, res) => {
    const studentId = parsePositiveId(req.params.studentId);
    const search = req.query.search === undefined ? null : getSearchTerm(req.query.search);
    if (!studentId || (req.query.search !== undefined && !search)) {
        return res.status(400).json({ message: 'Enter a valid patient ID and optional search term.' });
    }

    try {
        const [students] = await pool.query(`
            SELECT student_id, student_number, first_name, last_name
            FROM students
            WHERE student_id = ?
            LIMIT 1
        `, [studentId]);
        if (students.length === 0) return res.status(404).json({ message: 'Patient not found.' });

        const searchFilter = search
            ? `AND (m.symptoms LIKE ? OR m.clinical_observations LIKE ? OR m.diagnosis LIKE ?
                   OR m.prescription LIKE ? OR m.treatment LIKE ? OR m.notes LIKE ?)`
            : '';
        const values = [studentId];
        if (search) values.push(...Array(6).fill(`%${search}%`));
        const [records] = await pool.query(`
            SELECT m.record_id, m.appointment_id, m.diagnosis, m.prescription, m.notes,
                   m.symptoms, m.clinical_observations, m.treatment, m.created_at, m.updated_at,
                   DATE_FORMAT(t.slot_date, '%Y-%m-%d') AS visit_date,
                   CONCAT_WS(' ', visit_staff.first_name, visit_staff.last_name) AS attending_staff,
                   CONCAT_WS(' ', creator.first_name, creator.last_name) AS created_by_name,
                   CONCAT_WS(' ', editor.first_name, editor.last_name) AS updated_by_name
            FROM medical_records m
            JOIN appointments a ON a.appointment_id = m.appointment_id
            JOIN time_slots t ON t.slot_id = a.slot_id
            JOIN staff visit_staff ON visit_staff.staff_id = t.staff_id
            LEFT JOIN staff creator ON creator.user_id = m.created_by
            LEFT JOIN staff editor ON editor.user_id = m.updated_by
            WHERE m.student_id = ? ${searchFilter}
            ORDER BY t.slot_date DESC, m.record_id DESC
            LIMIT 100
        `, values);
        res.setHeader('Cache-Control', 'no-store');
        res.json({ student: students[0], records });
    } catch (error) {
        console.error('Error fetching patient medical history:', error);
        res.status(500).json({ message: 'Unable to fetch patient medical history.' });
    }
};

exports.updateRecord = async (req, res) => {
    const recordId = parsePositiveId(req.params.recordId);
    const body = req.body || {};
    if (!recordId || !isValidRecordContent(body)) {
        return res.status(400).json({ message: 'Enter a valid record ID and medical record fields.' });
    }

    let connection;
    try {
        connection = await pool.getConnection();
        await connection.beginTransaction();
        const [records] = await connection.query(`
            SELECT m.record_id, s.user_id AS provider_user_id,
                   m.diagnosis, m.prescription, m.notes, m.symptoms,
                   m.clinical_observations, m.treatment
            FROM medical_records m
            JOIN appointments a ON a.appointment_id = m.appointment_id
            JOIN time_slots t ON t.slot_id = a.slot_id
            JOIN staff s ON s.staff_id = t.staff_id
            WHERE m.record_id = ?
            FOR UPDATE
        `, [recordId]);
        if (records.length === 0) {
            await connection.rollback();
            return res.status(404).json({ message: 'Medical record not found.' });
        }
        if (Number(records[0].provider_user_id) !== Number(req.user.userId)) {
            await connection.rollback();
            return res.status(404).json({ message: 'Medical record not found.' });
        }

        const [diagnosis, prescription, notes, symptoms, clinicalObservations, treatment] = recordContentValues(body);
        const newValues = [diagnosis, prescription, notes, symptoms, clinicalObservations, treatment];
        const changedFields = MEDICAL_TEXT_FIELDS.filter((field, index) => (
            (records[0][MEDICAL_COLUMNS[field]] || null) !== newValues[index]
        ));
        await connection.query(`
            UPDATE medical_records
            SET diagnosis = ?, prescription = ?, notes = ?, symptoms = ?,
                clinical_observations = ?, treatment = ?, updated_by = ?, updated_at = CURRENT_TIMESTAMP
            WHERE record_id = ?
        `, [
            diagnosis, prescription, notes, symptoms, clinicalObservations,
            treatment, req.user.userId, recordId,
        ]);
        await connection.query(
            `INSERT INTO medical_record_audit
                (record_id, action, actor_user_id, changed_fields)
             VALUES (?, 'updated', ?, ?)`,
            [recordId, req.user.userId, JSON.stringify(changedFields)]
        );
        await connection.commit();
        res.json({ message: 'Medical record updated successfully.' });
    } catch (error) {
        if (connection) await connection.rollback();
        console.error('Error updating medical record:', error);
        res.status(500).json({ message: 'Unable to update the medical record at this time.' });
    } finally {
        if (connection) connection.release();
    }
};

exports.isValidRecordContent = isValidRecordContent;
