import assert from 'node:assert/strict';
import test from 'node:test';
import {
  addDays, capacityCheck, cleanTopics, diffDays, enqueueStudyPlanOp,
  isValidDateOnly, isValidStudyPlanQueue, lastTopicDate, mergeEditedTopics,
  pktToday, planStats, rebalancePlan, spreadDates, spreadPlanItems,
  validateStudyPlan, weekdayOf, type StudyPlan,
} from '../src/shared/studyPlan.ts';

function makePlan(overrides: Partial<StudyPlan> = {}): StudyPlan {
  const titles = overrides.items?.map((item) => item.title) ?? ['Sets', 'Functions', 'Recurrence', 'Graphs'];
  return {
    id: 'plan-1', name: 'DS Final', targetDate: '2027-01-13', courseCode: 'CSC102',
    topicsPerDay: 2, restDays: [], revisionBufferDays: 0, archived: false,
    createdAt: '2026-12-19T00:00:00.000Z', updatedAt: '2026-12-19T00:00:00.000Z',
    items: titles.map((title, index) => ({
      id: `item-${index}`, title, sortOrder: index, scheduledDate: null, done: false, doneAt: null,
    })),
    ...overrides,
  };
}

test('date-only math: month/year edges, weekday, validity', () => {
  assert.equal(addDays('2026-12-31', 1), '2027-01-01');
  assert.equal(addDays('2027-01-13', -3), '2027-01-10');
  assert.equal(diffDays('2026-12-19', '2027-01-13'), 25);
  assert.equal(weekdayOf('2026-12-19'), 6); // Saturday
  assert.equal(isValidDateOnly('2027-02-29'), false);
  assert.equal(isValidDateOnly('2028-02-29'), true);
  assert.equal(isValidDateOnly('13-01-2027'), false);
  // 20:00 UTC = 01:00 PKT next day.
  assert.equal(pktToday(new Date('2026-12-19T20:00:00Z')), '2026-12-20');
});

test('paste cleaning: bullets, numbers, blanks, duplicates, 100 topics', () => {
  assert.deepEqual(
    cleanTopics('- Sets\n2. Functions\n\n* sets\n  Recurrence   relations \n• Graphs'),
    ['Sets', 'Functions', 'Recurrence relations', 'Graphs'],
  );
  const hundred = cleanTopics(Array.from({ length: 100 }, (_, i) => `Topic ${i + 1}`).join('\n'));
  assert.equal(hundred.length, 100);
  assert.deepEqual(cleanTopics(''), []);
});

test('spread skips rest days and respects topics/day', () => {
  // 19 Dec 2026 is Saturday; rest Sunday (0).
  assert.deepEqual(spreadDates(5, '2026-12-19', 2, [0]),
    ['2026-12-19', '2026-12-19', '2026-12-21', '2026-12-21', '2026-12-22']);
  assert.deepEqual(spreadDates(0, '2026-12-19', 2, []), []);
});

test('capacity: 40 topics, 10 study days, 2/day impossible, needs 4/day', () => {
  const check = capacityCheck(40, '2027-01-01', {
    targetDate: '2027-01-11', topicsPerDay: 2, restDays: [], revisionBufferDays: 0,
  });
  assert.equal(check.availableDays, 10);
  assert.equal(check.fits, false);
  assert.equal(check.neededPerDay, 4);
  const fits = capacityCheck(20, '2027-01-01', {
    targetDate: '2027-01-11', topicsPerDay: 2, restDays: [], revisionBufferDays: 0,
  });
  assert.equal(fits.fits, true);
  // No target always fits; past target never fits.
  assert.equal(capacityCheck(40, '2027-01-01', {
    targetDate: null, topicsPerDay: 2, restDays: [], revisionBufferDays: 0,
  }).fits, true);
  assert.equal(capacityCheck(1, '2027-01-12', {
    targetDate: '2027-01-11', topicsPerDay: 2, restDays: [], revisionBufferDays: 0,
  }).fits, false);
});

