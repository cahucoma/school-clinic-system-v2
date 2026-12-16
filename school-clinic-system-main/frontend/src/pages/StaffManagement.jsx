import { useCallback, useEffect, useMemo, useState } from 'react';
import { IconCalendarEvent, IconSearch, IconStethoscope, IconUserPlus } from '@tabler/icons-react';
import api from '../utils/api';

const WEEKDAYS = [
    { value: 1, label: 'Monday' },
    { value: 2, label: 'Tuesday' },
    { value: 3, label: 'Wednesday' },
    { value: 4, label: 'Thursday' },
    { value: 5, label: 'Friday' },
    { value: 6, label: 'Saturday' },
    { value: 7, label: 'Sunday' },
];

const EMPTY_STAFF = {
    firstName: '',
    lastName: '',
    email: '',
    password: '',
    contactNumber: '',
    position: 'Clinic Staff',
    specialization: '',
    roomNumber: '',
};

const todayKey = () => {
    const now = new Date();
    return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
};

const EMPTY_SCHEDULE = {
    staffId: '',
    workingDays: [1],
    startTime: '08:00',
    endTime: '17:00',
    breakStart: '',
    breakEnd: '',
    effectiveDate: todayKey(),
    notes: '',
};

function weekdayForDate(date) {
    const day = new Date(`${date}T00:00:00`).getDay();
    return day === 0 ? 7 : day;
}

