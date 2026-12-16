import React, { useState, useEffect } from 'react';
import { IconCalendarEvent, IconClock, IconStethoscope, IconCheck } from '@tabler/icons-react';
import api from '../utils/api';
import { useAuth } from '../context/auth';

function formatDate(value) {
    const [year, month, day] = String(value).slice(0, 10).split('-').map(Number);
    if (!year || !month || !day) return 'Date unavailable';
    return new Date(year, month - 1, day).toLocaleDateString();
}

const StaffDashboard = () => {
    const [appointments, setAppointments] = useState([]);
    const [openSlots, setOpenSlots] = useState([]);
    const [selectedApt, setSelectedApt] = useState(null);
    const [appointmentDetails, setAppointmentDetails] = useState(null);
    const [weeklySchedules, setWeeklySchedules] = useState([]);
    
    // Complete Appointment State
    const [diagnosis, setDiagnosis] = useState('');
    const [prescription, setPrescription] = useState('');
    const [notes, setNotes] = useState('');
    const [symptoms, setSymptoms] = useState('');
    const [clinicalObservations, setClinicalObservations] = useState('');
    const [treatment, setTreatment] = useState('');

    const { user } = useAuth();

    const now = new Date();
    const upcomingAppointments = appointments.filter((appointment) => {
        if (!['pending', 'confirmed'].includes(appointment.status)) return false;
        const date = String(appointment.slot_date).slice(0, 10);
        const time = String(appointment.start_time).slice(0, 5);
        return new Date(`${date}T${time}:00`) >= now;
    });

    const clearRecordForm = () => {
        setDiagnosis('');
        setPrescription('');
        setNotes('');
        setSymptoms('');
        setClinicalObservations('');
        setTreatment('');
    };
    
    const loadData = async () => {
        try {
            const [aptRes, slotRes, scheduleRes] = await Promise.all([
                api.get('/appointments/staff-appointments'),
                api.get('/appointments/staff-slots'),
                api.get('/appointments/staff-schedules'),
            ]);
            setAppointments(aptRes.data);
            setOpenSlots(slotRes.data);
            setWeeklySchedules(scheduleRes.data);
        } catch (error) {
            console.error("Failed to fetch dashboard data:", error);
        }
    };

    useEffect(() => {
        loadData();
    }, [user.userId]);

    const handleComplete = async (e) => {
        e.preventDefault();
        try {
            await api.post('/records/add', {
                studentId: selectedApt.student_id, // we need student_id from appointment query
                staffId: selectedApt.staff_id,     // and staff_id
                appointmentId: selectedApt.appointment_id,
                diagnosis,
                prescription,
                notes,
                symptoms,
                clinicalObservations,
                treatment,
            });
            alert("Appointment completed and medical record saved!");
            setSelectedApt(null);
            clearRecordForm();
            
            // Refetch
            await loadData();
        } catch (error) {
            alert(error.response?.data?.message || "Failed to save record");
        }
    };

    const handleCancel = async (aptId) => {
        if (!window.confirm("Are you sure you want to cancel this appointment and mark yourself as busy?")) return;
        
        try {
            await api.put(`/appointments/${aptId}/cancel-by-staff`);
            alert("Appointment cancelled and student notified.");
            // Refetch
            await loadData();
        } catch (error) {
            alert(error.response?.data?.message || "Failed to cancel appointment");
        }
    };

    return (
        <div className="min-h-screen p-4 sm:p-6 lg:p-8 max-w-7xl mx-auto flex flex-col gap-6 md:gap-8">
            <header className="flex flex-col sm:flex-row justify-between items-start sm:items-center py-4 border-b border-slate-200 gap-4">
                <div className="flex items-center gap-3">
                    <div className="p-2 md:p-3 bg-blue-100 text-blue-600 rounded-2xl">
                        <IconStethoscope size={24} className="md:w-[28px] md:h-[28px]" stroke={1.5} />
                    </div>
                    <div>
                        <h1 className="text-xl md:text-2xl font-semibold tracking-tight text-slate-800">Clinic Staff</h1>
                        <p className="text-xs md:text-sm text-slate-500 font-medium">Provider Portal</p>
                    </div>
                </div>
            </header>

            <main className="grid grid-cols-1 gap-8">
                <section className="bg-white p-5 md:p-8 rounded-3xl shadow-sm border border-slate-100">
                    <h2 className="text-lg md:text-xl font-semibold mb-6 flex items-center gap-2">
                        <IconCalendarEvent className="text-blue-500" />
                        My Upcoming Appointments
                    </h2>
                    
                    {!Array.isArray(upcomingAppointments) || upcomingAppointments.length === 0 ? (
                        <p className="text-slate-500">No appointments scheduled.</p>
                    ) : (
                        <div className="overflow-x-auto">
                            <table className="w-full text-left border-collapse">
                                <thead>
                                    <tr className="border-b border-slate-200 text-slate-500 text-sm">
                                        <th className="pb-3 font-semibold">Date & Time</th>
                                        <th className="pb-3 font-semibold">Student Name</th>
                                        <th className="pb-3 font-semibold">Reason</th>
                                        <th className="pb-3 font-semibold">Status</th>
                                        <th className="pb-3 font-semibold">Action</th>
                                    </tr>
                                </thead>
                                <tbody>
                                    {upcomingAppointments.map((apt) => (
                                        <tr key={apt.appointment_id} className="border-b border-slate-100 hover:bg-slate-50">
                                            <td className="py-4">
                                                <div className="font-semibold text-slate-800">{formatDate(apt.slot_date)}</div>
                                                <div className="text-xs text-slate-500 flex items-center gap-1 mt-1">
                                                    <IconClock size={12} /> {apt.start_time} - {apt.end_time}
                                                </div>
                                            </td>
                                            <td className="py-4">
                                                <div className="font-medium text-slate-800">{apt.student_first_name} {apt.student_last_name}</div>
                                                <div className="text-xs text-slate-500">ID: {apt.student_number}</div>
                                            </td>
                                            <td className="py-4 text-sm text-slate-600">{apt.reason}</td>
                                            <td className="py-4">
                                                <span className={`text-xs px-2 py-1 rounded-md font-semibold ${
                                                    apt.status === 'completed' ? 'bg-green-100 text-green-700' :
                                                    apt.status === 'pending' ? 'bg-yellow-100 text-yellow-700' :
                                                    'bg-blue-100 text-blue-700'
                                                }`}>
                                                    {apt.status.toUpperCase()}
                                                </span>
                                            </td>
                                            <td className="py-4">
                                                <div className="flex items-center gap-2">
                                                    {apt.status === 'confirmed' && (
                                                        <button 
                                                            onClick={() => {
                                                                clearRecordForm();
                                                                setSelectedApt(apt);
                                                            }}
                                                            className="flex items-center gap-1 text-sm bg-green-50 text-green-600 px-3 py-1.5 rounded-lg hover:bg-green-100 transition-colors"
                                                        >
                                                            <IconCheck size={16} /> Complete
                                                        </button>
                                                    )}
                                                    <button
                                                        type="button"
                                                        onClick={() => setAppointmentDetails(apt)}
                                                        className="rounded-lg border border-slate-200 px-3 py-1.5 text-sm font-medium text-slate-600 hover:bg-slate-50"
                                                    >
                                                        Details
                                                    </button>
                                                    {['pending', 'confirmed'].includes(apt.status) && (
                                                        <button
                                                            onClick={() => handleCancel(apt.appointment_id)}
                                                            className="flex items-center gap-1 text-sm bg-red-50 text-red-600 px-3 py-1.5 rounded-lg hover:bg-red-100 transition-colors"
                                                            title="Mark as busy and notify student"
                                                        >
                                                            Cancel (Busy)
                                                        </button>
                                                    )}
                                                </div>
                                            </td>
                                        </tr>
                                    ))}
                                </tbody>
                            </table>
                        </div>
                    )}
                </section>

                <section className="bg-white p-5 md:p-8 rounded-3xl shadow-sm border border-slate-100 mt-2">
                    <h2 className="text-lg md:text-xl font-semibold mb-6 flex items-center gap-2">
                        <IconCalendarEvent className="text-green-500" />
                        My Open Availability
                    </h2>
                    
                    {!Array.isArray(openSlots) || openSlots.length === 0 ? (
                        <p className="text-slate-500">You don't have any open slots right now.</p>
                    ) : (
                        <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-4">
                            {openSlots.map((slot) => (
                                <div key={slot.slot_id} className="bg-green-50 border border-green-100 p-4 rounded-2xl flex flex-col items-start gap-1">
                                    <span className="text-sm font-bold text-green-800">
                                        {formatDate(slot.slot_date)}
                                    </span>
                                    <div className="flex items-center gap-1 text-xs font-semibold text-green-600 bg-green-100/50 px-2 py-1 rounded-md mt-1">
                                        <IconClock size={14} /> {slot.start_time} - {slot.end_time}
                                    </div>
                                    <span className="text-xs text-green-600 mt-2 font-medium">Available to book</span>
                                </div>
                            ))}
                        </div>
                    )}
                </section>
            </main>

            <section className="rounded-3xl border border-slate-100 bg-white p-5 shadow-sm md:p-8">
                <h2 className="mb-5 flex items-center gap-2 text-lg font-semibold">
                    <IconCalendarEvent className="text-indigo-500" />
                    My assigned weekly schedule
                </h2>
                {weeklySchedules.length === 0 ? (
                    <p className="text-sm text-slate-500">No recurring schedule has been assigned to your account.</p>
                ) : (
                    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                        {weeklySchedules.map((schedule) => (
                            <article key={schedule.schedule_id} className="rounded-2xl border border-indigo-100 bg-indigo-50/50 p-4">
                                <p className="font-semibold text-slate-800">{['', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'][Number(schedule.day_of_week)]}</p>
                                <p className="mt-1 text-sm text-indigo-800">{schedule.start_time}–{schedule.end_time}</p>
                                {schedule.break_start && <p className="mt-1 text-xs text-slate-500">Break {schedule.break_start}–{schedule.break_end}</p>}
                                <p className="mt-2 text-xs text-slate-500">Effective {schedule.effective_date}</p>
                                {schedule.notes && <p className="mt-2 text-sm text-slate-600">{schedule.notes}</p>}
                            </article>
                        ))}
                    </div>
                )}
            </section>

            {appointmentDetails && (
                <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
                    <section role="dialog" aria-modal="true" aria-labelledby="appointment-details-title" className="w-full max-w-lg rounded-3xl bg-white p-6 shadow-2xl">
                        <h2 id="appointment-details-title" className="text-xl font-bold text-slate-900">Appointment details</h2>
                        <dl className="mt-5 grid gap-3 text-sm">
                            <div><dt className="font-semibold text-slate-500">Student</dt><dd className="text-slate-800">{appointmentDetails.student_first_name} {appointmentDetails.student_last_name} · {appointmentDetails.student_number}</dd></div>
                            <div><dt className="font-semibold text-slate-500">Date and time</dt><dd className="text-slate-800">{formatDate(appointmentDetails.slot_date)} · {appointmentDetails.start_time}–{appointmentDetails.end_time}</dd></div>
                            <div><dt className="font-semibold text-slate-500">Status</dt><dd className="capitalize text-slate-800">{appointmentDetails.status}</dd></div>
                            <div><dt className="font-semibold text-slate-500">Reason</dt><dd className="whitespace-pre-wrap text-slate-800">{appointmentDetails.reason}</dd></div>
                            <div><dt className="font-semibold text-slate-500">Symptoms</dt><dd className="whitespace-pre-wrap text-slate-800">{appointmentDetails.symptoms || 'Not provided'}</dd></div>
                            <div><dt className="font-semibold text-slate-500">Additional notes</dt><dd className="whitespace-pre-wrap text-slate-800">{appointmentDetails.additional_notes || 'Not provided'}</dd></div>
                            {appointmentDetails.admin_remarks && <div><dt className="font-semibold text-slate-500">Clinic remarks</dt><dd className="whitespace-pre-wrap text-slate-800">{appointmentDetails.admin_remarks}</dd></div>}
                        </dl>
                        <div className="mt-6 flex justify-end">
                            <button type="button" onClick={() => setAppointmentDetails(null)} className="rounded-xl bg-slate-100 px-4 py-2.5 font-semibold text-slate-700 hover:bg-slate-200">Close</button>
                        </div>
                    </section>
                </div>
            )}

            {/* Completion Modal */}
            {selectedApt && (
                <div className="fixed inset-0 bg-slate-900/50 flex items-center justify-center p-4 z-50">
                    <div className="bg-white rounded-3xl p-6 md:p-8 w-full max-w-2xl max-h-[90vh] overflow-y-auto shadow-xl">
                        <h2 className="text-xl font-semibold mb-2">Document consultation</h2>
                        <p className="text-sm text-slate-500 mb-6">Enter medical notes for {selectedApt.student_first_name} {selectedApt.student_last_name}</p>
                        
                        <form onSubmit={handleComplete} className="flex flex-col gap-4">
                            <div>
                                <label className="block text-sm font-medium text-slate-700 mb-1">Symptoms and complaints</label>
                                <textarea
                                    maxLength={4000}
                                    className="w-full px-4 py-2 border border-slate-200 rounded-xl focus:ring-1 focus:ring-blue-500 outline-none"
                                    value={symptoms} onChange={e => setSymptoms(e.target.value)}
                                />
                            </div>
                            <div>
                                <label className="block text-sm font-medium text-slate-700 mb-1">Clinical observations</label>
                                <textarea
                                    maxLength={4000}
                                    className="w-full px-4 py-2 border border-slate-200 rounded-xl focus:ring-1 focus:ring-blue-500 outline-none"
                                    value={clinicalObservations} onChange={e => setClinicalObservations(e.target.value)}
                                />
                            </div>
                            <div>
                                <label className="block text-sm font-medium text-slate-700 mb-1">Diagnosis *</label>
                                <input 
                                    required 
                                    maxLength={4000}
                                    className="w-full px-4 py-2 border border-slate-200 rounded-xl focus:ring-1 focus:ring-blue-500 outline-none" 
                                    value={diagnosis} onChange={e => setDiagnosis(e.target.value)} 
                                />
                            </div>
                            <div>
                                <label className="block text-sm font-medium text-slate-700 mb-1">Prescription</label>
                                <input 
                                    maxLength={4000}
                                    className="w-full px-4 py-2 border border-slate-200 rounded-xl focus:ring-1 focus:ring-blue-500 outline-none" 
                                    value={prescription} onChange={e => setPrescription(e.target.value)} 
                                />
                            </div>
                            <div>
                                <label className="block text-sm font-medium text-slate-700 mb-1">Treatment and care provided</label>
                                <textarea
                                    maxLength={4000}
                                    className="w-full px-4 py-2 border border-slate-200 rounded-xl focus:ring-1 focus:ring-blue-500 outline-none"
                                    value={treatment} onChange={e => setTreatment(e.target.value)}
                                />
                            </div>
                            <div>
                                <label className="block text-sm font-medium text-slate-700 mb-1">Additional Notes</label>
                                <textarea 
                                    maxLength={4000}
                                    className="w-full px-4 py-2 border border-slate-200 rounded-xl focus:ring-1 focus:ring-blue-500 outline-none h-24 resize-none" 
                                    value={notes} onChange={e => setNotes(e.target.value)} 
                                ></textarea>
                            </div>
                            <div className="flex justify-end gap-3 mt-4">
                                <button
                                    type="button"
                                    onClick={() => {
                                        setSelectedApt(null);
                                        clearRecordForm();
                                    }}
                                    className="px-4 py-2 text-slate-600 hover:bg-slate-50 rounded-xl font-medium transition-colors"
                                >
                                    Cancel
                                </button>
                                <button type="submit" className="px-4 py-2 bg-blue-600 text-white rounded-xl font-medium hover:bg-blue-700 transition-colors">
                                    Save Record
                                </button>
                            </div>
                        </form>
                    </div>
                </div>
            )}

        </div>
    );
};

export default StaffDashboard;
