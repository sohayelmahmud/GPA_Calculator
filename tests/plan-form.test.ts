import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const form = readFileSync(new URL('../src/web/components/study/PlanForm.tsx', import.meta.url), 'utf8');

test('plan form matches approved mock order: name, topics, chips, icons+Save, steppers, rest days last', () => {
  const at = (needle: string) => {
    const i = form.indexOf(needle);
    assert.ok(i >= 0, `missing ${needle}`);
    return i;
  };
  assert.ok(at('id="plan-name"') < at('id="plan-topics"'));
  assert.ok(at('id="plan-topics"') < at('hasChips &&'));
  assert.ok(at('hasChips &&') < at('aria-label="Target date"'));
  assert.ok(at('aria-label="Target date"') < at('aria-label="Tags and course"'));
  assert.ok(at('aria-label="Tags and course"') < at('onClick={onSave}'));
  assert.ok(at('Topics per day') < at('Revision days before target'));
  assert.ok(at('Revision days before target') < at('Rest days'));
});

test('plan form has no heading, labels, bordered fields, or dashed add chips', () => {
  assert.doesNotMatch(form, /<h2|New plan'|Edit plan'|Plan name<\/label>|Target \/ exam date|\+ tag|\+ course|border border-\[#e1e4df\]/);
  assert.match(form, /placeholder="New plan"/);
  assert.match(form, /Topics — one per line/);
});

test('plan form uses TaskForm clock/tag icons and combined tags+course panel', () => {
  assert.match(form, /Icon name="clock-outline" className="h-6 w-6" strokeWidth=\{2\}/);
  assert.match(form, /Icon name="tag" className="h-6 w-6" strokeWidth=\{2\}/);
  assert.match(form, />Personal tags</);
  assert.match(form, />Course</);
  assert.doesNotMatch(form, /'course' \| 'date'|'tag' \| 'course'/);
});

test('plan calendar matches TaskForm: pick stays open, red Cancel restores, Done keeps', () => {
  const task = readFileSync(new URL('../src/web/components/tasks/TaskForm.tsx', import.meta.url), 'utf8');
  assert.match(form, /onPick=\{\(d\) => setDraft\(\{ \.\.\.draft, targetDate: d \}\)\}/);
  assert.doesNotMatch(form, /targetDate: d \}\); setOpenPanel\(null\)/);
  assert.match(form, /onClick=\{cancelDatePanel\}\s+className="[^"]*text-red-600"[^>]*>Cancel<\/button>/);
  assert.match(task, /onClick=\{cancelDatePanel\} className="[^"]*text-red-600"[^>]*>Cancel<\/button>/);
  // Old style (Jim): calendar Cancel/Done are text only, no outline/box, text-height.
  assert.match(form, /className="text-sm font-bold text-red-600" style=\{\{ minHeight: 0 \}\}>Cancel<\/button>/);
  assert.match(task, /className="text-sm font-bold text-red-600" style=\{\{ minHeight: 0 \}\}>Cancel<\/button>/);
  assert.match(form, /className="text-sm font-bold text-\[#16336d\]" style=\{\{ minHeight: 0 \}\}>Done<\/button>/);
  assert.match(task, /className="text-sm font-bold text-\[#16336d\]" style=\{\{ minHeight: 0 \}\}>Done<\/button>/);
  assert.match(form, /setDateBefore\(draft\.targetDate\)/);
  assert.match(form, /targetDate: dateBefore/);
});
