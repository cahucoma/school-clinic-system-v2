const test = require('node:test');
const assert = require('node:assert/strict');
const pool = require('../config/db');
const { isValidRecordContent, updateRecord } = require('../controllers/recordController');
const { isValidMedicalText } = require('../utils/validation');

test('consultations require a bounded diagnosis and accept optional clinical fields', () => {
    assert.equal(isValidRecordContent({ diagnosis: 'Assessment' }), true);
    assert.equal(isValidRecordContent({
        diagnosis: ' Assessment ',
        symptoms: 'Headache',
        clinicalObservations: 'Temperature recorded',
        treatment: 'Rest and follow-up',
        prescription: 'As prescribed',
        notes: '',
    }), true);
    assert.equal(isValidRecordContent({ diagnosis: '   ' }), false);
    assert.equal(isValidRecordContent({ diagnosis: 'x'.repeat(4001) }), false);
});

test('medical text validation rejects non-text and oversized inputs', () => {
    assert.equal(isValidMedicalText(null, 4000), true);
    assert.equal(isValidMedicalText(42, 4000), false);
    assert.equal(isValidMedicalText('x'.repeat(4001), 4000), false);
});

test('all medical record routes are behind authenticated staff-only router guards', () => {
    const router = require('../routes/recordRoutes');
    const routerGuards = router.stack.filter((layer) => !layer.route);
    const routes = router.stack.filter((layer) => layer.route);

    assert.equal(routerGuards.length, 3);
    assert.equal(routerGuards[1].handle.name, 'verifyToken');
    assert.equal(routerGuards[2].handle.name, 'authorizeRole');
    assert.deepEqual(
        routes.map((layer) => `${Object.keys(layer.route.methods)[0].toUpperCase()} ${layer.route.path}`).sort(),
        ['GET /students', 'GET /students/:studentId', 'POST /add', 'PUT /:recordId'].sort()
    );
    assert.equal(routes.every((layer) => layer.route.stack.length === 1), true);

    const responseHeaders = {};
    let cacheMiddlewareContinued = false;
    routerGuards[0].handle({}, {
        setHeader(name, value) {
            responseHeaders[name] = value;
        },
    }, () => {
        cacheMiddlewareContinued = true;
    });
    assert.equal(cacheMiddlewareContinued, true);
    assert.equal(responseHeaders['Cache-Control'], 'no-store');
    assert.equal(responseHeaders.Pragma, 'no-cache');

    const studentRouter = require('../routes/studentRoutes');
    assert.equal(studentRouter.stack.some((layer) => layer.route?.path === '/me/medical-history'), false);
});

test('a different provider cannot update or audit another provider medical record', async () => {
    const previousGetConnection = pool.getConnection;
    const statements = [];
    const connection = {
        async beginTransaction() {},
        async rollback() {},
        release() {},
        async query(sql) {
            statements.push(sql);
            if (sql.includes('FROM medical_records m')) {
                return [[{
                    record_id: 7,
                    provider_user_id: 100,
                    diagnosis: 'Assessment',
                    prescription: null,
                    notes: null,
                    symptoms: null,
                    clinical_observations: null,
                    treatment: null,
                }]];
            }
            throw new Error('Unexpected database query.');
        },
    };
    pool.getConnection = async () => connection;
    const response = {
        statusCode: null,
        body: null,
        status(code) {
            this.statusCode = code;
            return this;
        },
        json(body) {
            this.body = body;
            return this;
        },
    };

    try {
        await updateRecord({
            params: { recordId: '7' },
            body: { diagnosis: 'Updated assessment' },
            user: { userId: 101 },
        }, response);
        assert.equal(response.statusCode, 404);
        assert.equal(statements.some((sql) => /^\s*UPDATE\s+medical_records/i.test(sql)), false);
        assert.equal(statements.some((sql) => /^\s*INSERT\s+INTO\s+medical_record_audit/i.test(sql)), false);
    } finally {
        pool.getConnection = previousGetConnection;
    }
});
