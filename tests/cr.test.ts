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
