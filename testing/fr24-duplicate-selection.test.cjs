// FR-24 Duplicate Term modal: course selection starts EMPTY and only the Administrator's ticks are copied.
// Runs with node:test (no browser): the selection rules and the checklist markup are bundled with esbuild.
const { test, before } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { createRequire } = require('node:module');
const clientRequire = createRequire(path.resolve(__dirname, '../client/package.json'));
const esbuild = clientRequire('esbuild');
const React = clientRequire('react');
const { renderToStaticMarkup } = clientRequire('react-dom/server');

let sel;
let OfferingChecklist;
const load = async (file, mockApi = false) => {
  const result = await esbuild.build({
    entryPoints: [path.resolve(__dirname, '../client/src/offerings', file)], bundle: true, write: false, platform: 'node', format: 'cjs',
    external: ['react', 'react-dom', 'lucide-react'], loader: { '.js': 'jsx' },
    plugins: mockApi ? [{ name: 'mock-api', setup(build) {
      build.onResolve({ filter: /^\.\/api\.js$/ }, (args) => ({ path: args.path, namespace: 'mock' }));
      build.onLoad({ filter: /.*/, namespace: 'mock' }, () => ({ contents: 'export const duplicateTermOfferings = async () => ({}); export const getDuplicationSource = async () => ({});' }));
    } }] : [],
  });
  const module = { exports: {} };
  new Function('require', 'module', 'exports', result.outputFiles[0].text)((name) => clientRequire(name), module, module.exports);
  return module.exports;
};

before(async () => {
  sel = await load('duplicateSelection.js');
  ({ OfferingChecklist } = await load('DuplicateOfferingsModal.jsx', true));
});

// 27 eligible offerings (2 of them already in the target term) and 1 Cancelled offering.
const offerings = [
  ...Array.from({ length: 27 }, (_, i) => ({ _id: `o${i + 1}`, courseCode: `CSEN ${100 + i}`, courseName: `Course ${i + 1}`, status: 'Open', slotCount: 3, selectable: true, existsInTarget: i < 2 })),
  { _id: 'cancelled', courseCode: 'DMET 999', courseName: 'Cancelled course', status: 'Cancelled', slotCount: 0, selectable: false, existsInTarget: false, unavailableReason: 'Cancelled offerings are never duplicated.' },
];
const loaded = (state, sourceTermId = 'spring2026') => sel.selectionReducer(state, { type: 'loaded', sourceTermId, offerings });
const ready = { hasSource: true, hasTarget: true, sameTerm: false, targetInvalid: false, loaded: true, busy: false };

const renderChecklist = (ids) => {
  const counts = sel.selectionCounts(offerings, ids);
  return renderToStaticMarkup(React.createElement(OfferingChecklist, {
    loading: false, error: null, hasTarget: true,
    selectable: offerings.filter((o) => o.selectable), unavailable: offerings.filter((o) => !o.selectable),
    selected: ids, selectedCount: counts.selectedCount, willSkip: counts.willSkip, disabled: false,
    onToggle() {}, onSelectAll() {}, onClearAll() {},
  }));
};

test('all offerings are unchecked when a source term is loaded, and the counter shows 0 of 27', () => {
  const state = loaded(sel.emptySelection());
  assert.equal(state.ids.size, 0);
  const counts = sel.selectionCounts(offerings, state.ids);
  assert.deepEqual([counts.selectedCount, counts.selectableCount, counts.willSkip], [0, 27, 0]);
  const html = renderChecklist(state.ids);
  assert.match(html, /<b>0<\/b> of 27 selected/);
  assert.equal((html.match(/type="checkbox"/g) || []).length, 28);
  assert.equal((html.match(/checked=""/g) || []).length, 0, 'no checkbox is checked');
  assert.match(html, /Select at least one course offering to duplicate/);
});

test('Duplicate is disabled with zero selected and enabled after selecting one course', () => {
  let state = loaded(sel.emptySelection());
  assert.equal(sel.canDuplicate({ ...ready, selectedCount: sel.selectionCounts(offerings, state.ids).selectedCount }), false);
  state = sel.selectionReducer(state, { type: 'toggle', id: 'o5', offerings });
  const counts = sel.selectionCounts(offerings, state.ids);
  assert.equal(counts.selectedCount, 1);
  assert.deepEqual(counts.selectedIds, ['o5']);
  assert.equal(sel.canDuplicate({ ...ready, selectedCount: counts.selectedCount }), true);
  assert.match(renderChecklist(state.ids), /<b>1<\/b> of 27 selected/);
  // Other blockers still disable it even with a selection.
  assert.equal(sel.canDuplicate({ ...ready, selectedCount: 1, targetInvalid: true }), false);
  assert.equal(sel.canDuplicate({ ...ready, selectedCount: 1, busy: true }), false);
});

test('Select All selects every eligible offering but never the Cancelled one', () => {
  const state = sel.selectionReducer(loaded(sel.emptySelection()), { type: 'selectAll', offerings });
  assert.equal(state.ids.size, 27);
  assert.equal(state.ids.has('cancelled'), false);
  const html = renderChecklist(state.ids);
  assert.match(html, /<b>27<\/b> of 27 selected/);
  assert.equal((html.match(/checked=""/g) || []).length, 27);
  // A Cancelled offering cannot be ticked individually either.
  assert.equal(sel.selectionReducer(state, { type: 'toggle', id: 'cancelled', offerings }).ids.has('cancelled'), false);
});

test('Clear All deselects everything', () => {
  let state = sel.selectionReducer(loaded(sel.emptySelection()), { type: 'selectAll', offerings });
  state = sel.selectionReducer(state, { type: 'clearAll' });
  assert.equal(state.ids.size, 0);
  assert.equal(sel.canDuplicate({ ...ready, selectedCount: 0 }), false);
});

test('the skipped count only counts selected offerings that already exist in the target term', () => {
  let state = loaded(sel.emptySelection());
  state = sel.selectionReducer(state, { type: 'toggle', id: 'o1', offerings }); // exists in target
  state = sel.selectionReducer(state, { type: 'toggle', id: 'o10', offerings }); // does not
  assert.equal(sel.selectionCounts(offerings, state.ids).willSkip, 1);
  assert.match(renderChecklist(state.ids), /<b>1<\/b> will be skipped/);
  state = sel.selectionReducer(state, { type: 'selectAll', offerings });
  assert.equal(sel.selectionCounts(offerings, state.ids).willSkip, 2);
});

test('changing the source term (year or season) resets the selection to empty', () => {
  let state = sel.selectionReducer(loaded(sel.emptySelection()), { type: 'selectAll', offerings });
  // A different source term arrives: nothing selected.
  assert.equal(loaded(state, 'winter2026').ids.size, 0);
  // Changing the year or season dispatches reset.
  assert.equal(sel.selectionReducer(state, { type: 'reset' }).ids.size, 0);
  // Reloading the SAME source (another target term chosen) keeps the Administrator's ticks.
  state = sel.selectionReducer(loaded(sel.emptySelection()), { type: 'toggle', id: 'o3', offerings });
  assert.deepEqual([...loaded(state).ids], ['o3']);
});
