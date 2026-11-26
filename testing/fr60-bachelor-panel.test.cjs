// FR60 Bachelor Project panel: saved project/request vs unsaved selection, Reset to saved, failed and successful saves.
// Runs with node:test (no browser): the panel's state rules are bundled with esbuild and exercised directly.
const { test, before } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { createRequire } = require('node:module');
const clientRequire = createRequire(path.resolve(__dirname, '../client/package.json'));
const esbuild = clientRequire('esbuild');

let s;
before(async () => {
  const result = await esbuild.build({ entryPoints: [path.resolve(__dirname, '../client/src/advising/bachelorProjectState.js')], bundle: true, write: false, platform: 'node', format: 'cjs' });
  const module = { exports: {} };
  new Function('require', 'module', 'exports', result.outputFiles[0].text)(clientRequire, module, module.exports);
  s = module.exports;
});

const course = (offeringId, courseCode, category, creditHours = 4, contactHours = 4) => ({ offeringId, courseCode, courseName: courseCode, category, creditHours, contactHours });
const HUMA = course('o-huma', 'HUMA 1001', 'Humanities');
const DE = course('o-de404', 'DE 404', 'Humanities');
const CSEN = course('o-csen1001', 'CSEN 1001', 'Core');
const pendingRequest = { _id: 'r1', coordinatorDecision: 'Pending', settlementStatus: 'Unsettled', displayStatus: 'Pending', requestedHours: 4 };

// What the server returned after the earlier successful save: Spring project with HUMA 1001, request Pending, 4 h.
const savedView = (over = {}) => ({
  academicTerm: { _id: 'winter26', name: 'Winter 2026', season: 'Winter' },
  seasons: { Winter: { academicTerm: { name: 'Winter 2026' }, candidates: [] }, Spring: { academicTerm: { name: 'Spring 2027 (TEST)' }, candidates: [HUMA, DE, CSEN] } },
  project: { season: 'Spring', academicTerm: { _id: 'spring27', name: 'Spring 2027 (TEST)' }, additionalCourses: [HUMA], graduatingWithinOneYear: true, extraHoursRequest: pendingRequest },
  ...over,
});
const loaded = (view = savedView()) => s.panelReducer(s.initialPanelState, { type: 'loaded', view });

test('a freshly loaded saved project has no unsaved changes', () => {
  const state = loaded();
  assert.deepEqual(state.edited, { season: 'Spring', offeringIds: ['o-huma'], graduatingWithinOneYear: true });
  assert.equal(s.hasUnsavedChanges(state.saved, state.edited), false);
  assert.equal(state.saved.academicTerm.name, 'Spring 2027 (TEST)');
});

test('unsaved changes are detected for courses, season and the graduating flag', () => {
  const base = loaded();
  const ticked = s.panelReducer(base, { type: 'toggle', offeringId: 'o-de404' });
  assert.equal(s.hasUnsavedChanges(ticked.saved, ticked.edited), true, 'added a course');
  assert.equal(s.hasUnsavedChanges(base.saved, s.panelReducer(base, { type: 'season', season: 'Winter' }).edited), true, 'changed season');
  assert.equal(s.hasUnsavedChanges(base.saved, s.panelReducer(base, { type: 'graduating', value: false }).edited), true, 'changed graduating flag');
  const back = s.panelReducer(ticked, { type: 'toggle', offeringId: 'o-de404' });
  assert.equal(s.hasUnsavedChanges(back.saved, back.edited), false, 'undoing the change by hand is not unsaved');
  // A project that was never saved is unsaved as soon as a season is chosen.
  const fresh = loaded(savedView({ project: null }));
  assert.equal(fresh.edited.season, 'Winter', 'the draft\'s own season is preselected');
  assert.equal(s.hasUnsavedChanges(fresh.saved, fresh.edited), true);
});