function StaffManagement() {
    const [staff, setStaff] = useState([]);
    const [schedules, setSchedules] = useState([]);
    const [filters, setFilters] = useState({ search: '', status: 'all' });
    const [selectedDate, setSelectedDate] = useState(todayKey());
    const [loading, setLoading] = useState(true);
    const [saving, setSaving] = useState(false);
    const [notice, setNotice] = useState(null);
    const [staffDialog, setStaffDialog] = useState(false);
    const [scheduleDialog, setScheduleDialog] = useState(false);
    const [editingStaff, setEditingStaff] = useState(null);
    const [editingSchedule, setEditingSchedule] = useState(null);
    const [staffForm, setStaffForm] = useState(EMPTY_STAFF);
    const [scheduleForm, setScheduleForm] = useState(EMPTY_SCHEDULE);

    const loadStaff = useCallback(async () => {
        const response = await api.get('/admin/staff', {
            params: { ...filters, search: filters.search.trim() },
        });
        setStaff(response.data);
    }, [filters]);

    const loadSchedules = useCallback(async () => {
        const response = await api.get('/admin/staff-schedules');
        setSchedules(response.data);
    }, []);

    const refresh = useCallback(async () => {
        setLoading(true);
        try {
            await Promise.all([loadStaff(), loadSchedules()]);
            setNotice((current) => current?.type === 'error' ? null : current);
        } catch (error) {
            setNotice({
                type: 'error',
                text: error.response?.data?.message || 'Unable to load staff and schedules.',
            });
        } finally {
            setLoading(false);
        }
    }, [loadSchedules, loadStaff]);

    useEffect(() => {
        const timer = window.setTimeout(refresh, 200);
        return () => window.clearTimeout(timer);
    }, [refresh]);

    const activeSchedulesForDate = useMemo(() => (
        schedules.filter((schedule) => (
            Boolean(Number(schedule.is_active))
            && Number(schedule.day_of_week) === weekdayForDate(selectedDate)
            && schedule.effective_date <= selectedDate
        ))
    ), [schedules, selectedDate]);

    const openStaffForm = (member = null) => {
        setEditingStaff(member);
        setStaffForm(member ? {
            firstName: member.first_name,
            lastName: member.last_name,
            email: member.email,
            password: '',
            contactNumber: member.contact_number || '',
            position: member.position || 'Clinic Staff',
            specialization: member.specialization || '',
            roomNumber: member.room_number || '',
        } : EMPTY_STAFF);
        setStaffDialog(true);
    };

    const submitStaff = async (event) => {
        event.preventDefault();
        setSaving(true);
        try {
            const body = { ...staffForm };
            if (editingStaff) {
                delete body.password;
                await api.put(`/admin/staff/${editingStaff.staff_id}`, body);
                setNotice({ type: 'success', text: 'Staff information updated.' });
            } else {
                await api.post('/admin/staff', body);
                setNotice({ type: 'success', text: 'Staff account created.' });
            }
            setStaffDialog(false);
            await loadStaff();
        } catch (error) {
            setNotice({ type: 'error', text: error.response?.data?.message || 'Unable to save staff information.' });
        } finally {
            setSaving(false);
        }
    };

    const changeStaffStatus = async (member) => {
        const nextStatus = member.account_status === 'active' ? 'inactive' : 'active';
        const action = nextStatus === 'active' ? 'Activate' : 'Deactivate';
        if (!window.confirm(`${action} ${member.first_name} ${member.last_name}'s staff account?`)) return;
        try {
            await api.put(`/admin/accounts/${member.user_id}/status`, { status: nextStatus });
            setNotice({ type: 'success', text: nextStatus === 'active' ? 'Staff account activated.' : 'Staff account deactivated.' });
            await loadStaff();
        } catch (error) {
            setNotice({ type: 'error', text: error.response?.data?.message || 'Unable to change staff account status.' });
        }
    };

    const openScheduleForm = (schedule = null) => {
        setEditingSchedule(schedule);
        setScheduleForm(schedule ? {
            staffId: String(schedule.staff_id),
            workingDays: [Number(schedule.day_of_week)],
            startTime: schedule.start_time,
            endTime: schedule.end_time,
            breakStart: schedule.break_start || '',
            breakEnd: schedule.break_end || '',
            effectiveDate: schedule.effective_date,
            notes: schedule.notes || '',
        } : {
            ...EMPTY_SCHEDULE,
            effectiveDate: selectedDate >= todayKey() ? selectedDate : todayKey(),
            staffId: String(staff.find((member) => member.account_status === 'active')?.staff_id || ''),
        });
        setScheduleDialog(true);
    };

    const submitSchedule = async (event) => {
        event.preventDefault();
        setSaving(true);
        const body = {
            ...scheduleForm,
            staffId: Number(scheduleForm.staffId),
            breakStart: scheduleForm.breakStart || null,
            breakEnd: scheduleForm.breakEnd || null,
        };
        try {
            if (editingSchedule) {
                await api.put(`/admin/staff-schedules/${editingSchedule.schedule_id}`, {
                    ...body,
                    dayOfWeek: Number(scheduleForm.workingDays[0]),
                });
                setNotice({ type: 'success', text: 'Weekly schedule updated.' });
            } else {
                await api.post('/admin/staff-schedules', {
                    ...body,
                    workingDays: scheduleForm.workingDays.map(Number),
                });
                setNotice({ type: 'success', text: 'Weekly schedule created.' });
            }
            setScheduleDialog(false);
            await loadSchedules();
        } catch (error) {
            setNotice({ type: 'error', text: error.response?.data?.message || 'Unable to save the weekly schedule.' });
        } finally {
            setSaving(false);
        }
    };

    const removeSchedule = async (schedule) => {
        const weekday = WEEKDAYS.find((day) => day.value === Number(schedule.day_of_week))?.label;
        if (!window.confirm(`Remove ${schedule.first_name} ${schedule.last_name}'s recurring ${weekday} schedule? Existing appointment records will be preserved.`)) return;
        try {
            await api.delete(`/admin/staff-schedules/${schedule.schedule_id}`);
            setNotice({ type: 'success', text: 'Weekly schedule removed from future availability.' });
            await loadSchedules();
        } catch (error) {
            setNotice({ type: 'error', text: error.response?.data?.message || 'Unable to remove the schedule.' });
        }
    };

    const toggleWorkingDay = (day) => {
        setScheduleForm((current) => {
            const selected = current.workingDays.includes(day)
                ? current.workingDays.filter((value) => value !== day)
                : [...current.workingDays, day];
            return { ...current, workingDays: selected.sort((a, b) => a - b) };
        });
    };

    return (
        <div className="mx-auto flex max-w-7xl flex-col gap-6 p-4 sm:p-6 lg:p-8">
            <header className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
                <div>
                    <p className="text-sm font-semibold uppercase tracking-wide text-blue-700">Clinic operations</p>
                    <h1 className="mt-1 text-3xl font-bold tracking-tight text-slate-900">Staff & schedules</h1>
                    <p className="mt-2 text-sm text-slate-500">Manage clinic staff accounts and recurring weekly availability.</p>
                </div>
                <div className="flex flex-wrap gap-2">
                    <button type="button" onClick={() => openStaffForm()} className="inline-flex items-center gap-2 rounded-xl bg-blue-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-blue-700">
                        <IconUserPlus size={18} /> Add staff
                    </button>
                    <button type="button" onClick={() => openScheduleForm()} disabled={!staff.some((member) => member.account_status === 'active')} className="inline-flex items-center gap-2 rounded-xl border border-blue-200 bg-white px-4 py-2.5 text-sm font-semibold text-blue-700 hover:bg-blue-50 disabled:opacity-50">
                        <IconCalendarEvent size={18} /> Add weekly schedule
                    </button>
                </div>
            </header>

            {notice && (
                <div role={notice.type === 'error' ? 'alert' : 'status'} className={`rounded-xl border px-4 py-3 text-sm ${notice.type === 'error' ? 'border-red-200 bg-red-50 text-red-700' : 'border-emerald-200 bg-emerald-50 text-emerald-700'}`}>
                    {notice.text}
                </div>
            )}

            <section className="rounded-3xl border border-slate-100 bg-white p-5 shadow-sm md:p-7">
                <div className="mb-5 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                    <div className="flex items-center gap-3">
                        <IconStethoscope className="text-blue-600" size={23} />
                        <h2 className="text-lg font-semibold text-slate-900">Clinic staff</h2>
                    </div>
                    <div className="flex flex-col gap-2 sm:flex-row">
                        <label className="relative">
                            <span className="sr-only">Search staff</span>
                            <IconSearch size={17} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
                            <input value={filters.search} onChange={(event) => setFilters({ ...filters, search: event.target.value })} placeholder="Search name, email or position" className="w-full rounded-xl border border-slate-200 py-2.5 pl-9 pr-3 text-sm outline-none focus:border-blue-400 sm:w-64" />
                        </label>
                        <select value={filters.status} onChange={(event) => setFilters({ ...filters, status: event.target.value })} aria-label="Filter staff status" className="rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm">
                            <option value="all">All account statuses</option>
                            <option value="active">Active</option>
                            <option value="inactive">Inactive</option>
                        </select>
                    </div>
                </div>
                {loading ? (
                    <p role="status" className="py-8 text-center text-sm text-slate-500">Loading staff…</p>
                ) : staff.length === 0 ? (
                    <p className="rounded-xl bg-slate-50 p-6 text-center text-sm text-slate-500">No staff members match these filters.</p>
                ) : (
                    <div className="overflow-x-auto">
                        <table className="w-full min-w-[760px] text-left text-sm">
                            <thead className="border-b border-slate-200 text-xs uppercase tracking-wide text-slate-500">
                                <tr>
                                    <th className="px-3 py-3 font-semibold">Staff member</th>
                                    <th className="px-3 py-3 font-semibold">Position</th>
                                    <th className="px-3 py-3 font-semibold">Contact</th>
                                    <th className="px-3 py-3 font-semibold">Account</th>
                                    <th className="px-3 py-3 text-right font-semibold">Actions</th>
                                </tr>
                            </thead>
                            <tbody className="divide-y divide-slate-100">
                                {staff.map((member) => (
                                    <tr key={member.staff_id}>
                                        <td className="px-3 py-4">
                                            <p className="font-semibold text-slate-800">{member.first_name} {member.last_name}</p>
                                            <p className="text-xs text-slate-500">{member.email}</p>
                                        </td>
                                        <td className="px-3 py-4">
                                            <p className="font-medium text-slate-700">{member.position}</p>
                                            {member.specialization && <p className="text-xs text-slate-500">{member.specialization}</p>}
                                        </td>
                                        <td className="px-3 py-4 text-slate-600">{member.contact_number || '—'}</td>
                                        <td className="px-3 py-4">
                                            <span className={`rounded-full px-2.5 py-1 text-xs font-semibold ${member.account_status === 'active' ? 'bg-emerald-50 text-emerald-700' : 'bg-slate-100 text-slate-600'}`}>
                                                {member.account_status}
                                            </span>
                                        </td>
                                        <td className="px-3 py-4 text-right">
                                            <div className="inline-flex gap-2">
                                                <button type="button" onClick={() => openStaffForm(member)} className="rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50">Edit</button>
                                                <button type="button" onClick={() => changeStaffStatus(member)} className={`rounded-lg px-3 py-1.5 text-xs font-semibold ${member.account_status === 'active' ? 'bg-rose-50 text-rose-700 hover:bg-rose-100' : 'bg-emerald-50 text-emerald-700 hover:bg-emerald-100'}`}>
                                                    {member.account_status === 'active' ? 'Deactivate' : 'Activate'}
                                                </button>
                                            </div>
                                        </td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    </div>
                )}
            </section>

            <section className="rounded-3xl border border-slate-100 bg-white p-5 shadow-sm md:p-7">
                <div className="mb-5 flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
                    <div>
                        <div className="flex items-center gap-3">
                            <IconCalendarEvent className="text-blue-600" size={22} />
                            <h2 className="text-lg font-semibold text-slate-900">Recurring weekly schedules</h2>
                        </div>
                        <p className="mt-1 text-sm text-slate-500">Schedules repeat from their effective date until edited or removed.</p>
                    </div>
                    <label className="text-sm font-medium text-slate-700">
                        Daily view
                        <input type="date" value={selectedDate} onChange={(event) => setSelectedDate(event.target.value)} className="mt-1 block rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm" />
                    </label>
                </div>

                <div className="mb-6 rounded-2xl bg-blue-50/70 p-4">
                    <h3 className="font-semibold text-slate-800">
                        {new Date(`${selectedDate}T00:00:00`).toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' })}
                    </h3>
                    {activeSchedulesForDate.length === 0 ? (
                        <p className="mt-2 text-sm text-slate-500">No active staff schedules for this date.</p>
                    ) : (
                        <ul className="mt-3 grid gap-2 sm:grid-cols-2">
                            {activeSchedulesForDate.map((schedule) => (
                                <li key={schedule.schedule_id} className="rounded-xl border border-blue-100 bg-white px-3 py-3">
                                    <p className="font-semibold text-slate-800">{schedule.first_name} {schedule.last_name} · {schedule.position}</p>
                                    <p className="mt-1 text-sm text-slate-600">{schedule.start_time}–{schedule.end_time}{schedule.break_start ? ` · Break ${schedule.break_start}–${schedule.break_end}` : ''}</p>
                                </li>
                            ))}
                        </ul>
                    )}
                </div>

                {loading ? (
                    <p role="status" className="py-6 text-center text-sm text-slate-500">Loading schedules…</p>
                ) : schedules.length === 0 ? (
                    <p className="rounded-xl bg-slate-50 p-6 text-center text-sm text-slate-500">No recurring schedules have been created.</p>
                ) : (
                    <div className="grid gap-3 md:grid-cols-2">
                        {schedules.map((schedule) => {
                            const weekday = WEEKDAYS.find((day) => day.value === Number(schedule.day_of_week))?.label;
                            const active = Boolean(Number(schedule.is_active));
                            return (
                                <article key={schedule.schedule_id} className={`rounded-2xl border p-4 ${active ? 'border-slate-200' : 'border-slate-100 bg-slate-50 opacity-70'}`}>
                                    <div className="flex items-start justify-between gap-3">
                                        <div>
                                            <p className="font-semibold text-slate-800">{schedule.first_name} {schedule.last_name} <span className="font-normal text-slate-500">· {schedule.position}</span></p>
                                            <p className="mt-1 text-sm text-blue-700">{weekday} · {schedule.start_time}–{schedule.end_time}</p>
                                            <p className="mt-1 text-xs text-slate-500">
                                                {schedule.break_start ? `Break ${schedule.break_start}–${schedule.break_end} · ` : ''}
                                                Effective {schedule.effective_date}
                                            </p>
                                            {schedule.notes && <p className="mt-2 text-sm text-slate-600">{schedule.notes}</p>}
                                        </div>
                                        <span className={`shrink-0 rounded-full px-2 py-1 text-xs font-semibold ${active ? 'bg-emerald-50 text-emerald-700' : 'bg-slate-200 text-slate-600'}`}>{active ? 'Active' : 'Removed'}</span>
                                    </div>
                                    {active && (
                                        <div className="mt-4 flex justify-end gap-2">
                                            <button type="button" onClick={() => openScheduleForm(schedule)} className="rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50">Edit</button>
                                            <button type="button" onClick={() => removeSchedule(schedule)} className="rounded-lg bg-rose-50 px-3 py-1.5 text-xs font-semibold text-rose-700 hover:bg-rose-100">Remove</button>
                                        </div>
                                    )}
                                </article>
                            );
                        })}
                    </div>
                )}
            </section>

            {staffDialog && (
                <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
                    <form onSubmit={submitStaff} role="dialog" aria-modal="true" aria-labelledby="staff-dialog-title" className="max-h-[90vh] w-full max-w-2xl overflow-y-auto rounded-3xl bg-white p-6 shadow-2xl">
                        <h2 id="staff-dialog-title" className="text-xl font-bold text-slate-900">{editingStaff ? 'Edit staff member' : 'Add staff member'}</h2>
                        <div className="mt-5 grid gap-4 sm:grid-cols-2">
                            <label className="text-sm font-medium text-slate-700">First name
                                <input required maxLength={100} value={staffForm.firstName} onChange={(event) => setStaffForm({ ...staffForm, firstName: event.target.value })} className="mt-1 block w-full rounded-xl border border-slate-200 px-3 py-2.5" />
                            </label>
                            <label className="text-sm font-medium text-slate-700">Last name
                                <input required maxLength={100} value={staffForm.lastName} onChange={(event) => setStaffForm({ ...staffForm, lastName: event.target.value })} className="mt-1 block w-full rounded-xl border border-slate-200 px-3 py-2.5" />
                            </label>
                            <label className="text-sm font-medium text-slate-700 sm:col-span-2">Login email
                                <input required type="email" maxLength={254} value={staffForm.email} onChange={(event) => setStaffForm({ ...staffForm, email: event.target.value })} className="mt-1 block w-full rounded-xl border border-slate-200 px-3 py-2.5" />
                            </label>
                            {!editingStaff && (
                                <label className="text-sm font-medium text-slate-700 sm:col-span-2">Temporary password (minimum 10 characters)
                                    <input required type="password" minLength={10} maxLength={128} autoComplete="new-password" value={staffForm.password} onChange={(event) => setStaffForm({ ...staffForm, password: event.target.value })} className="mt-1 block w-full rounded-xl border border-slate-200 px-3 py-2.5" />
                                </label>
                            )}
                            <label className="text-sm font-medium text-slate-700">Contact number
                                <input maxLength={20} value={staffForm.contactNumber} onChange={(event) => setStaffForm({ ...staffForm, contactNumber: event.target.value })} className="mt-1 block w-full rounded-xl border border-slate-200 px-3 py-2.5" />
                            </label>
                            <label className="text-sm font-medium text-slate-700">Position
                                <select value={staffForm.position} onChange={(event) => setStaffForm({ ...staffForm, position: event.target.value })} className="mt-1 block w-full rounded-xl border border-slate-200 bg-white px-3 py-2.5">
                                    <option>Doctor</option><option>Nurse</option><option>Clinic Staff</option>
                                </select>
                            </label>
                            <label className="text-sm font-medium text-slate-700">Specialization (optional)
                                <input maxLength={150} value={staffForm.specialization} onChange={(event) => setStaffForm({ ...staffForm, specialization: event.target.value })} className="mt-1 block w-full rounded-xl border border-slate-200 px-3 py-2.5" />
                            </label>
                            <label className="text-sm font-medium text-slate-700">Room number (optional)
                                <input maxLength={20} value={staffForm.roomNumber} onChange={(event) => setStaffForm({ ...staffForm, roomNumber: event.target.value })} className="mt-1 block w-full rounded-xl border border-slate-200 px-3 py-2.5" />
                            </label>
                        </div>
                        <div className="mt-6 flex justify-end gap-2">
                            <button type="button" onClick={() => setStaffDialog(false)} className="rounded-xl px-4 py-2.5 font-semibold text-slate-600 hover:bg-slate-100">Cancel</button>
                            <button type="submit" disabled={saving} className="rounded-xl bg-blue-600 px-5 py-2.5 font-semibold text-white hover:bg-blue-700 disabled:opacity-50">{saving ? 'Saving…' : editingStaff ? 'Save changes' : 'Create staff account'}</button>
                        </div>
                    </form>
                </div>
            )}

            {scheduleDialog && (
                <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
                    <form onSubmit={submitSchedule} role="dialog" aria-modal="true" aria-labelledby="schedule-dialog-title" className="max-h-[90vh] w-full max-w-2xl overflow-y-auto rounded-3xl bg-white p-6 shadow-2xl">
                        <h2 id="schedule-dialog-title" className="text-xl font-bold text-slate-900">{editingSchedule ? 'Edit weekly schedule' : 'Create weekly schedule'}</h2>
                        <p className="mt-1 text-sm text-slate-500">This schedule repeats weekly from its effective date until edited or removed.</p>
                        <div className="mt-5 grid gap-4 sm:grid-cols-2">
                            <label className="text-sm font-medium text-slate-700 sm:col-span-2">Staff member
                                <select required disabled={Boolean(editingSchedule)} value={scheduleForm.staffId} onChange={(event) => setScheduleForm({ ...scheduleForm, staffId: event.target.value })} className="mt-1 block w-full rounded-xl border border-slate-200 bg-white px-3 py-2.5">
                                    <option value="">Select staff</option>
                                    {staff.filter((member) => member.account_status === 'active').map((member) => (
                                        <option key={member.staff_id} value={member.staff_id}>{member.first_name} {member.last_name} · {member.position}</option>
                                    ))}
                                </select>
                            </label>
                            {editingSchedule ? (
                                <label className="text-sm font-medium text-slate-700 sm:col-span-2">Working day
                                    <select value={scheduleForm.workingDays[0]} onChange={(event) => setScheduleForm({ ...scheduleForm, workingDays: [Number(event.target.value)] })} className="mt-1 block w-full rounded-xl border border-slate-200 bg-white px-3 py-2.5">
                                        {WEEKDAYS.map((day) => <option key={day.value} value={day.value}>{day.label}</option>)}
                                    </select>
                                </label>
                            ) : (
                                <fieldset className="sm:col-span-2">
                                    <legend className="text-sm font-medium text-slate-700">Working days</legend>
                                    <div className="mt-2 flex flex-wrap gap-2">
                                        {WEEKDAYS.map((day) => (
                                            <label key={day.value} className={`cursor-pointer rounded-lg border px-3 py-2 text-sm ${scheduleForm.workingDays.includes(day.value) ? 'border-blue-300 bg-blue-50 text-blue-800' : 'border-slate-200 text-slate-600'}`}>
                                                <input type="checkbox" checked={scheduleForm.workingDays.includes(day.value)} onChange={() => toggleWorkingDay(day.value)} className="sr-only" />
                                                {day.label.slice(0, 3)}
                                            </label>
                                        ))}
                                    </div>
                                </fieldset>
                            )}
                            <label className="text-sm font-medium text-slate-700">Start time
                                <input required type="time" value={scheduleForm.startTime} onChange={(event) => setScheduleForm({ ...scheduleForm, startTime: event.target.value })} className="mt-1 block w-full rounded-xl border border-slate-200 px-3 py-2.5" />
                            </label>
                            <label className="text-sm font-medium text-slate-700">End time
                                <input required type="time" value={scheduleForm.endTime} onChange={(event) => setScheduleForm({ ...scheduleForm, endTime: event.target.value })} className="mt-1 block w-full rounded-xl border border-slate-200 px-3 py-2.5" />
                            </label>
                            <label className="text-sm font-medium text-slate-700">Break start (optional)
                                <input type="time" value={scheduleForm.breakStart} onChange={(event) => setScheduleForm({ ...scheduleForm, breakStart: event.target.value })} className="mt-1 block w-full rounded-xl border border-slate-200 px-3 py-2.5" />
                            </label>
                            <label className="text-sm font-medium text-slate-700">Break end (optional)
                                <input type="time" value={scheduleForm.breakEnd} onChange={(event) => setScheduleForm({ ...scheduleForm, breakEnd: event.target.value })} className="mt-1 block w-full rounded-xl border border-slate-200 px-3 py-2.5" />
                            </label>
                            <label className="text-sm font-medium text-slate-700">Effective date
                                <input required type="date" min={todayKey()} value={scheduleForm.effectiveDate} onChange={(event) => setScheduleForm({ ...scheduleForm, effectiveDate: event.target.value })} className="mt-1 block w-full rounded-xl border border-slate-200 px-3 py-2.5" />
                            </label>
                            <label className="text-sm font-medium text-slate-700 sm:col-span-2">Schedule notes (optional)
                                <textarea maxLength={1000} rows={3} value={scheduleForm.notes} onChange={(event) => setScheduleForm({ ...scheduleForm, notes: event.target.value })} className="mt-1 block w-full rounded-xl border border-slate-200 px-3 py-2.5" />
                            </label>
                        </div>
                        <div className="mt-6 flex justify-end gap-2">
                            <button type="button" onClick={() => setScheduleDialog(false)} className="rounded-xl px-4 py-2.5 font-semibold text-slate-600 hover:bg-slate-100">Cancel</button>
                            <button type="submit" disabled={saving || !scheduleForm.workingDays.length} className="rounded-xl bg-blue-600 px-5 py-2.5 font-semibold text-white hover:bg-blue-700 disabled:opacity-50">{saving ? 'Saving…' : editingSchedule ? 'Save changes' : 'Create schedule'}</button>
                        </div>
                    </form>
                </div>
            )}
        </div>
    );
}

export default StaffManagement;
