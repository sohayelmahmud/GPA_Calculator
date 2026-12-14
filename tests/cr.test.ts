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