test('revision buffer keeps days before target free', () => {
  assert.equal(lastTopicDate({ targetDate: '2027-01-13', revisionBufferDays: 2 }), '2027-01-10');
  assert.equal(lastTopicDate({ targetDate: null, revisionBufferDays: 2 }), null);
});

test('stats: today, overdue, percent, behind; done untouched on respread', () => {
  const plan = makePlan();
  plan.items = spreadPlanItems(plan, '2026-12-19');
  plan.items[0] = { ...plan.items[0], done: true, doneAt: '2026-12-19T10:00:00.000Z' };
  const stats = planStats(plan, '2026-12-21');
  assert.equal(stats.percent, 25);
  assert.equal(stats.overdueItems.length, 3); // 19,19,20,20 Dec at 2/day, Sets done
  assert.equal(stats.todayItems.length, 0);
  assert.equal(stats.status, 'behind');
  assert.equal(stats.daysLeft, 23);
  // Exam moved: re-spread undone from today, done keeps date/state.
  const moved = { ...plan, targetDate: '2027-01-20' };
  const respread = spreadPlanItems(moved, '2026-12-21');
  assert.equal(respread[0].scheduledDate, '2026-12-19');
  assert.equal(respread[0].done, true);
  assert.equal(respread[1].scheduledDate, '2026-12-21');
});

test('rebalance: spread, catchup, keep with real numbers', () => {
  const plan = makePlan({ topicsPerDay: 1 });
  plan.items = spreadPlanItems(plan, '2026-12-19'); // 19,20,21,22
  const keep = rebalancePlan(plan, 'keep', '2026-12-21');
  assert.equal(keep.moved, 0);
  const spread = rebalancePlan(plan, 'spread', '2026-12-21');
  assert.deepEqual(spread.items.map((item) => item.scheduledDate),
    ['2026-12-21', '2026-12-22', '2026-12-23', '2026-12-24']);
  assert.equal(spread.finishDate, '2026-12-24');
  const catchup = rebalancePlan(plan, 'catchup', '2026-12-21');
  // Overdue Sets+Functions land on 21/22 Dec on top; future kept.
  assert.deepEqual(catchup.items.map((item) => item.scheduledDate),
    ['2026-12-21', '2026-12-22', '2026-12-21', '2026-12-22']);
  assert.equal(catchup.moved, 2);
});

test('edit merge keeps done by title, drops removed, appends new', () => {
  const plan = makePlan();
  plan.items[0] = { ...plan.items[0], done: true, scheduledDate: '2026-12-19' };
  let n = 0;
  const merged = mergeEditedTopics(plan.items, ['Sets', 'Trees'], () => `new-${n++}`);
  assert.equal(merged.length, 2);
  assert.equal(merged[0].done, true);
  assert.equal(merged[1].done, false);
  assert.equal(merged[1].id, 'new-0');
});

test('validation rejects bad shapes, normalizes good ones', () => {
  assert.equal(validateStudyPlan(null), null);
  assert.equal(validateStudyPlan({ ...makePlan(), name: '  ' }), null);
  assert.equal(validateStudyPlan({ ...makePlan(), targetDate: '2027-13-01' }), null);
  assert.equal(validateStudyPlan({ ...makePlan(), topicsPerDay: 0 }), null);
  const dup = makePlan();
  dup.items[1] = { ...dup.items[1], id: dup.items[0].id };
  assert.equal(validateStudyPlan(dup), null);
  const ok = validateStudyPlan({ ...makePlan(), courseCode: 'csc102', restDays: [0, 0, 9] });
  assert.equal(ok?.courseCode, 'CSC102');
  assert.deepEqual(ok?.restDays, [0]);
  const tagged = validateStudyPlan({ ...makePlan(), tags: [
    { title: 'Focus', color: '#7c3aed', group: 'Personal' },
    { title: 'focus', color: '#000000', group: 'Personal' },
    { title: 'Bad', color: 'red', group: 'Nope' },
  ] });
  assert.deepEqual(tagged?.tags, [
    { title: 'Focus', color: '#7c3aed', group: 'Personal' },
    { title: 'Bad', color: '#16336d', group: 'Personal' },
  ]);
});

