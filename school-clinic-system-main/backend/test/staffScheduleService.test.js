const test = require('node:test');
const assert = require('node:assert/strict');
const {
    buildScheduleSlots,
    getIsoWeekday,
} = require('../services/staffScheduleService');

test('recurring schedule slots respect shift boundaries and breaks', () => {
    const slots = buildScheduleSlots({
        start_time: '09:00',
        end_time: '12:00',
        break_start: '10:00',
        break_end: '10:30',
    }, { appointmentDurationMinutes: 30 });

    assert.deepEqual(slots, [
        { startTime: '09:00', endTime: '09:30' },
        { startTime: '09:30', endTime: '10:00' },
        { startTime: '10:30', endTime: '11:00' },
        { startTime: '11:00', endTime: '11:30' },
        { startTime: '11:30', endTime: '12:00' },
    ]);
});

test('recurring schedule slot generation rejects invalid configured durations', () => {
    assert.deepEqual(buildScheduleSlots({
        start_time: '09:00',
        end_time: '10:00',
        break_start: null,
        break_end: null,
    }, { appointmentDurationMinutes: 0 }), []);
});

test('weekly schedules use ISO weekdays with Monday first', () => {
    assert.equal(getIsoWeekday('2025-01-06'), 1);
    assert.equal(getIsoWeekday('2025-01-12'), 7);
});
