import assert from 'node:assert/strict';
import test from 'node:test';
import { canonSection, crSectionLabel, isAppointed } from '../src/shared/crSections.ts';

test('canonSection normalises every spelling', () => {
    assert.equal(canonSection('B', 2), '2B');
    assert.equal(canonSection('2B', 2), '2B');
    assert.equal(canonSection('bcs-2b', 2), '2B');
    assert.equal(canonSection('A', 1), '1A');
    assert.equal(canonSection('1', 1), '1');
    assert.equal(canonSection(null, 1), '1');
    assert.equal(canonSection(null, 2), '2');
    assert.equal(canonSection('', 3), '3');
    assert.equal(canonSection(null, null), null);
});

const appointments = [
    { program: 'BCS', semester: 2, section: '2A' },
    { program: 'BCS', semester: 2, section: '2B' },
    { program: 'BAI', semester: 1, section: '1' },
];

test('isAppointed matches appointed sections in any spelling', () => {
    assert.equal(isAppointed(appointments, 'BCS', 2, 'B'), true);
    assert.equal(isAppointed(appointments, 'bcs', 2, '2A'), true);
    assert.equal(isAppointed(appointments, 'BAI', 1, null), true);
    assert.equal(isAppointed(appointments, 'BAI', 1, '1'), true);
});

test('isAppointed rejects other sections, semesters and programmes', () => {
    assert.equal(isAppointed(appointments, 'BCS', 2, 'C'), false);
    assert.equal(isAppointed(appointments, 'BCS', 3, 'B'), false);
    assert.equal(isAppointed(appointments, 'BSE', 2, 'B'), false);
    // Whole-semester (null section) is not covered by a 2B appointment.
    assert.equal(isAppointed(appointments, 'BCS', 2, null), false);
    assert.equal(isAppointed([], 'BCS', 2, 'B'), false);
    assert.equal(isAppointed(appointments, null, 2, 'B'), false);
});

test('crSectionLabel formats programme-section', () => {
    assert.equal(crSectionLabel({ program: 'BCS', semester: 2, section: 'B' }), 'BCS-2B');
    assert.equal(crSectionLabel({ program: 'BAI', semester: 1, section: null }), 'BAI-1');
});

import { makeupStatus, normalizeMakeupType, sortMakeupForCr, timesOverlap, weekdayOfDate } from '../src/shared/makeup.ts';

test('makeupStatus splits past/today/upcoming by local date', () => {
    assert.equal(makeupStatus('2026-12-13', '2026-12-14'), 'past');
    assert.equal(makeupStatus('2026-12-14', '2026-12-14'), 'today');
    assert.equal(makeupStatus('2026-12-20', '2026-12-14'), 'upcoming');
});

test('weekdayOfDate is timezone-safe', () => {
    assert.equal(weekdayOfDate('2026-12-14'), 'Mon');
    assert.equal(weekdayOfDate('2026-12-19'), 'Sat');
    assert.equal(weekdayOfDate('2026-12-20'), 'Sun');
    assert.equal(weekdayOfDate('not-a-date'), '');
});

test('timesOverlap warns on real overlap, not back-to-back', () => {
    assert.equal(timesOverlap('10:00', '12:00', '11:30', '13:00'), true);
    assert.equal(timesOverlap('10:00', '11:30', '11:30', '13:00'), false);
    assert.equal(timesOverlap('08:30', '10:00', '11:30', '13:00'), false);
    assert.equal(timesOverlap('', '', '11:30', '13:00'), false);
});

test('sortMakeupForCr: upcoming soonest first, past greyed at bottom', () => {
    const list = [
        { date: '2026-12-10', start: '08:30' },
        { date: '2026-12-20', start: '10:00' },
        { date: '2026-12-14', start: '12:30' },
        { date: '2026-12-12', start: '08:30' },
    ];
    assert.deepEqual(
        sortMakeupForCr(list, '2026-12-14').map((m) => m.date),
        ['2026-12-14', '2026-12-20', '2026-12-12', '2026-12-10'],
    );
});

test('normalizeMakeupType keeps Lecture/Lab/Hybrid, defaults Lecture', () => {
    assert.equal(normalizeMakeupType('Lab'), 'Lab');
    assert.equal(normalizeMakeupType('hybrid'), 'Hybrid');
    assert.equal(normalizeMakeupType('Lecture'), 'Lecture');
    assert.equal(normalizeMakeupType(''), 'Lecture');
    assert.equal(normalizeMakeupType(undefined), 'Lecture');
    assert.equal(normalizeMakeupType('Seminar'), 'Lecture');
});

