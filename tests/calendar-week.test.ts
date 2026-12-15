import test from 'node:test';
import assert from 'node:assert/strict';
import { headerMonthOf, inlineMonthLabel, isCurrentWeek, mondayOfDate, shiftWeek, swipeDirection, weekDaysOf, dateKeyOf } from '../src/shared/calendarWeek.ts';

test('mondayOfDate: Sunday belongs to week starting previous Monday', () => {
  assert.equal(dateKeyOf(mondayOfDate(new Date(2026, 11, 20))), '2026-12-14'); // Sun 20 Dec
  assert.equal(dateKeyOf(mondayOfDate(new Date(2026, 11, 15))), '2026-12-14'); // Tue 15 Dec
});
test('header month = Monday month for Dec28-Jan3 week, Jan labelled inline', () => {
  const monday = new Date(2026, 11, 28);
  assert.equal(headerMonthOf(monday).getMonth(), 11);
  const days = weekDaysOf(monday);
  assert.equal(dateKeyOf(days[6]), '2027-01-03');
  assert.equal(inlineMonthLabel(days[4], monday), 'Jan'); // Fri 1 Jan
  assert.equal(inlineMonthLabel(days[0], monday), null);
});
test('no inline label when 1st is Monday (header already that month)', () => {
  const monday = new Date(2027, 1, 1); // Mon 1 Feb 2027
  assert.equal(inlineMonthLabel(monday, monday), null);
  assert.equal(headerMonthOf(monday).getMonth(), 1);
});
test('shiftWeek unlimited both ways, isCurrentWeek', () => {
  const monday = new Date(2026, 11, 14);
  assert.equal(dateKeyOf(shiftWeek(monday, 1)), '2026-12-21');
  assert.equal(dateKeyOf(shiftWeek(monday, -3)), '2026-11-23');
  assert.equal(isCurrentWeek(monday, new Date(2026, 11, 15)), true);
  assert.equal(isCurrentWeek(shiftWeek(monday, 1), new Date(2026, 11, 15)), false);
});
test('swipeDirection threshold', () => {
  assert.equal(swipeDirection(-60), 1);
  assert.equal(swipeDirection(60), -1);
  assert.equal(swipeDirection(-20), 0);
});