test('offline queue: latest snapshot wins, delete cancels upsert', () => {
  const plan = makePlan();
  let queue = enqueueStudyPlanOp([], { kind: 'upsert', plan });
  queue = enqueueStudyPlanOp(queue, { kind: 'upsert', plan: { ...plan, name: 'Renamed' } });
  assert.equal(queue.length, 1);
  assert.equal(queue[0].kind === 'upsert' && queue[0].plan.name, 'Renamed');
  queue = enqueueStudyPlanOp(queue, { kind: 'delete', planId: plan.id });
  assert.deepEqual(queue, [{ kind: 'delete', planId: plan.id }]);
  assert.equal(isValidStudyPlanQueue(queue), true);
  assert.equal(isValidStudyPlanQueue([{ kind: 'upsert', plan: { id: 'x' } }]), false);
  assert.equal(isValidStudyPlanQueue('nope'), false);
});

test('plan detail back, card layout and settings shape (Jim, 20 Dec 2026)', async () => {
  const { readFileSync } = await import('node:fs');
  const page = readFileSync(new URL('../src/web/components/study/StudyPlansPage.tsx', import.meta.url), 'utf8');
  // Detail is a history entry above All plans, so phone back
  // lands on All plans first.
  assert.match(page, /planDetail: id/);
  assert.match(page, /const closePlanDetail = \(\) => navigate\(-1\)/);
  // + only on All plans, never inside a plan.
  assert.match(page, /\{!draft && !openPlan && \(/);
  // Full-width plan cards.
  assert.match(page, /grid grid-cols-1 gap-2\.5/);
  assert.doesNotMatch(page, /grid-cols-2/);
  // No Manage plans; Manage tags is the shared CRUD panel.
  assert.doesNotMatch(page, /Manage plans <Icon/);
  assert.match(page, /<ManageTagsPanel/);
  assert.match(page, /createStudentHubTaskTag/);
  // Upcoming expands inside its own card, no separate card below.
  assert.doesNotMatch(page, /showUpcoming && \(\s*<Card/);
});

test('empty task/plan sections hide on Calendar and Home (Jim, 20 Dec 2026)', async () => {
  const { readFileSync } = await import('node:fs');
  const calendar = readFileSync(new URL('../src/web/components/schedule/TimetableTab.tsx', import.meta.url), 'utf8');
  assert.match(calendar, /showOnCalendar && selectedOwnTasks\.length > 0/);
  assert.match(calendar, /showOnCalendar && selectedPlanTopics\.length > 0/);
  assert.doesNotMatch(calendar, /No tasks\{selectedDate/);
  assert.doesNotMatch(calendar, /No plan topics\{selectedDate/);
  const tasksCard = readFileSync(new URL('../src/web/components/tasks/TasksCard.tsx', import.meta.url), 'utf8');
  assert.match(tasksCard, /own\.today\.length > 0 \|\| own\.upcoming\.length > 0/);
  assert.doesNotMatch(tasksCard, /No tasks today/);
  const plansCard = readFileSync(new URL('../src/web/components/study/PlansCard.tsx', import.meta.url), 'utf8');
  assert.match(plansCard, /if \(rows\.length === 0\) return null/);
  assert.doesNotMatch(plansCard, /No plan topics today/);
});

test('entering Tasks re-reads tags made in Plan settings', async () => {
  const { readFileSync } = await import('node:fs');
  const hub = readFileSync(new URL('../src/web/pages/StudentHub.tsx', import.meta.url), 'utf8');
  assert.match(hub, /if \(activeTab === 'Tasks'\) void refreshTasks\(\)/);
});