import {
    applyClassExceptions,
    exceptionCoversDate,
    isHeroEligible,
    parseClassExceptionFields,
    selectBulkSlots,
    type ClassException,
} from '../src/shared/classExceptions.ts';

const dsSlot = {
    id: 'slot-ds', course_code: 'CSC102', day_of_week: 'Thu',
    start_time: '16:00', end_time: '17:30', room: '107',
};
const oopSlot = {
    id: 'slot-oop', course_code: 'CSC241', day_of_week: 'Fri',
    start_time: '08:30', end_time: '10:00', room: 'CL-8',
};
const exception = (over: Partial<ClassException>): ClassException => ({
    id: 'ex-1', program: 'BCS', semester: 2, section: '2B',
    slotId: 'slot-ds', courseCode: 'CSC102', day: 'Thu',
    start: '16:00', end: '17:30', type: 'cancelled',
    startDate: '2026-12-24', endDate: '2026-12-24', permanent: false,
    note: '', link: '', ...over,
});

test('cancelled: greyed on its date only, hero skips it, no replacement needed', () => {
    const list = [exception({})];
    const onDay = applyClassExceptions([dsSlot, oopSlot], list, '2026-12-24');
    assert.equal(onDay.length, 2);
    assert.equal(onDay[0].classStatus, 'cancelled');
    assert.equal(isHeroEligible(onDay[0]), false);
    assert.equal(isHeroEligible(onDay[1]), true);
    const otherDay = applyClassExceptions([dsSlot], list, '2026-12-31');
    assert.equal(otherDay[0].classStatus, undefined);
});

test('cancelled date range covers every date inside it', () => {
    const ranged = exception({ startDate: '2026-12-24', endDate: '2027-01-07' });
    assert.equal(exceptionCoversDate(ranged, '2026-12-23'), false);
    assert.equal(exceptionCoversDate(ranged, '2026-12-24'), true);
    assert.equal(exceptionCoversDate(ranged, '2026-12-31'), true);
    assert.equal(exceptionCoversDate(ranged, '2027-01-07'), true);
    assert.equal(exceptionCoversDate(ranged, '2027-01-08'), false);
});

test('online: same day/time, room becomes Online, note/link carried', () => {
    const list = [exception({ type: 'online', note: 'Meet link in group', link: 'https://meet.example/x' })];
    const [slot] = applyClassExceptions([dsSlot], list, '2026-12-24');
    assert.equal(slot.classStatus, 'online');
    assert.equal(slot.room, 'Online');
    assert.equal(slot.start_time, '16:00');
    assert.equal(slot.end_time, '17:30');
    assert.equal(slot.exceptionNote, 'Meet link in group');
    assert.equal(slot.exceptionLink, 'https://meet.example/x');
    assert.equal(isHeroEligible(slot), true);
});

test('class off range hides forward, past history stays', () => {
    const list = [exception({ type: 'off', startDate: '2026-12-24', endDate: '2027-01-07' })];
    assert.equal(applyClassExceptions([dsSlot], list, '2026-12-17').length, 1);
    assert.equal(applyClassExceptions([dsSlot], list, '2026-12-24').length, 0);
    assert.equal(applyClassExceptions([dsSlot], list, '2026-12-31').length, 0);
    assert.equal(applyClassExceptions([dsSlot], list, '2027-01-14').length, 1);
});

test('class off permanent hides every date from start, never before', () => {
    const list = [exception({ type: 'off', permanent: true, endDate: null })];
    assert.equal(applyClassExceptions([dsSlot], list, '2026-12-17').length, 1);
    assert.equal(applyClassExceptions([dsSlot], list, '2026-12-24').length, 0);
    assert.equal(applyClassExceptions([dsSlot], list, '2027-06-01').length, 0);
});

test('exception matches by course/day/time when slot id differs (shared slot)', () => {
    const list = [exception({ slotId: 'shared-copy-id' })];
    const [slot] = applyClassExceptions([dsSlot], list, '2026-12-24');
    assert.equal(slot.classStatus, 'cancelled');
    const [other] = applyClassExceptions([oopSlot], list, '2026-12-24');
    assert.equal(other.classStatus, undefined);
});

test('strongest change wins: off over cancelled over online', () => {
    const list = [
        exception({ id: 'a', type: 'online' }),
        exception({ id: 'b', type: 'cancelled' }),
    ];
    assert.equal(applyClassExceptions([dsSlot], list, '2026-12-24')[0].classStatus, 'cancelled');
    assert.equal(applyClassExceptions([dsSlot], [...list, exception({ id: 'c', type: 'off' })], '2026-12-24').length, 0);
});

