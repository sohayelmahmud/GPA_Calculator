// QA Round 1 — explicit guest merge choice (report/06 item 2,
// report/03 "Guest work merges into the next account silently").
//
// EXPECTED on current code: [R1-FAIL] fail, [R1-PASS] pass.
// Coordinator run: node --test tests/qa-round1-guest-merge.test.ts
//
// Acceptance semantics QA is pinning (adapt wording/UI, not semantics):
//  - Guest plans/bookmarks/GPA merge ONLY after an explicit choice made
//    for that sign-in; default is NOT merge.
//  - Decline = guest copy stays device-only (not deleted, not uploaded),
//    and is not silently merged into a later different account either
//    without a fresh choice.
//  - Accept = merge once, then clear guest copy; second account sees
//    nothing to merge. Failed merge keeps the guest copy for retry.
//  - Empty guest data = no prompt. Google sign-in gets the same choice
//    as email login/register (plans/bookmarks merge on any sign-in).
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const src = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const studyPlansPage = src('src/web/components/study/StudyPlansPage.tsx');
const papersPage = src('src/web/components/papers/PapersPage.tsx');
const auth = src('src/web/pages/Auth.tsx');
// Implemented shape: the explicit choice is centralised in
// GuestMergePrompt (mounted in App for any signed-in user), and the
// per-page syncs no longer touch guest data at all.
const prompt = src('src/web/components/shared/GuestMergePrompt.tsx');
const app = src('src/web/App.tsx');

// NOTE: keep this tight. A loose /merge.*\?/ matched mergeSavedPapers(fresh
// ?? merged) and made the bookmarks case pass on unfixed code (QA run
// 22 Dec 2026) — a choice must be an actual prompt/decision, named as such.
const CHOICE = /(confirmDialog|mergeChoice|guestMergeChoice|askGuestMerge|promptGuestMerge|shouldMergeGuest)/;

test('[R1-FAIL] guest study plans do not auto-merge into whichever account signs in', () => {
  // Bug was: StudyPlansPage effect persisted guest plans + cleared
  // them with no choice. Now the page never reads guest plans; the
  // only merge path is the prompt's explicit "Add to this account".
  assert.doesNotMatch(studyPlansPage, /loadCachedPlans\(null\)|clearGuestPlans/,
    'StudyPlansPage must not merge/clear guest plans itself');
  assert.match(app, /<GuestMergePrompt/, 'signed-in users get the explicit merge choice');
  const mergeBlock = prompt.slice(prompt.indexOf('const merge = async'), prompt.indexOf('const keepOnDevice'));
  assert.match(prompt, /onClick=\{\(\) => void merge\(\)\}/,
    'guest plans persist only from the explicit merge button');
  assert.ok(mergeBlock.indexOf('loadCachedPlans(null)') < mergeBlock.indexOf('persistPlan'),
    'guest plans are read inside the chosen merge, not before it');
});

test('[R1-FAIL] guest bookmarks do not auto-merge on first signed-in Papers open', () => {
  // Bug was: firstSync merged loadGuestBookmarks() up, then cleared.
  // Now firstSync reads only this account's local bookmarks; guest
  // bookmarks move only through the explicit prompt choice.
  const block = papersPage.slice(papersPage.indexOf('const firstSync'), papersPage.indexOf('const firstSync') + 1600);
  assert.doesNotMatch(block, /loadGuestBookmarks|clearGuestBookmarks/,
    'Papers first sync must not touch guest bookmarks');
  assert.match(block, /loadBookmarks\(scope\)/, 'first sync is account-scoped only');
  assert.match(prompt, /loadGuestBookmarks\(\)/, 'guest bookmarks merge only in the prompt');
});

test('[R1-FAIL] guest GPA sync checkbox does not default to merge', () => {
  // Bug: useState(true) for syncGuest (Auth.tsx ~56, checkbox ~326-344).
  assert.doesNotMatch(auth, /const \[syncGuest, setSyncGuest\] = useState\(true\)/,
    'guest GPA merge must default OFF / require explicit opt-in');
});

test('[R1-FAIL] signed-in user without profile does not fall back to guest academic profile', () => {
  // Bug: loadAcademicProfile(userId) ?? loadAcademicProfile(null)
  // (StudyPlansPage ~64-69) shows guest programme/section under B.
  assert.doesNotMatch(studyPlansPage, /loadAcademicProfile\(userId\) \?\? loadAcademicProfile\(null\)/,
    'guest academic profile must not be used for a signed-in account without an explicit choice');
});

