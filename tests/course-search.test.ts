import assert from 'node:assert/strict';
import test from 'node:test';
import { searchCourses } from '../src/shared/courseSearch.ts';

const courses = [
    { code: 'CSC241', name: 'Object Oriented Programming', aliases: ['oop'] },
    { code: 'CSC103', name: 'Programming Fundamentals', aliases: ['pf'] },
    { code: 'HUM121', name: 'Technical and Business Writing', aliases: ['tbw', 'tnb', 'tnw'] },
];

test('alias search finds course', () => {
    assert.equal(searchCourses(courses, 'oop')[0].code, 'CSC241');
    assert.equal(searchCourses(courses, 'tnw')[0].code, 'HUM121');
});

test('single letter name search finds programming', () => {
    assert.ok(searchCourses(courses, 'p').some((c) => c.code === 'CSC103'));
});

test('name and code search', () => {
    assert.equal(searchCourses(courses, 'programming fundamentals')[0].code, 'CSC103');
    assert.equal(searchCourses(courses, 'csc241')[0].code, 'CSC241');
});

import { COURSE_DROPDOWN_MAX_HEIGHT, COURSE_DROPDOWN_MAX_RESULTS, courseDropdownMaxHeight, courseDropdownVisible } from '../src/shared/courseSearch.ts';

test('course dropdown hidden until first character', () => {
    assert.equal(courseDropdownVisible(''), false);
    assert.equal(courseDropdownVisible('   '), false);
    assert.equal(courseDropdownVisible('o'), true);
    assert.equal(COURSE_DROPDOWN_MAX_RESULTS, 5);
});

test('course dropdown height capped by keyboard gap and 5 entries', () => {
    // Plenty of room: 5-entry cap.
    assert.equal(courseDropdownMaxHeight(200, 800), COURSE_DROPDOWN_MAX_HEIGHT);
    // Keyboard top close below the field: only the gap (minus margin).
    assert.equal(courseDropdownMaxHeight(500, 620), 114);
    // Almost no gap: still one usable row, list scrolls inside.
    assert.equal(courseDropdownMaxHeight(600, 620), 48);
});