test('parseClassExceptionFields validates type, range, permanent, link', () => {
    assert.deepEqual(
        parseClassExceptionFields({ type: 'cancelled', startDate: '2026-12-24' }),
        { type: 'cancelled', startDate: '2026-12-24', endDate: '2026-12-24', permanent: false, note: '', link: '' },
    );
    assert.equal(parseClassExceptionFields({ type: 'off', startDate: '2026-12-24', permanent: true })?.endDate, null);
    // Permanent is class-off only; cancelled keeps its range.
    assert.equal(parseClassExceptionFields({ type: 'cancelled', startDate: '2026-12-24', permanent: true })?.permanent, false);
    assert.equal(parseClassExceptionFields({ type: 'nope', startDate: '2026-12-24' }), null);
    assert.equal(parseClassExceptionFields({ type: 'online', startDate: '24-12-2026' }), null);
    assert.equal(parseClassExceptionFields({ type: 'online', startDate: '2026-12-24', endDate: '2026-12-23' }), null);
    assert.equal(parseClassExceptionFields({ type: 'online', startDate: '2026-12-24', link: 'meet.example' }), null);
    assert.equal(parseClassExceptionFields({ type: 'online', startDate: '2026-12-24', link: 'https://meet.example/x' })?.link, 'https://meet.example/x');
});

test('whole-day bulk selects every regular class that weekday only', () => {
    const slots = [
        { id: 'a', day: 'Thu', start: '13:00', end: '14:30', type: 'Lecture' },
        { id: 'b', day: 'Thu', start: '14:30', end: '16:00', type: 'Lecture' },
        { id: 'c', day: 'Thu', start: '16:00', end: '17:30', type: 'Lab' },
        { id: 'd', day: 'Fri', start: '08:30', end: '10:00', type: 'Lecture' },
        { id: 'e', day: '', start: '', end: '', type: 'Hybrid' },
        { id: 'f', day: 'Thu', start: '18:00', end: '19:00', type: 'Hybrid' },
    ];
    // 2026-12-24 is a Thursday.
    assert.deepEqual(selectBulkSlots(slots, 'whole-day', '2026-12-24').map((x) => x.id), ['a', 'b', 'c']);
    assert.deepEqual(selectBulkSlots(slots, 'whole-day', '2026-12-25').map((x) => x.id), ['d']);
});

test('classes-off bulk selects every dated class; range/permanent hide forward only', () => {
    const slots = [
        { id: 'a', day: 'Thu', start: '13:00', end: '14:30', type: 'Lecture' },
        { id: 'd', day: 'Fri', start: '08:30', end: '10:00', type: 'Lecture' },
        { id: 'e', day: '', start: '', end: '', type: 'Hybrid' },
    ];
    assert.deepEqual(selectBulkSlots(slots, 'classes-off', '2026-12-24').map((x) => x.id), ['a', 'd']);
    const ranged = [exception({ type: 'off', scope: 'classes-off', groupId: 'g1', startDate: '2026-12-24', endDate: '2027-01-07' })];
    assert.equal(applyClassExceptions([dsSlot], ranged, '2026-12-17').length, 1);
    assert.equal(applyClassExceptions([dsSlot], ranged, '2026-12-31').length, 0);
    assert.equal(applyClassExceptions([dsSlot], ranged, '2027-01-14').length, 1);
    const permanent = [exception({ type: 'off', scope: 'classes-off', groupId: 'g1', permanent: true, endDate: null })];
    assert.equal(applyClassExceptions([dsSlot], permanent, '2026-12-17').length, 1);
    assert.equal(applyClassExceptions([dsSlot], permanent, '2027-06-01').length, 0);
});

test('whole-day online bulk keeps every class time, room Online', () => {
    const list = [
        exception({ id: 'w1', type: 'online', scope: 'whole-day', groupId: 'g2' }),
        exception({ id: 'w2', type: 'online', scope: 'whole-day', groupId: 'g2', slotId: 'slot-oop', courseCode: 'CSC241', day: 'Thu', start: '08:30', end: '10:00' }),
    ];
    const oopThu = { ...oopSlot, day_of_week: 'Thu' };
    const applied = applyClassExceptions([dsSlot, oopThu], list, '2026-12-24');
    assert.deepEqual(applied.map((x) => [x.classStatus, x.room, x.start_time]),
        [['online', 'Online', '16:00'], ['online', 'Online', '08:30']]);
    assert.equal(applyClassExceptions([dsSlot], list, '2026-12-31')[0].classStatus, undefined);
});
