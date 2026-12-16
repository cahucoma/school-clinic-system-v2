function normalizeTime(value) {
    return String(value).slice(0, 5);
}

function timeToMinutes(value) {
    const [hours, minutes] = normalizeTime(value).split(':').map(Number);
    return hours * 60 + minutes;
}

function getIsoWeekday(date) {
    const day = new Date(`${date}T00:00:00Z`).getUTCDay();
    return day === 0 ? 7 : day;
}

function buildScheduleSlots(schedule, settings) {
    const startMinutes = timeToMinutes(schedule.start_time);
    const endMinutes = timeToMinutes(schedule.end_time);
    const duration = Number(settings.appointmentDurationMinutes);
    const breakStart = schedule.break_start ? timeToMinutes(schedule.break_start) : null;
    const breakEnd = schedule.break_end ? timeToMinutes(schedule.break_end) : null;
    const slots = [];

    if (!Number.isInteger(duration) || duration < 1) return slots;

    for (let start = startMinutes; start + duration <= endMinutes; start += duration) {
        const end = start + duration;
        const overlapsBreak = breakStart !== null && breakEnd !== null
            && start < breakEnd && end > breakStart;
        if (overlapsBreak) continue;
        slots.push({
            startTime: `${String(Math.floor(start / 60)).padStart(2, '0')}:${String(start % 60).padStart(2, '0')}`,
            endTime: `${String(Math.floor(end / 60)).padStart(2, '0')}:${String(end % 60).padStart(2, '0')}`,
        });
    }

    return slots;
}

async function materializeStaffSlotsForRange(connection, from, to) {
    const [todayRows] = await connection.query(
        "SELECT DATE_FORMAT(CURRENT_DATE(), '%Y-%m-%d') AS today"
    );
    const firstDate = from < todayRows[0].today ? todayRows[0].today : from;
    if (firstDate > to) return 0;

    const [settingRows] = await connection.query(
        'SELECT setting_key, setting_value FROM clinic_settings'
    );
    const values = Object.fromEntries(settingRows.map((row) => [row.setting_key, row.setting_value]));
    const settings = {
        openingTime: values.opening_time || '08:00',
        closingTime: values.closing_time || '17:00',
        appointmentDurationMinutes: Number(values.appointment_duration_minutes || 30),
    };
    const [schedules] = await connection.query(`
        SELECT staff_schedules.schedule_id, staff_schedules.staff_id, staff_schedules.day_of_week,
               TIME_FORMAT(staff_schedules.start_time, '%H:%i') AS start_time,
               TIME_FORMAT(staff_schedules.end_time, '%H:%i') AS end_time,
               TIME_FORMAT(staff_schedules.break_start, '%H:%i') AS break_start,
               TIME_FORMAT(staff_schedules.break_end, '%H:%i') AS break_end,
               DATE_FORMAT(staff_schedules.effective_date, '%Y-%m-%d') AS effective_date
        FROM staff_schedules
        JOIN staff ON staff.staff_id = staff_schedules.staff_id
        JOIN users ON users.user_id = staff.user_id
        WHERE staff_schedules.is_active = TRUE
          AND staff_schedules.effective_date <= ?
          AND users.account_status = 'active'
    `, [to]);

    const schedulesByWeekday = new Map();
    for (const schedule of schedules) {
        const weekdaySchedules = schedulesByWeekday.get(Number(schedule.day_of_week)) || [];
        weekdaySchedules.push(schedule);
        schedulesByWeekday.set(Number(schedule.day_of_week), weekdaySchedules);
    }

    const rows = [];
    for (let date = firstDate; date <= to;) {
        const weekday = getIsoWeekday(date);
        for (const schedule of schedulesByWeekday.get(weekday) || []) {
            if (schedule.effective_date > date) continue;
            const slots = buildScheduleSlots(schedule, settings).filter((slot) => (
                slot.startTime >= settings.openingTime && slot.endTime <= settings.closingTime
            ));
            for (const slot of slots) {
                rows.push([
                    schedule.staff_id,
                    schedule.schedule_id,
                    date,
                    slot.startTime,
                    slot.endTime,
                ]);
            }
        }
        const nextDate = new Date(`${date}T00:00:00Z`);
        nextDate.setUTCDate(nextDate.getUTCDate() + 1);
        date = nextDate.toISOString().slice(0, 10);
    }

    const batchSize = 500;
    for (let offset = 0; offset < rows.length; offset += batchSize) {
        const batch = rows.slice(offset, offset + batchSize);
        const placeholders = batch.map(() => '(?, ?, ?, ?, ?)').join(', ');
        await connection.query(`
            INSERT INTO time_slots (staff_id, schedule_id, slot_date, start_time, end_time)
            VALUES ${placeholders}
            ON DUPLICATE KEY UPDATE slot_id = LAST_INSERT_ID(slot_id)
        `, batch.flat());
    }

    return rows.length;
}

async function isScheduleSlotValid(connection, slot) {
    if (slot.schedule_id === null || slot.schedule_id === undefined) return true;
    const [schedules] = await connection.query(`
        SELECT schedule_id
        FROM staff_schedules
        WHERE schedule_id = ? AND is_active = TRUE
          AND effective_date <= ?
          AND day_of_week = WEEKDAY(?) + 1
          AND start_time <= ? AND end_time >= ?
          AND (break_start IS NULL
               OR ? >= break_end
               OR ? <= break_start)
        FOR UPDATE
    `, [
        slot.schedule_id,
        slot.slot_date,
        slot.slot_date,
        slot.start_time,
        slot.end_time,
        slot.start_time,
        slot.end_time,
    ]);
    return schedules.length > 0;
}

module.exports = {
    buildScheduleSlots,
    getIsoWeekday,
    isScheduleSlotValid,
    materializeStaffSlotsForRange,
    timeToMinutes,
};
