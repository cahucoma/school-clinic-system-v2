const pool = require('../config/db');
const { isValidIsoDate } = require('../utils/validation');

const REPORT_STATUSES = new Set(['all', 'pending', 'confirmed', 'rejected', 'completed', 'cancelled']);
const REPORT_PERIODS = {
    daily: "DATE_FORMAT(t.slot_date, '%Y-%m-%d')",
    weekly: "DATE_FORMAT(DATE_SUB(t.slot_date, INTERVAL WEEKDAY(t.slot_date) DAY), '%Y-%m-%d')",
    monthly: "DATE_FORMAT(t.slot_date, '%Y-%m')",
};
const APPOINTMENT_STATUS_KEYS = ['pending', 'confirmed', 'completed', 'cancelled', 'rejected'];

function isValidReportRange(from, to) {
    if (!isValidIsoDate(from) || !isValidIsoDate(to) || from > to) return false;
    const days = (Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86400000;
    return days <= 366;
}

function count(value) {
    return Number(value || 0);
}

function getStatusCounts(row) {
    return Object.fromEntries(APPOINTMENT_STATUS_KEYS.map((status) => [status, count(row[status])]));
}

function sumStatusCounts(statusCounts) {
    return APPOINTMENT_STATUS_KEYS.reduce((total, status) => total + statusCounts[status], 0);
}

function assertReportTotalMatchesStatuses(total, statusCounts) {
    if (count(total) !== sumStatusCounts(statusCounts)) {
        throw new Error('Appointment report contains records without a recognized status.');
    }
}

function buildReportSummary(appointmentRow, registeredStudents) {
    const statusCounts = getStatusCounts(appointmentRow);
    assertReportTotalMatchesStatuses(appointmentRow.total, statusCounts);
    return {
        registeredStudents: count(registeredStudents),
        totalAppointments: sumStatusCounts(statusCounts),
        pendingAppointments: statusCounts.pending,
        approvedAppointments: statusCounts.confirmed,
        completedAppointments: statusCounts.completed,
        cancelledAppointments: statusCounts.cancelled,
        rejectedAppointments: statusCounts.rejected,
        statusCounts,
    };
}

exports.getReports = async (req, res) => {
    const { from, to } = req.query || {};
    const period = req.query?.period || 'daily';
    const status = req.query?.status || 'all';
    if (!isValidReportRange(from, to)
        || !Object.prototype.hasOwnProperty.call(REPORT_PERIODS, period)
        || !REPORT_STATUSES.has(status)) {
        return res.status(400).json({ message: 'Enter a valid report date range, period, and appointment status.' });
    }

    res.setHeader('Cache-Control', 'no-store');
    const trendFilters = ['t.slot_date BETWEEN ? AND ?'];
    const trendParams = [from, to];
    if (status !== 'all') {
        trendFilters.push('a.status = ?');
        trendParams.push(status);
    }

    try {
        const [studentResult, summaryResult, trendResult] = await Promise.all([
            pool.query('SELECT COUNT(*) AS registered_students FROM students'),
            pool.query(`
                SELECT COUNT(*) AS total,
                       COALESCE(SUM(a.status = 'pending'), 0) AS pending,
                       COALESCE(SUM(a.status = 'confirmed'), 0) AS confirmed,
                       COALESCE(SUM(a.status = 'rejected'), 0) AS rejected,
                       COALESCE(SUM(a.status = 'completed'), 0) AS completed,
                       COALESCE(SUM(a.status = 'cancelled'), 0) AS cancelled
                FROM appointments a
                JOIN time_slots t ON t.slot_id = a.slot_id
                WHERE t.slot_date BETWEEN ? AND ?
            `, [from, to]),
            pool.query(`
                SELECT ${REPORT_PERIODS[period]} AS period,
                       COUNT(*) AS total,
                       COALESCE(SUM(a.status = 'pending'), 0) AS pending,
                       COALESCE(SUM(a.status = 'confirmed'), 0) AS confirmed,
                       COALESCE(SUM(a.status = 'rejected'), 0) AS rejected,
                       COALESCE(SUM(a.status = 'completed'), 0) AS completed,
                       COALESCE(SUM(a.status = 'cancelled'), 0) AS cancelled
                FROM appointments a
                JOIN time_slots t ON t.slot_id = a.slot_id
                WHERE ${trendFilters.join(' AND ')}
                GROUP BY period
                ORDER BY period
            `, trendParams),
        ]);
        const [studentRows] = studentResult;
        const [summaryRows] = summaryResult;
        const [trendRows] = trendResult;
        const summary = buildReportSummary(summaryRows[0], studentRows[0].registered_students);
        const trends = trendRows.map((row) => {
            const statusCounts = getStatusCounts(row);
            assertReportTotalMatchesStatuses(row.total, statusCounts);
            return {
                period: row.period,
                total: sumStatusCounts(statusCounts),
                ...statusCounts,
            };
        });

        return res.json({
            filters: { from, to, period, status },
            summary: {
                registeredStudents: summary.registeredStudents,
                totalAppointments: summary.totalAppointments,
                pendingAppointments: summary.pendingAppointments,
                approvedAppointments: summary.approvedAppointments,
                completedAppointments: summary.completedAppointments,
                cancelledAppointments: summary.cancelledAppointments,
                rejectedAppointments: summary.rejectedAppointments,
            },
            trends,
            statusBreakdown: Object.entries(summary.statusCounts).map(([key, value]) => ({
                status: key,
                count: value,
            })),
            reasonReport: {
                available: false,
                message: 'Visit reasons are free text and may contain sensitive health details, so they are excluded from aggregate reports.',
            },
        });
    } catch (error) {
        console.error('Admin report query error:', error);
        return res.status(500).json({ message: 'Unable to generate appointment reports.' });
    }
};

exports.buildReportSummary = buildReportSummary;
exports.isValidReportRange = isValidReportRange;
