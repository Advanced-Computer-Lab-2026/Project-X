const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { createRequire } = require('node:module');
const clientRequire = createRequire(path.resolve(__dirname, '../client/package.json'));
const esbuild = clientRequire('esbuild');
const React = clientRequire('react');
const { renderToStaticMarkup } = clientRequire('react-dom/server');

async function loadDashboard() {
  const result = await esbuild.build({
    entryPoints: [path.resolve(__dirname, '../client/src/advising/PendingWorkDashboard.jsx')],
    bundle: true, write: false, platform: 'node', format: 'cjs', external: ['react'],
    loader: { '.css': 'empty' },
    plugins: [{ name: 'mock-dashboard-api', setup(build) {
      build.onResolve({ filter: /api\.js$/ }, () => ({ path: 'api.js', namespace: 'dashboard-test' }));
      build.onLoad({ filter: /.*/, namespace: 'dashboard-test' }, () => ({ contents: 'export const request = async () => ({});' }));
    } }],
  });
  const module = { exports: {} };
  new Function('require', 'module', 'exports', result.outputFiles[0].text)(clientRequire, module, module.exports);
  return module.exports;
}

test('FR-122 first render with a selected term waits for data instead of reading null pagination', async () => {
  const { default: PendingWorkDashboard } = await loadDashboard();
  const selectedTerm = renderToStaticMarkup(React.createElement(PendingWorkDashboard, {
    terms: [{ id: 'term-1', name: 'Winter 2026' }], termId: 'term-1', onTermChange() {}, onOpenStudent() {},
  }));
  assert.match(selectedTerm, /Loading pending work/);
  assert.doesNotMatch(selectedTerm, /Showing page/);
  const noTerm = renderToStaticMarkup(React.createElement(PendingWorkDashboard, {
    terms: [{ id: 'term-1', name: 'Winter 2026' }], termId: '', onTermChange() {}, onOpenStudent() {},
  }));
  assert.match(noTerm, /Choose an academic term/);
});

test('FR-122 rejects incomplete pages and discards pages for an older term, group, or page number', async () => {
  const { requirePage, currentTermPage, FormalAcademicYearSection, LegacyReconciliationSection } = await loadDashboard();
  assert.throws(() => requirePage(null, 'total'), /response was incomplete/);
  assert.throws(() => requirePage({ total: 1, groups: [] }, 'total'), /response was incomplete/);
  assert.throws(() => requirePage({ page: 1, total: 1, groups: null }, 'total'), /response was incomplete/);
  const valid = { academicTerm: { id: 'term-1' }, groupBy: 'advisor', page: 2, total: 0, groups: [] };
  assert.equal(requirePage(valid, 'total'), valid);
  assert.equal(requirePage(valid, 'total', { termId: 'term-1', groupBy: 'advisor', page: 2 }), valid);
  assert.throws(() => requirePage(valid, 'total', { termId: 'term-2', groupBy: 'advisor', page: 2 }), /response was incomplete/);
  assert.equal(currentTermPage(valid, 'term-1', 'advisor', 2), valid);
  assert.equal(currentTermPage(valid, 'term-2', 'advisor', 2), null);
  assert.equal(currentTermPage(valid, 'term-1', 'studentType', 2), null);
  assert.equal(currentTermPage(valid, 'term-1', 'advisor', 1), null);
  for (const Section of [FormalAcademicYearSection, LegacyReconciliationSection]) {
    const html = renderToStaticMarkup(React.createElement(Section, { groupBy: 'studentType', page: 1, data: null, loading: false }));
    assert.match(html, /Loading (formal|legacy) requests/);
    assert.doesNotMatch(html, /Showing page/);
  }
});