test('Reset to saved restores the saved season, project term, courses, graduating flag and counters', () => {
  let state = loaded();
  state = s.panelReducer(state, { type: 'toggle', offeringId: 'o-de404' });
  state = s.panelReducer(state, { type: 'toggle', offeringId: 'o-csen1001' });
  state = s.panelReducer(state, { type: 'graduating', value: false });
  assert.equal(s.selectionTotals([HUMA, DE, CSEN].filter((c) => state.edited.offeringIds.includes(c.offeringId))).extraHours, 12);
  state = s.panelReducer(state, { type: 'season', season: 'Winter' });
  state = s.panelReducer(state, { type: 'reset' });
  assert.deepEqual(state.edited, { season: 'Spring', offeringIds: ['o-huma'], graduatingWithinOneYear: true });
  assert.equal(state.saved.academicTerm.name, 'Spring 2027 (TEST)');
  assert.equal(s.hasUnsavedChanges(state.saved, state.edited), false);
  const totals = s.selectionTotals([HUMA, DE, CSEN].filter((c) => state.edited.offeringIds.includes(c.offeringId)));
  assert.deepEqual([totals.core, totals.humanities, totals.total, totals.extraHours], [0, 1, 1, 4]);
});

test('a rejected save keeps the selection, keeps "Unsaved changes" and leaves the saved request status untouched', () => {
  let state = loaded();
  state = s.panelReducer(state, { type: 'toggle', offeringId: 'o-de404' });
  state = s.panelReducer(state, { type: 'toggle', offeringId: 'o-csen1001' });
  const before = JSON.stringify({ saved: state.saved, project: state.view.project });
  const error = { message: 'Other students may not exceed 34 total hours. Standard allowance is 28h, requested extra is 12h (40h total).', hint: 'Reduce the requested courses.' };
  state = s.panelReducer(state, { type: 'saveFailed', error });
  assert.equal(state.error, error, 'the server\'s own validation error is shown');
  assert.deepEqual([...state.edited.offeringIds].sort(), ['o-csen1001', 'o-de404', 'o-huma'], 'selection kept for correction');
  assert.equal(s.hasUnsavedChanges(state.saved, state.edited), true, 'still unsaved');
  assert.equal(JSON.stringify({ saved: state.saved, project: state.view.project }), before, 'saved project and request unchanged');
  assert.equal(state.view.project.extraHoursRequest.requestedHours, 4);
  assert.equal(state.view.project.extraHoursRequest.coordinatorDecision, 'Pending');
  assert.equal(state.notice, '', 'no success message for a rejected save');
});

test('a successful save replaces the saved snapshot, clears "Unsaved changes" and shows the refreshed request', () => {
  let state = loaded();
  state = s.panelReducer(state, { type: 'toggle', offeringId: 'o-huma' });
  state = s.panelReducer(state, { type: 'toggle', offeringId: 'o-de404' });
  state = s.panelReducer(state, { type: 'saveFailed', error: { message: 'temporary' } });
  const serverAfterSave = savedView({ project: { ...savedView().project, additionalCourses: [DE], extraHoursRequest: { ...pendingRequest, requestedHours: 4, courses: [{ courseCode: 'DE404' }] } } });
  state = s.panelReducer(state, { type: 'saveSucceeded', view: serverAfterSave, notice: 'Saved. The pending extra-hours request was updated to 4 h.' });
  assert.equal(s.hasUnsavedChanges(state.saved, state.edited), false);
  assert.deepEqual(state.saved.offeringIds, ['o-de404']);
  assert.equal(state.error, null);
  assert.match(state.notice, /Saved/);
  assert.equal(state.view.project.extraHoursRequest.courses[0].courseCode, 'DE404');
});

test('official credit hours and contact hours stay separate in the counters', () => {
  const noCredits = course('o-de303', 'DE 303', 'Humanities', null, 4);
  const totals = s.selectionTotals([course('o-csen701', 'CSEN 701', 'Core', 5, 6), noCredits]);
  assert.equal(totals.extraHours, 5, 'only official credit hours are added; the 4 contact hours are not');
  assert.deepEqual(totals.missingCreditHours, ['DE 303']);
  assert.equal(totals.missingContactHours, 4);
  assert.deepEqual(s.selectionTotals([course('a', 'X', 'Core', 3)]).missingCreditHours, []);
});