test('[R1-FAIL] declining merge keeps guest copy; clearing only after accepted+successful merge', () => {
  // clearGuest* is reachable only inside merge() (accepted) or
  // discard() (explicit confirmDialog). keepOnDevice / notNow —
  // the decline paths — clear nothing.
  const mergeBlock = prompt.slice(prompt.indexOf('const merge = async'), prompt.indexOf('const keepOnDevice'));
  assert.match(mergeBlock, /clearGuestPlans\(\)/);
  assert.match(mergeBlock, /clearGuestBookmarks\(\)/);
  assert.match(mergeBlock, /response\?\.ok[\s\S]{0,80}clearGuestData\(\)/,
    'guest GPA clears only after a successful server merge');
  const decline = prompt.slice(prompt.indexOf('const keepOnDevice'), prompt.indexOf('const discard'))
    + prompt.slice(prompt.indexOf('const notNow'), prompt.indexOf('return (', prompt.indexOf('const notNow')));
  assert.doesNotMatch(decline, /clearGuest/, 'declining must keep the guest copy');
  const discard = prompt.slice(prompt.indexOf('const discard'), prompt.indexOf('const notNow'));
  assert.ok(discard.indexOf('confirmDialog') < discard.indexOf('clearGuestPlans()'),
    'discard clears only after its own explicit confirmation');
});

// --- Guards ---------------------------------------------------------------

test('[R1-PASS] guest GPA clear already waits for sync success or explicit opt-out', () => {
  // Moved from the Auth register checkbox to the central prompt:
  // guest GPA clears only on a successful /api/sync-guest response
  // (or the confirmed discard), never on decline/failure.
  assert.match(prompt, /if \(response\?\.ok && (!isFailureBody\(body\) && )?isActiveAccountOwner\(userId\)\) clearGuestData\(\)/);
});

test('[R1-PASS] guest plans/bookmarks live under guest keys distinct from account keys', () => {
  const plansLib = src('src/web/lib/studyPlans.ts');
  assert.match(plansLib, /ownerId \?\? 'guest'/);
  const paperStore = src('src/web/components/papers/paperStore.ts');
  assert.match(paperStore, /loadGuestBookmarks/);
});

test('[R1-FAIL] declining is remembered for that account; a different account gets a fresh choice', () => {
  // Without a per-account declined/asked marker, decline either re-prompts
  // on every open (nagging) or, worse, the next account inherits the
  // decision and guest work merges/skips without ever being asked.
  // One central decision record per account, keyed by userId and
  // fingerprinted to the exact guest snapshot declined: that
  // account is not re-asked for the same work, a different account
  // (different key) gets a fresh choice, new guest work re-asks.
  assert.match(prompt, /guestMergeDecisionKey\(userId\)/,
    'decline must be recorded against the account that declined');
  assert.match(prompt, /decidedFingerprint !== snapshot\.fingerprint/,
    'the remembered decline covers only the declined snapshot');
});

test('[R1-FAIL] empty guest data prompts nothing; choice is gated on guest work existing', () => {
  // The prompt must be conditional on there being guest plans/bookmarks,
  // otherwise every first sign-in on a clean phone gets a pointless dialog.
  assert.match(prompt, /const visible = snapshot\.total > 0/,
    'prompt shows only when guest work exists');
  assert.match(prompt, /if \(!visible\) return null;/,
    'empty guest data renders no prompt');
});

test('[R1-FAIL] Google sign-in gets the same guest GPA merge choice as register', () => {
  // Bug: syncGuest choice exists only in the register handler; the Google
  // link is a bare /api/auth/google href, so guest GPA handling on that
  // path is whatever the next screen happens to do — no explicit choice.
  const googleAt = auth.indexOf('/api/auth/google');
  assert.ok(googleAt > 0);
  // Auth warns guest work will ask after sign-in (any method), and
  // the prompt mounts for ANY signed-in user in App — Google
  // sign-in lands there exactly like email login/register.
  assert.match(auth, /guestHasData[\s\S]{0,200}After signing in, you will be/,
    'Google path must not bypass the guest merge choice');
  assert.match(app, /\{user && \(\s*<GuestMergePrompt/,
    'prompt is keyed on being signed in, not on the sign-in method');
});
