import { useState } from 'react';
import { IconSearch, IconStethoscope } from '@tabler/icons-react';
import { Link } from 'react-router-dom';
import api from '../utils/api';

const emptyForm = {
    diagnosis: '',
    symptoms: '',
    clinicalObservations: '',
    prescription: '',
    treatment: '',
    notes: '',
};

const fields = [
    { key: 'symptoms', label: 'Symptoms and complaints' },
    { key: 'clinical_observations', label: 'Clinical observations' },
    { key: 'diagnosis', label: 'Diagnosis', required: true },
    { key: 'prescription', label: 'Medication / prescription' },
    { key: 'treatment', label: 'Treatment and care provided' },
    { key: 'notes', label: 'Additional notes' },
];

export default function MedicalRecords() {
    const [search, setSearch] = useState('');
    const [patients, setPatients] = useState([]);
    const [patient, setPatient] = useState(null);
    const [records, setRecords] = useState([]);
    const [historySearch, setHistorySearch] = useState('');
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState('');
    const [editingRecord, setEditingRecord] = useState(null);
    const [form, setForm] = useState(emptyForm);
    const [saving, setSaving] = useState(false);

    const searchPatients = async (event) => {
        event.preventDefault();
        setError('');
        setPatient(null);
        setRecords([]);
        setLoading(true);
        try {
            const response = await api.get('/records/students', { params: { search } });
            setPatients(response.data);
        } catch (requestError) {
            setPatients([]);
            setError(requestError.response?.data?.message || 'Unable to search patient profiles.');
        } finally {
            setLoading(false);
        }
    };

    const loadHistory = async (student, term = '') => {
        setError('');
        setPatient(null);
        setRecords([]);
        setLoading(true);
        try {
            const response = await api.get(`/records/students/${student.student_id}`, {
                params: term ? { search: term } : {},
            });
            setPatient(response.data.student);
            setRecords(response.data.records);
        } catch (requestError) {
            setError(requestError.response?.data?.message || 'Unable to load medical history.');
        } finally {
            setLoading(false);
        }
    };

    const openEditor = (record) => {
        setEditingRecord(record);
        setForm({
            diagnosis: record.diagnosis || '',
            symptoms: record.symptoms || '',
            clinicalObservations: record.clinical_observations || '',
            prescription: record.prescription || '',
            treatment: record.treatment || '',
            notes: record.notes || '',
        });
    };

    const saveRecord = async (event) => {
        event.preventDefault();
        setSaving(true);
        setError('');
        try {
            await api.put(`/records/${editingRecord.record_id}`, form);
            setEditingRecord(null);
            await loadHistory(patient, historySearch.trim());
        } catch (requestError) {
            setError(requestError.response?.data?.message || 'Unable to update the medical record.');
        } finally {
            setSaving(false);
        }
    };

    return (
        <main className="mx-auto flex min-h-screen max-w-7xl flex-col gap-6 p-4 sm:p-6 lg:p-8">
            <header className="flex items-center gap-3 border-b border-slate-200 pb-5">
                <span className="rounded-2xl bg-blue-100 p-3 text-blue-700"><IconStethoscope size={26} /></span>
                <div>
                    <h1 className="text-2xl font-semibold text-slate-800">Patient medical records</h1>
                    <p className="text-sm text-slate-500">Authorized clinic personnel only · confidential health information</p>
                </div>
                <Link to="/staff-dashboard" className="ml-auto rounded-xl border border-slate-300 px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50">
                    Back to appointments
                </Link>
            </header>

            <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
                <h2 className="font-semibold text-slate-800">Find a patient</h2>
                <form onSubmit={searchPatients} className="mt-3 flex flex-col gap-3 sm:flex-row">
                    <input
                        required
                        minLength={2}
                        maxLength={100}
                        value={search}
                        onChange={(event) => setSearch(event.target.value)}
                        placeholder="Student name or student number"
                        aria-label="Search patients"
                        className="min-w-0 flex-1 rounded-xl border border-slate-300 px-4 py-2.5 outline-none focus:border-blue-500"
                    />
                    <button className="inline-flex items-center justify-center gap-2 rounded-xl bg-blue-600 px-5 py-2.5 font-semibold text-white hover:bg-blue-700">
                        <IconSearch size={18} /> Search
                    </button>
                </form>
                {patients.length > 0 && (
                    <ul className="mt-4 divide-y divide-slate-100 rounded-xl border border-slate-100">
                        {patients.map((result) => (
                            <li key={result.student_id}>
                                <button
                                    type="button"
                                    onClick={() => {
                                        setHistorySearch('');
                                        loadHistory(result);
                                    }}
                                    className="flex w-full items-center justify-between gap-3 p-3 text-left hover:bg-blue-50"
                                >
                                    <span className="font-medium text-slate-800">{result.first_name} {result.last_name}</span>
                                    <span className="text-sm text-slate-500">{result.student_number}</span>
                                </button>
                            </li>
                        ))}
                    </ul>
                )}
                {!loading && search && patients.length === 0 && !error && (
                    <p className="mt-3 text-sm text-slate-500">No matching patient profiles.</p>
                )}
            </section>

            {error && <p role="alert" className="rounded-xl bg-red-50 p-3 text-sm text-red-700">{error}</p>}

            {patient && (
                <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
                    <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-start">
                        <div>
                            <h2 className="text-xl font-semibold text-slate-800">{patient.first_name} {patient.last_name}</h2>
                            <p className="text-sm text-slate-500">Student number: {patient.student_number}</p>
                        </div>
                        <form
                            onSubmit={(event) => {
                                event.preventDefault();
                                loadHistory(patient, historySearch.trim());
                            }}
                            className="flex gap-2"
                        >
                            <input
                                minLength={2}
                                maxLength={100}
                                value={historySearch}
                                onChange={(event) => setHistorySearch(event.target.value)}
                                placeholder="Search this history"
                                aria-label="Search medical history"
                                className="min-w-0 rounded-xl border border-slate-300 px-3 py-2 text-sm outline-none focus:border-blue-500"
                            />
                            <button className="rounded-xl border border-slate-300 px-3 py-2 text-sm font-medium hover:bg-slate-50">Filter</button>
                        </form>
                    </div>

                    {loading ? (
                        <p role="status" className="mt-6 text-sm text-slate-500">Loading records...</p>
                    ) : records.length === 0 ? (
                        <p className="mt-6 text-sm text-slate-500">No medical visits found for this patient.</p>
                    ) : (
                        <div className="mt-5 space-y-4">
                            {records.map((record) => (
                                <article key={record.record_id} className="rounded-xl border border-slate-200 p-4">
                                    <div className="flex flex-wrap items-start justify-between gap-3">
                                        <div>
                                            <h3 className="font-semibold text-slate-800">{record.diagnosis}</h3>
                                            <p className="mt-1 text-xs text-slate-500">
                                                Visit {record.visit_date} · Appointment #{record.appointment_id}
                                                {record.attending_staff ? ` · ${record.attending_staff}` : ''}
                                            </p>
                                        </div>
                                        <button
                                            type="button"
                                            onClick={() => openEditor(record)}
                                            className="rounded-lg border border-blue-200 px-3 py-1.5 text-sm font-medium text-blue-700 hover:bg-blue-50"
                                        >
                                            Edit consultation
                                        </button>
                                    </div>
                                    <dl className="mt-4 grid gap-3 sm:grid-cols-2">
                                        {fields.map(({ key, label }) => record[key] && (
                                            <div key={key}>
                                                <dt className="text-xs font-semibold uppercase tracking-wide text-slate-500">{label}</dt>
                                                <dd className="mt-1 whitespace-pre-wrap text-sm text-slate-700">{record[key]}</dd>
                                            </div>
                                        ))}
                                    </dl>
                                    <p className="mt-4 border-t border-slate-100 pt-3 text-xs text-slate-500">
                                        Created by {record.created_by_name || 'legacy record'}
                                        {record.updated_by_name ? ` · Last modified by ${record.updated_by_name}` : ''}
                                        {record.updated_at ? ` · ${new Date(record.updated_at).toLocaleString()}` : ''}
                                    </p>
                                </article>
                            ))}
                        </div>
                    )}
                </section>
            )}

            {editingRecord && (
                <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4">
                    <form onSubmit={saveRecord} className="max-h-[90vh] w-full max-w-2xl overflow-y-auto rounded-2xl bg-white p-6 shadow-2xl">
                        <h2 className="text-xl font-semibold text-slate-800">Edit consultation</h2>
                        <p className="mt-1 text-sm text-slate-500">Appointment #{editingRecord.appointment_id}</p>
                        <div className="mt-5 grid gap-4 sm:grid-cols-2">
                            {fields.map(({ key, label, required }) => {
                                const formKey = key === 'clinical_observations' ? 'clinicalObservations' : key;
                                return (
                                    <label key={key} className="text-sm font-medium text-slate-700">
                                        {label}{required ? ' *' : ''}
                                        <textarea
                                            required={required}
                                            maxLength={4000}
                                            value={form[formKey]}
                                            onChange={(event) => setForm((current) => ({ ...current, [formKey]: event.target.value }))}
                                            className="mt-1 min-h-24 w-full rounded-xl border border-slate-300 p-3 font-normal outline-none focus:border-blue-500"
                                        />
                                    </label>
                                );
                            })}
                        </div>
                        <div className="mt-5 flex justify-end gap-3">
                            <button type="button" onClick={() => setEditingRecord(null)} className="rounded-xl px-4 py-2 text-slate-600 hover:bg-slate-100">
                                Cancel
                            </button>
                            <button disabled={saving} className="rounded-xl bg-blue-600 px-4 py-2 font-semibold text-white hover:bg-blue-700 disabled:opacity-60">
                                {saving ? 'Saving...' : 'Save changes'}
                            </button>
                        </div>
                    </form>
                </div>
            )}
        </main>
    );
}