test('courses without official credit hours can be ticked to test the limits, but the selection is not financially validated', () => {
  const noCredits = (id, code, category) => course(id, code, category, null, 4);
  let state = loaded(savedView({ project: null }));
  state = s.panelReducer(state, { type: 'season', season: 'Spring' });
  const rows = [noCredits('c1', 'CSEN 1001', 'Core'), noCredits('c2', 'CSEN 1002', 'Core'), noCredits('h1', 'DE 303', 'Humanities'), noCredits('h2', 'DE 404', 'Humanities'), noCredits('c3', 'CSEN 1003', 'Core')];
  for (const row of rows.slice(0, 4)) state = s.panelReducer(state, { type: 'toggle', offeringId: row.offeringId });
  let totals = s.selectionTotals(rows.filter((r) => state.edited.offeringIds.includes(r.offeringId)));
  assert.deepEqual([totals.core, totals.humanities, totals.total], [2, 2, 4], 'the 2/2/4 limits can be reached');
  assert.equal(totals.extraHours, 0, 'contact hours are never counted as credit hours');
  assert.equal(s.notFinanciallyValidated(totals), true);
  assert.equal(s.submissionBlocked(totals, s.hasUnsavedChanges(state.saved, state.edited)), true, 'saving is blocked');
  state = s.panelReducer(state, { type: 'toggle', offeringId: 'c3' });
  totals = s.selectionTotals(rows.filter((r) => state.edited.offeringIds.includes(r.offeringId)));
  assert.equal(totals.core, 3, 'exceeding the Core limit is visible');
  // An unchanged saved selection is not blocked: the existing request is kept as it is.
  assert.equal(s.submissionBlocked(totals, false), false);
});

test('Check selection result is shown, never saves, and is cleared by any edit', () => {
  let state = loaded();
  const before = JSON.stringify({ saved: state.saved, project: state.view.project });
  state = s.panelReducer(state, { type: 'toggle', offeringId: 'o-de404' });
  state = s.panelReducer(state, { type: 'checked', result: { counts: { core: 0, humanities: 2, total: 2 }, academicTerm: { name: 'Spring 2027 (TEST)' }, financial: { validated: false, status: 'OFFICIAL_CREDIT_HOURS_MISSING', message: 'Not financially validated' }, saved: false } });
  assert.equal(state.check.ok, true);
  assert.equal(state.check.result.saved, false);
  assert.equal(JSON.stringify({ saved: state.saved, project: state.view.project }), before, 'the saved project and request are untouched');
  assert.equal(s.hasUnsavedChanges(state.saved, state.edited), true, 'the checked selection is still unsaved');
  state = s.panelReducer(state, { type: 'toggle', offeringId: 'o-csen1001' });
  assert.equal(state.check, null, 'an edit clears the old check result');
  state = s.panelReducer(state, { type: 'checkFailed', error: { message: '3 Core courses were selected', hint: 'Deselect some courses.' } });
  assert.equal(state.check.ok, false);
  assert.equal(JSON.stringify({ saved: state.saved, project: state.view.project }), before);
});

// ======================================================================== Add/Save button state
const renderSaveButton = async (props) => {
  const React = clientRequire('react');
  const { renderToStaticMarkup } = clientRequire('react-dom/server');
  const result = await esbuild.build({
    entryPoints: [path.resolve(__dirname, '../client/src/advising/BachelorProjectPanel.jsx')], bundle: true, write: false, platform: 'node', format: 'cjs',
    external: ['react', 'react-dom', 'lucide-react'],
    plugins: [{ name: 'mock-api', setup(build) {
      build.onResolve({ filter: /^\.\/api\.js$/ }, (args) => ({ path: args.path, namespace: 'mock' }));
      build.onLoad({ filter: /.*/, namespace: 'mock' }, () => ({ contents: 'export const getBachelorProject = async () => ({}); export const saveBachelorProject = async () => ({}); export const removeBachelorProject = async () => ({}); export const checkBachelorProject = async () => ({});' }));
    } }],
  });
  const module = { exports: {} };
  new Function('require', 'module', 'exports', result.outputFiles[0].text)(clientRequire, module, module.exports);
  return renderToStaticMarkup(React.createElement(module.exports.SaveProjectButton, props));
};
const noCredits = (id, code, category) => course(id, code, category, null, 4);
const FOUR_WITHOUT_CREDITS = [noCredits('c1', 'CSEN 1001', 'Core'), noCredits('c2', 'CSEN 1002', 'Core'), noCredits('h1', 'DE 303', 'Humanities'), noCredits('h2', 'DE 404', 'Humanities')];
const base = { editable: true, unsaved: true, requestMissing: false, eligible: true, season: 'Spring', hasProjectTerm: true, overLimit: false, probationWithCourses: false, busy: false };

