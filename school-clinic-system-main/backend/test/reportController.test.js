const test = require('node:test');
const assert = require('node:assert/strict');
const pool = require('../config/db');
const reportController = require('../controllers/reportController');

function createResponse() {
    return {
        statusCode: null,
        body: null,
        headers: {},
        status(code) {
            this.statusCode = code;
            return this;
        },
        setHeader(name, value) {
            this.headers[name] = value;
        },
        json(body) {
            this.body = body;
            return this;
        },
    };
}

test('report calculations match aggregate database results without returning patient details', async () => {
    const originalQuery = pool.query;
    const databaseQueries = [];
    pool.query = async (sql, params) => {
        databaseQueries.push({ sql, params });
        if (sql.includes('registered_students')) return [[{ registered_students: '120' }], []];
        if (sql.includes('GROUP BY period')) {
            return [[{
                period: '2026-11',
                total: '10',
                pending: '2',
                confirmed: '3',
                rejected: '1',
                completed: '3',
                cancelled: '1',
            }], []];
        }
        if (sql.includes('AS total,') && sql.includes('FROM appointments')) {
            return [[{
                total: '10',
                pending: '2',
                confirmed: '3',
                rejected: '1',
                completed: '3',
                cancelled: '1',
            }], []];
        }
        if (sql.includes('AS totalVisits')) {
            return [[{
                totalVisits: '6',
                uniqueStudents: '4',
                oneVisitStudents: '2',
                twoToThreeVisitStudents: '1',
                fourPlusVisitStudents: '1',
            }], []];
        }
        return [[], []];
    };

    try {
        const response = createResponse();
        await reportController.getReports({
            query: { from: '2026-11-01', to: '2026-11-30', period: 'monthly', status: 'all' },
        }, response);

        assert.deepEqual(response.body.summary, {
            registeredStudents: 120,
            totalAppointments: 10,
            pendingAppointments: 2,
            approvedAppointments: 3,
            completedAppointments: 3,
            cancelledAppointments: 1,
            rejectedAppointments: 1,
        });
        assert.deepEqual(response.body.studentVisits, {
            totalVisits: 6,
            uniqueStudents: 4,
            oneVisitStudents: 2,
            twoToThreeVisitStudents: 1,
            fourPlusVisitStudents: 1,
        });
        assert.equal(response.body.trends[0].total, 10);
        assert.equal(response.body.statusBreakdown.reduce((sum, item) => sum + item.count, 0), 10);
        assert.equal(response.body.reasonReport.available, false);
        assert.equal(JSON.stringify(response.body).includes('student_id'), false);
        assert.equal(JSON.stringify(response.body).includes('student_number'), false);
        assert.equal(databaseQueries.every(({ sql }) => !/\breason\b|medical_records/i.test(sql)), true);
        assert.equal(response.headers['Cache-Control'], 'no-store');
    } finally {
        pool.query = originalQuery;
    }
});

test('report filters reject invalid or oversized date ranges before querying data', async () => {
    const originalQuery = pool.query;
    let queryCount = 0;
    pool.query = async () => {
        queryCount += 1;
        return [[], []];
    };
    try {
        const response = createResponse();
        await reportController.getReports({
            query: { from: '2026-02-02', to: '2026-01-01', period: 'daily', status: 'all' },
        }, response);
        assert.equal(response.statusCode, 400);
        assert.equal(queryCount, 0);
    } finally {
        pool.query = originalQuery;
    }
});

test('reports endpoint is accessible only to authenticated administrators', () => {
    const router = require('../routes/adminRoutes');
    const reportsRoute = router.stack.find((layer) => layer.route?.path === '/reports');
    assert.ok(reportsRoute);
    assert.equal(reportsRoute.route.stack[0].handle.name, 'verifyToken');
    assert.equal(reportsRoute.route.stack[1].handle.name, 'authorizeRole');
});

test('PDF and XLSX exports contain the aggregate totals returned by report queries', async () => {
    const { buildReportSheets, createPdfDocument, createXlsxBlob } =
        await import('../../frontend/src/utils/reportExports.js');
    const report = {
        filters: { from: '2026-11-01', to: '2026-11-30', period: 'monthly', status: 'all' },
        summary: {
            registeredStudents: 120,
            totalAppointments: 10,
            pendingAppointments: 2,
            approvedAppointments: 3,
            completedAppointments: 3,
            cancelledAppointments: 1,
            rejectedAppointments: 1,
        },
        trends: [{
            period: '2026-11',
            total: 10,
            pending: 2,
            confirmed: 3,
            rejected: 1,
            completed: 3,
            cancelled: 1,
        }],
        statusBreakdown: [
            { status: 'pending', count: 2 },
            { status: 'confirmed', count: 3 },
            { status: 'rejected', count: 1 },
            { status: 'completed', count: 3 },
            { status: 'cancelled', count: 1 },
        ],
        studentVisits: {
            totalVisits: 6,
            uniqueStudents: 4,
            oneVisitStudents: 2,
            twoToThreeVisitStudents: 1,
            fourPlusVisitStudents: 1,
        },
        reasonReport: { message: 'Sensitive free-text visit reasons excluded.' },
    };

    const sheets = buildReportSheets(report);
    assert.deepEqual(sheets[0].rows[5], ['Total appointments', 10]);
    assert.deepEqual(sheets[1].rows[1], ['2026-11', 10, 2, 3, 1, 3, 1]);
    assert.deepEqual(sheets[3].rows[1], ['Completed clinic visits', 6]);

    const xlsx = createXlsxBlob(report);
    assert.equal(xlsx.type, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    assert.equal(Buffer.from(await xlsx.arrayBuffer()).subarray(0, 2).toString(), 'PK');

    const pdf = createPdfDocument(report);
    assert.match(pdf.output(), /^%PDF-/);
});
