import { useCallback, useEffect, useMemo, useState } from 'react';
import {
    Bar,
    BarChart,
    CartesianGrid,
    Cell,
    Legend,
    Line,
    LineChart,
    Pie,
    PieChart,
    ResponsiveContainer,
    Tooltip,
    XAxis,
    YAxis,
} from 'recharts';
import { IconDownload, IconFileTypePdf, IconFileSpreadsheet, IconRefresh } from '@tabler/icons-react';
import api from '../utils/api';

const STATUS_OPTIONS = [
    { value: 'all', label: 'All statuses' },
    { value: 'pending', label: 'Pending' },
    { value: 'confirmed', label: 'Approved' },
    { value: 'completed', label: 'Completed' },
    { value: 'cancelled', label: 'Cancelled' },
    { value: 'rejected', label: 'Rejected' },
];
const STATUS_COLORS = {
    pending: '#f59e0b',
    confirmed: '#10b981',
    rejected: '#ef4444',
    completed: '#3b82f6',
    cancelled: '#64748b',
};
const VISIT_COLORS = ['#2563eb', '#8b5cf6', '#0d9488'];

function localDateValue(date) {
    const year = date.getFullYear();
    const month = String(date.getMonth() + 1).padStart(2, '0');
    const day = String(date.getDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
}

function getDefaultFilters() {
    const to = new Date();
    const from = new Date(to);
    from.setDate(from.getDate() - 29);
    return {
        from: localDateValue(from),
        to: localDateValue(to),
        period: 'daily',
        status: 'all',
    };
}

function downloadBlob(blob, filename) {
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    link.click();
    URL.revokeObjectURL(url);
}

const metricCards = [
    { key: 'registeredStudents', label: 'Registered students', valueClass: 'text-blue-700' },
    { key: 'totalAppointments', label: 'Total appointments', valueClass: 'text-indigo-700' },
    { key: 'pendingAppointments', label: 'Pending', valueClass: 'text-amber-700' },
    { key: 'approvedAppointments', label: 'Approved', valueClass: 'text-emerald-700' },
    { key: 'completedAppointments', label: 'Completed', valueClass: 'text-sky-700' },
    { key: 'cancelledAppointments', label: 'Cancelled', valueClass: 'text-slate-700' },
];

const statusNames = Object.fromEntries(STATUS_OPTIONS.map(({ value, label }) => [value, label]));
statusNames.rejected = 'Rejected';

export default function AdminReports() {
    const initialFilters = useMemo(getDefaultFilters, []);
    const [filters, setFilters] = useState(initialFilters);
    const [report, setReport] = useState(null);
    const [search, setSearch] = useState('');
    const [loading, setLoading] = useState(false);
    const [exporting, setExporting] = useState(false);
    const [error, setError] = useState('');

    const loadReport = useCallback(async (nextFilters) => {
        setLoading(true);
        setError('');
        try {
            const response = await api.get('/admin/reports', { params: nextFilters });
            setReport(response.data);
        } catch (requestError) {
            setError(requestError.response?.data?.message || 'Unable to load reports.');
        } finally {
            setLoading(false);
        }
    }, []);

    useEffect(() => {
        loadReport(initialFilters);
    }, [initialFilters, loadReport]);

    const filteredTrends = useMemo(() => {
        if (!report) return [];
        const searchTerm = search.trim().toLowerCase();
        return report.trends.filter((row) => !searchTerm || row.period.toLowerCase().includes(searchTerm));
    }, [report, search]);

    const filteredStatuses = useMemo(() => {
        if (!report) return [];
        const searchTerm = search.trim().toLowerCase();
        return report.statusBreakdown.filter((row) =>
            !searchTerm || statusNames[row.status].toLowerCase().includes(searchTerm)
        );
    }, [report, search]);

    const trendChartData = filteredTrends.map((row) => ({
        period: row.period,
        appointments: report.filters.status === 'all' ? row.total : row[report.filters.status],
    }));
    const visitChartData = report ? [
        { name: '1 visit', value: report.studentVisits.oneVisitStudents },
        { name: '2-3 visits', value: report.studentVisits.twoToThreeVisitStudents },
        { name: '4+ visits', value: report.studentVisits.fourPlusVisitStudents },
    ] : [];
    const exportReport = report ? {
        ...report,
        trends: filteredTrends,
        statusBreakdown: filteredStatuses,
    } : null;

    const handleApplyFilters = async (event) => {
        event.preventDefault();
        await loadReport(filters);
    };

    const handleExport = async (format) => {
        if (!exportReport) return;
        setExporting(true);
        setError('');
        const filename = `clinic-report-${report.filters.from}-to-${report.filters.to}`;
        try {
            if (format === 'pdf') {
                const { createPdfDocument } = await import('../utils/reportExports');
                createPdfDocument(exportReport).save(`${filename}.pdf`);
            } else {
                const { createXlsxBlob } = await import('../utils/reportExports');
                downloadBlob(createXlsxBlob(exportReport), `${filename}.xlsx`);
            }
        } catch (exportError) {
            console.error('Report export failed:', exportError);
            setError('Unable to export this report. Please try again.');
        } finally {
            setExporting(false);
        }
    };

    return (
        <main className="mx-auto flex min-h-screen max-w-7xl flex-col gap-6 p-4 sm:p-6 lg:p-8">
            <header className="flex flex-col justify-between gap-4 border-b border-slate-200 pb-5 sm:flex-row sm:items-end">
                <div>
                    <h1 className="text-2xl font-semibold tracking-tight text-slate-900 md:text-3xl">Reports & analytics</h1>
                    <p className="mt-1 text-sm text-slate-500">Aggregate appointment activity from clinic records.</p>
                </div>
                <div className="flex flex-wrap gap-2">
                    <button
                        type="button"
                        disabled={!report || exporting}
                        onClick={() => handleExport('pdf')}
                        className="inline-flex items-center gap-2 rounded-xl border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                    >
                        <IconFileTypePdf size={18} /> Export PDF
                    </button>
                    <button
                        type="button"
                        disabled={!report || exporting}
                        onClick={() => handleExport('xlsx')}
                        className="inline-flex items-center gap-2 rounded-xl bg-emerald-700 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-800 disabled:opacity-50"
                    >
                        <IconFileSpreadsheet size={18} /> Export Excel
                    </button>
                </div>
            </header>

            <form onSubmit={handleApplyFilters} className="grid gap-4 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm md:grid-cols-2 xl:grid-cols-6">
                <label className="text-sm font-medium text-slate-700">
                    From
                    <input
                        required
                        type="date"
                        value={filters.from}
                        onChange={(event) => setFilters((current) => ({ ...current, from: event.target.value }))}
                        className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 outline-none focus:border-blue-500"
                    />
                </label>
                <label className="text-sm font-medium text-slate-700">
                    To
                    <input
                        required
                        type="date"
                        value={filters.to}
                        onChange={(event) => setFilters((current) => ({ ...current, to: event.target.value }))}
                        className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 outline-none focus:border-blue-500"
                    />
                </label>
                <label className="text-sm font-medium text-slate-700">
                    Trend period
                    <select
                        value={filters.period}
                        onChange={(event) => setFilters((current) => ({ ...current, period: event.target.value }))}
                        className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 outline-none focus:border-blue-500"
                    >
                        <option value="daily">Daily</option>
                        <option value="weekly">Weekly</option>
                        <option value="monthly">Monthly</option>
                    </select>
                </label>
                <label className="text-sm font-medium text-slate-700">
                    Trend status
                    <select
                        value={filters.status}
                        onChange={(event) => setFilters((current) => ({ ...current, status: event.target.value }))}
                        className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 outline-none focus:border-blue-500"
                    >
                        {STATUS_OPTIONS.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
                    </select>
                </label>
                <label className="text-sm font-medium text-slate-700">
                    Search periods/statuses
                    <input
                        maxLength={100}
                        value={search}
                        onChange={(event) => setSearch(event.target.value)}
                        placeholder="e.g. 2026-11 or completed"
                        className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 outline-none focus:border-blue-500"
                    />
                </label>
                <button
                    type="submit"
                    disabled={loading}
                    className="mt-auto inline-flex items-center justify-center gap-2 rounded-xl bg-blue-700 px-4 py-2 font-semibold text-white hover:bg-blue-800 disabled:opacity-60"
                >
                    {loading ? <IconRefresh size={18} className="animate-spin" /> : <IconDownload size={18} />}
                    {loading ? 'Loading...' : 'Apply filters'}
                </button>
            </form>

            {error && <p role="alert" className="rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-700">{error}</p>}

            {report && (
                <>
                    <section aria-label="Appointment summary" className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
                        {metricCards.map((card) => (
                            <article key={card.key} className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
                                <p className="text-sm font-medium text-slate-500">{card.label}</p>
                                <p className={`mt-2 text-3xl font-bold ${card.valueClass}`}>
                                    {Number(report.summary[card.key]).toLocaleString()}
                                </p>
                                {card.key !== 'registeredStudents' && (
                                    <p className="mt-1 text-xs text-slate-400">{report.filters.from} to {report.filters.to}</p>
                                )}
                            </article>
                        ))}
                    </section>

                    <section className="grid gap-6 xl:grid-cols-2">
                        <article className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
                            <div className="mb-4">
                                <h2 className="font-semibold text-slate-800">Appointment trend</h2>
                                <p className="text-xs text-slate-500">
                                    {report.filters.period} · {report.filters.status === 'all' ? 'all statuses' : statusNames[report.filters.status].toLowerCase()}
                                </p>
                            </div>
                            <div className="h-72">
                                {trendChartData.length ? (
                                    <ResponsiveContainer width="100%" height="100%">
                                        <LineChart data={trendChartData} margin={{ top: 8, right: 12, left: -16, bottom: 8 }}>
                                            <CartesianGrid strokeDasharray="3 3" />
                                            <XAxis dataKey="period" tick={{ fontSize: 11 }} minTickGap={20} />
                                            <YAxis allowDecimals={false} />
                                            <Tooltip />
                                            <Line type="monotone" dataKey="appointments" name="Appointments" stroke="#2563eb" strokeWidth={2} dot={false} />
                                        </LineChart>
                                    </ResponsiveContainer>
                                ) : <p className="flex h-full items-center justify-center text-sm text-slate-400">No matching appointment periods.</p>}
                            </div>
                        </article>

                        <article className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
                            <h2 className="mb-4 font-semibold text-slate-800">Appointment status report</h2>
                            <div className="h-72">
                                {filteredStatuses.some((row) => row.count > 0) ? (
                                    <ResponsiveContainer width="100%" height="100%">
                                        <PieChart>
                                            <Pie data={filteredStatuses} dataKey="count" nameKey="status" cx="50%" cy="48%" outerRadius={88} label={({ status, count: value }) => `${statusNames[status]}: ${value}`}>
                                                {filteredStatuses.map((row) => <Cell key={row.status} fill={STATUS_COLORS[row.status]} />)}
                                            </Pie>
                                            <Tooltip formatter={(value, _name, item) => [value, statusNames[item.payload.status]]} />
                                            <Legend formatter={(value) => statusNames[value] || value} />
                                        </PieChart>
                                    </ResponsiveContainer>
                                ) : <p className="flex h-full items-center justify-center text-sm text-slate-400">No matching status data.</p>}
                            </div>
                        </article>
                    </section>

                    <section className="grid gap-6 xl:grid-cols-2">
                        <article className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
                            <h2 className="mb-1 font-semibold text-slate-800">Student clinic visit statistics</h2>
                            <p className="mb-4 text-xs text-slate-500">
                                {report.studentVisits.totalVisits.toLocaleString()} completed visits across {report.studentVisits.uniqueStudents.toLocaleString()} students
                            </p>
                            <div className="h-64">
                                <ResponsiveContainer width="100%" height="100%">
                                    <BarChart data={visitChartData}>
                                        <CartesianGrid strokeDasharray="3 3" />
                                        <XAxis dataKey="name" />
                                        <YAxis allowDecimals={false} />
                                        <Tooltip />
                                        <Bar dataKey="value" name="Students" radius={[8, 8, 0, 0]}>
                                            {visitChartData.map((item, index) => <Cell key={item.name} fill={VISIT_COLORS[index]} />)}
                                        </Bar>
                                    </BarChart>
                                </ResponsiveContainer>
                            </div>
                        </article>

                        <article className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
                            <h2 className="mb-1 font-semibold text-slate-800">Period breakdown</h2>
                            <p className="mb-4 text-xs text-slate-500">Search filters period labels and status names. No student-level details are included.</p>
                            <div className="max-h-80 overflow-auto">
                                <table className="w-full text-left text-sm">
                                    <thead className="sticky top-0 bg-slate-50 text-xs uppercase text-slate-500">
                                        <tr>
                                            <th className="px-3 py-2">Period</th>
                                            <th className="px-3 py-2 text-right">Total</th>
                                            <th className="px-3 py-2 text-right">Pending</th>
                                            <th className="px-3 py-2 text-right">Approved</th>
                                            <th className="px-3 py-2 text-right">Completed</th>
                                        </tr>
                                    </thead>
                                    <tbody>
                                        {filteredTrends.length ? filteredTrends.map((row) => (
                                            <tr key={row.period} className="border-t border-slate-100">
                                                <td className="px-3 py-2 font-medium text-slate-700">{row.period}</td>
                                                <td className="px-3 py-2 text-right">{row.total}</td>
                                                <td className="px-3 py-2 text-right">{row.pending}</td>
                                                <td className="px-3 py-2 text-right">{row.confirmed}</td>
                                                <td className="px-3 py-2 text-right">{row.completed}</td>
                                            </tr>
                                        )) : (
                                            <tr><td colSpan="5" className="p-6 text-center text-slate-400">No periods match the search.</td></tr>
                                        )}
                                    </tbody>
                                </table>
                            </div>
                        </article>
                    </section>

                    <aside className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
                        <strong>Visit reasons are not reported.</strong> Appointment reasons are free text and may contain identifiable or sensitive health information; they are excluded rather than exposed in aggregate exports.
                    </aside>
                </>
            )}
        </main>
    );
}