test('Add Bachelor Project is disabled when a newly selected course lacks official credit hours (2 Core + 2 Humanities, no saved project)', async () => {
  const state = s.saveButtonState({ ...base, totals: s.selectionTotals(FOUR_WITHOUT_CREDITS) });
  assert.equal(state.disabled, true);
  assert.match(state.reason, /no official credit hours/);
  const html = await renderSaveButton({ state, busy: false, hasProject: false, onSave() {} });
  assert.match(html, /Add Bachelor Project/);
  assert.match(html, /disabled=""/, 'the button element is disabled');
  assert.match(html, /aria-disabled="true"/);
  assert.match(html, /opacity:0\.45/, 'and it looks disabled (the shared button style has no disabled look)');
  // One course without credits among valid ones is enough to block.
  const mixed = s.selectionTotals([course('ok', 'CSEN 701', 'Core', 4), noCredits('h1', 'DE 303', 'Humanities')]);
  assert.equal(s.saveButtonState({ ...base, totals: mixed }).disabled, true);
});

test('Add Bachelor Project is enabled only for a financially validated or course-free selection', async () => {
  const valid = s.saveButtonState({ ...base, totals: s.selectionTotals([course('ok', 'CSEN 701', 'Core', 4)]) });
  assert.deepEqual(valid, { disabled: false, reason: null });
  assert.doesNotMatch(await renderSaveButton({ state: valid, busy: false, hasProject: false, onSave() {} }), /disabled=""/);
  assert.equal(s.saveButtonState({ ...base, totals: s.selectionTotals([]) }).disabled, false, 'the project alone can be added');
  // Unchanged saved selection: no new request would be created, so the block does not apply; nothing to save anyway.
  assert.match(s.saveButtonState({ ...base, unsaved: false, totals: s.selectionTotals(FOUR_WITHOUT_CREDITS) }).reason, /Nothing to save/);
  assert.equal(s.saveButtonState({ ...base, overLimit: true, totals: s.selectionTotals([]) }).disabled, true);
});

test('Save is enabled for the project alone (no additional courses) whenever there are unsaved changes', async () => {
  const none = s.selectionTotals([]);
  // New project, Winter or Spring, zero courses.
  for (const season of ['Winter', 'Spring']) assert.deepEqual(s.saveButtonState({ ...base, season, totals: none }), { disabled: false, reason: null }, season);
  // Saved Spring project with zero courses, season switched to Winter: unsaved, enabled.
  let state = loaded(savedView({ project: { ...savedView().project, additionalCourses: [], extraHoursRequest: null } }));
  state = s.panelReducer(state, { type: 'season', season: 'Winter' });
  assert.equal(s.hasUnsavedChanges(state.saved, state.edited), true);
  const html = await renderSaveButton({ state: s.saveButtonState({ ...base, season: 'Winter', totals: none }), busy: false, hasProject: true, onSave() {} });
  assert.match(html, /Save Bachelor Project/);
  assert.doesNotMatch(html, /disabled=""/);
  // Back to the saved season: nothing to save, disabled with that reason.
  state = s.panelReducer(state, { type: 'season', season: 'Spring' });
  assert.equal(s.hasUnsavedChanges(state.saved, state.edited), false);
  assert.match(s.saveButtonState({ ...base, unsaved: false, totals: none }).reason, /Nothing to save/);
  // Still disabled for unvalidated courses and for exceeded limits.
  assert.equal(s.saveButtonState({ ...base, totals: s.selectionTotals(FOUR_WITHOUT_CREDITS) }).disabled, true);
  assert.equal(s.saveButtonState({ ...base, overLimit: true, totals: none }).disabled, true);
});
