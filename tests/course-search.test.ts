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