test('FR-122 formal section has independent academic-year and grouping controls without a term', async () => {
  const { FormalAcademicYearSection } = await loadDashboard();
  const html = renderToStaticMarkup(React.createElement(FormalAcademicYearSection, {
    groupBy: 'studentType', onGroupByChange() {}, page: 1, onPageChange() {}, year: '', onYearChange() {},
    data: { academicYear: null, academicYears: ['2025-2026', '2026-2027'], totalStudents: 0, totalRequests: 0, groupCounts: [], groups: [], page: 1, pageSize: 25 },
  }));
  assert.match(html, /Formal academic-year requests/);
  assert.match(html, /All academic years/);
  assert.match(html, /2025-2026/);
  assert.match(html, /Group by/);
  assert.match(html, /No formal requests awaiting action/);
});

test('FR-122 formal section distinguishes distinct student and request counts and shows only safe actionable fields', async () => {
  const row = { id: 'plan-record-id', student: { id: 'student-id', studentId: '64-01001', fullName: 'Advising Student', type: 'Advising' },
    studentType: 'Advising', advisor: { id: 'current-advisor', fullName: 'Current Advisor' }, academicYear: '2026-2027',
    requestType: 'Graduation Plan', status: 'Submitted', requestVersion: 3, submittedAt: '2026-11-01T10:00:00.000Z' };
  const { FormalAcademicYearSection } = await loadDashboard();
  const html = renderToStaticMarkup(React.createElement(FormalAcademicYearSection, {
    groupBy: 'requestType', onGroupByChange() {}, page: 1, onPageChange() {}, year: '2026-2027', onYearChange() {},
    data: { academicYear: '2026-2027', academicYears: ['2026-2027'], totalStudents: 1, totalRequests: 2,
      groupCounts: [{ key: 'Graduation Plan', label: 'Graduation Plan', studentCount: 1, requestCount: 2 }],
      groups: [{ key: 'Graduation Plan', label: 'Graduation Plan', studentCount: 1, requestCount: 1, requests: [row] }], page: 1, pageSize: 25, hasMore: false },
  }));
  assert.match(html, /1 STUDENT/);
  assert.match(html, /2 requests/);
  assert.match(html, /Current Advisor/);
  assert.match(html, /plan-record-id/);
  assert.doesNotMatch(html, /private reason|eligibilityEvidence|submissionValidation/);
});

test('FR-122 formal section has independent loading, error/retry and empty states', async () => {
  const { FormalAcademicYearSection } = await loadDashboard();
  const props = { groupBy: 'studentType', onGroupByChange() {}, page: 1, onPageChange() {}, year: '', onYearChange() {} };
  const loading = renderToStaticMarkup(React.createElement(FormalAcademicYearSection, { ...props, loading: true }));
  assert.match(loading, /Loading formal requests/);
  const failed = renderToStaticMarkup(React.createElement(FormalAcademicYearSection, { ...props, error: 'Request failed', onRetry() {} }));
  assert.match(failed, /Could not load formal requests/);
  assert.match(failed, /Try again/);
});

test('FR-122 unscoped legacy records are separately labeled and never presented as actionable', async () => {
  const { LegacyReconciliationSection } = await loadDashboard();
  const html = renderToStaticMarkup(React.createElement(LegacyReconciliationSection, {
    groupBy: 'requestType', onGroupByChange() {}, page: 1, onPageChange() {},
    data: { totalStudents: 1, totalRequests: 1, page: 1, pageSize: 25, hasMore: false, groupCounts: [],
      groups: [{ key: 'Exit Exam', label: 'Exit Exam', studentCount: 1, requestCount: 1, requests: [{
        id: 'legacy-id', student: { id: 'student-id', studentId: '64-01002', fullName: 'Student', type: 'Advising' },
        studentType: 'Advising', advisor: null, requestType: 'Exit Exam', status: 'Pending legacy record', submittedAt: null,
      }] }],
    },
  }));
  assert.match(html, /Legacy requests for reconciliation/);
  assert.match(html, /no supported decision action/);
  assert.match(html, /Administrative reconciliation required/);
  assert.match(html, /legacy-id/);
  assert.doesNotMatch(html, /Awaiting Coordinator/);
});
