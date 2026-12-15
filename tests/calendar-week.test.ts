import test from 'node:test';
import assert from 'node:assert/strict';
import { EXPANDED_CALENDAR_ROWS, WEEKDAY_LETTERS, calendarFoldHeight, expandedWeeksOf, clampDragOffset, headerMonthOf, inlineMonthLabel, isCurrentWeek, mondayOfDate, shiftWeek, snapDurationMs, snapTargetOffset, snapWeekDirection, swipeDirection, weekDaysOf, dateKeyOf } from '../src/shared/calendarWeek.ts';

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

test('snapWeekDirection: nearest week by drag distance alone', () => {
  assert.equal(snapWeekDirection(-100, 0, 346), 0); // slow short drag returns
  assert.equal(snapWeekDirection(-180, 0, 346), 1); // past half page: next
  assert.equal(snapWeekDirection(180, 0, 346), -1); // past half page: previous
  assert.equal(snapWeekDirection(100, 0, 346), 0);
});
test('snapWeekDirection: flick momentum carries a short drag over', () => {
  assert.equal(snapWeekDirection(-30, -0.7, 346), 1); // fast flick left
  assert.equal(snapWeekDirection(30, 0.7, 346), -1); // fast flick right
  assert.equal(snapWeekDirection(-30, -0.2, 346), 0); // gentle release stays
  // Flick back against a long drag cancels it.
  assert.equal(snapWeekDirection(-200, 0.8, 346), 0);
});
test('clampDragOffset: one page max either way', () => {
  assert.equal(clampDragOffset(-500, 346), -346);
  assert.equal(clampDragOffset(500, 346), 346);
  assert.equal(clampDragOffset(-120, 346), -120);
});
test('snapDurationMs: bounded, faster flick settles quicker', () => {
  assert.ok(snapDurationMs(300, 0) >= 300);
  assert.ok(snapDurationMs(300, -3) < snapDurationMs(300, 0));
  assert.ok(snapDurationMs(10, -5) >= 140);
  assert.ok(snapDurationMs(1000, 0) <= 320);
});

test('snapTargetOffset: return-to-same-week settles at exactly 0 (Monday-aligned)', () => {
  assert.equal(snapTargetOffset(0, 346), 0);
  assert.equal(snapTargetOffset(1, 346), -346);
  assert.equal(snapTargetOffset(-1, 346), 346);
  // Slow drag released mid-week must snap back to 0, never stay partial.
  assert.equal(snapTargetOffset(snapWeekDirection(140, 0, 346), 346), 0);
  assert.equal(snapTargetOffset(snapWeekDirection(-140, 0, 346), 346), 0);
});

test('fixed weekday letters are Monday-first and never part of scrolling cells', () => {
  assert.deepEqual([...WEEKDAY_LETTERS], ['M', 'T', 'W', 'T', 'F', 'S', 'S']);
});

test('expanded weeks anchor on strip week, following Mondays unfold below', () => {
  const monday = new Date(2026, 11, 28); // strip week Dec 28 - Jan 3
  const weeks = expandedWeeksOf(monday);
  assert.equal(EXPANDED_CALENDAR_ROWS, 5);
  assert.equal(weeks.length, EXPANDED_CALENDAR_ROWS);
  assert.equal(dateKeyOf(weeks[0][0]), '2026-12-28'); // first row = strip week, stays
  assert.equal(dateKeyOf(weeks[0][6]), '2027-01-03');
  assert.equal(dateKeyOf(weeks[1][0]), '2027-01-04');
  assert.equal(dateKeyOf(weeks[4][0]), '2027-01-25');
  for (const week of weeks) assert.equal(week[0].getDay(), 1); // every row Monday start
  assert.equal(inlineMonthLabel(weeks[0][4], weeks[0][0]), 'Jan');
});

test('fold height: one row collapsed, expanded rows + footer expanded', () => {
  assert.equal(calendarFoldHeight(44, false), 44);
  assert.equal(calendarFoldHeight(44, true), EXPANDED_CALENDAR_ROWS * 44 + (EXPANDED_CALENDAR_ROWS - 1) * 6 + 34);
  assert.equal(calendarFoldHeight(0, true), 0);
});
