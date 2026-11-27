import { test } from 'node:test';
import assert from 'node:assert/strict';
import { graduationAcademicHistory, loadGraduationAcademicHistory } from '../services/graduationAcademicHistory.js';
import { readActivatedGraduationAllowances } from '../services/graduationAllowances.js';
import { checkGraduationPlan } from '../services/graduationPlanRules.js';
import { evaluateGraduationPlan } from '../services/graduationSubmission.js';
import { checkExitExamPlacement } from '../services/exitExamEligibility.js';

const query = value => { const q = { select: () => q, lean: async () => structuredClone(value) }; return q; };
const student = { _id: 'student', type: 'Advising', faculty: 'MET', major: 'CS', semester: 8, gpa: 2, standing: 'Good Academic Standing' };
const calendar = [
  { _id: 'w', name: 'Winter2026', termStart: '2026-09-01', termEnd: '2027-01-31' },
  { _id: 'p', name: 'Spring2027', termStart: '2027-02-01', termEnd: '2027-06-30' },
  { _id: 's', name: 'Summer2027', termStart: '2027-07-01', termEnd: '2027-08-31' },
];
const catalogueCourse = (code, extra = {}) => ({ code, name: code, type: 'core', major: 'CS', creditHours: 4, prerequisites: [], offeringSeason: 'Winter', ...extra });
const course = (code, extra = {}) => ({ courseCode: code, courseName: code, creditHours: 4, prerequisites: [], offeringSeason: 'Winter', ...extra });
const input = extra => ({ student, academicYear: '2026-2027', remaining: [course('A')], completed: [], assignments: [{ courseCode: 'A', term: 'Winter' }], calendar, now: new Date('2026-11-25T12:00Z'), checkExtraHours: true, ...extra });
const codes = value => checkGraduationPlan(input(value)).issues.map(issue => issue.code);
const request = (extra = {}) => ({ _id: 'request', student: student._id, academicTerm: 'w', coordinatorDecision: 'Approved', settlementStatus: 'Settled', settledAt: new Date('2026-11-01'), requestedHours: 4, courses: [{ courseCode: 'A', creditHours: 4 }], ...extra });
const reader = rows => ({ requests: { find: () => query(rows) } });

test('FR103 obligations exclude passed/unselected electives but retain mandatory removals, draft and processed courses', () => {
  const catalogue = ['A','PASSED','REMOVED','DRAFT','PROCESSED'].map(code => catalogueCourse(code));
  catalogue.push(catalogueCourse('OPTION', { type: 'elective' }), catalogueCourse('SELECTED', { type: 'elective' }), catalogueCourse('FAILED-ELECTIVE', { type: 'elective' }));
  const records = [{ courseCode: 'PASSED', status: 'passed' }, { courseCode: 'REMOVED', status: 'failed', removalApproved: true }, { courseCode: 'FAILED-ELECTIVE', status: 'failed' }];
  const schedules = ['Draft','Processed'].map((status, index) => ({ status, courses: [{ courseCode: index ? 'PROCESSED' : 'DRAFT' }, { courseCode: 'SELECTED' }] }));
  const result = graduationAcademicHistory(student, catalogue, records, schedules);
  assert.deepEqual(result.remaining.map(item => item.courseCode), ['A','DRAFT','FAILED-ELECTIVE','PROCESSED','REMOVED','SELECTED']);
  assert.deepEqual(result.requirementWarnings, []);
});
test('FR103 curriculum placement beats legacy major and attempted obligations survive a major change', () => {
  const result = graduationAcademicHistory(student, [catalogueCourse('CS'), catalogueCourse('DMET', { curriculumPlacements: [{ scope: 'DMET', semester: 3 }] }), catalogueCourse('OLD', { major: 'DMET' })], [{ courseCode: 'OLD', status: 'failed' }]);
  assert.deepEqual(result.remaining.map(item => item.courseCode), ['CS','OLD']);
});
test('FR103 retakes, normalized codes, missing outstanding courses and duplicates are handled explicitly', () => {
  const result = graduationAcademicHistory(student, [catalogueCourse('CSEN 101'), catalogueCourse('CSEN101')], [{ courseCode: 'csen101', status: 'passed' }, { courseCode: 'MISSING', status: 'failed' }]);
  assert.equal(result.remaining.length, 0); assert.equal(result.requirementWarnings.length, 2);
});
test('FR103 uses MET/DMET Total Hours when a separate credit-hour value is absent', () => {
  const result = graduationAcademicHistory(student, [catalogueCourse('A', { creditHours: null, contactHours: { total: 6 } })], []);
  assert.equal(result.remaining[0].creditHours, 6);
  assert.ok(!codes({ remaining: result.remaining }).includes('MISSING_CREDIT_HOURS'));
  const math = graduationAcademicHistory(student, [catalogueCourse('MATH 103', { creditHours: null, contactHours: { lecture: 4, tutorial: 4, lab: 0, total: 8 } })], []);
  assert.equal(math.remaining[0].creditHours, 8); // Use total directly, not the count of two-hour sessions.
});
test('FR103 credit fallback matches main and still rejects missing/invalid totals', () => {
  for (const total of [undefined, null, '', 0, -1, NaN, 'invalid']) {
    const result = graduationAcademicHistory(student, [catalogueCourse('A', { creditHours: null, contactHours: { total } })], []);
    assert.equal(result.remaining[0].creditHours, null);
    assert.ok(codes({ remaining: result.remaining }).includes('MISSING_CREDIT_HOURS'));
  }
  const explicit = graduationAcademicHistory(student, [catalogueCourse('A', { creditHours: 4, contactHours: { total: 8 } })], []);
  assert.equal(explicit.remaining[0].creditHours, 4);
  const numeric = graduationAcademicHistory(student, [catalogueCourse('A', { creditHours: null, contactHours: { total: '8' } })], []);
  assert.equal(numeric.remaining[0].creditHours, 8);
});
test('FR103 allowance reader scopes by student and term, aggregates payments/deferrals and confirms zero', async () => {
  let filter;
  const rows = [request(), request({ _id: 'defer', settlementStatus: 'Deferred', requestedHours: 2, courses: [{ courseCode: 'B', creditHours: 2 }] }), request(), request({ _id: 'other', student: 'other' }), request({ _id: 'other-term', academicTerm: 'other' })];
  const result = await readActivatedGraduationAllowances(student, calendar, { requests: { find: value => { filter = value; return query(rows); } } });
  assert.equal(filter.student, student._id); assert.deepEqual(filter.academicTerm.$in, ['w','p','s']);
  assert.equal(result[0].extraHours, 6); assert.equal(result[0].grants.length, 2);
  assert.equal(result[1].verified, true); assert.equal(result[1].extraHours, 0);
});
test('FR103 pending, unpaid, failed, cancelled and refunded approvals grant no hours', async () => {
  for (const settlementStatus of ['Unsettled','Pending','Failed','Cancelled','Refunded']) {
    const result = await readActivatedGraduationAllowances(student, calendar, reader([request({ settlementStatus })]));
    assert.equal(result[0].extraHours, 0);
  }
  for (const coordinatorDecision of ['Pending','Rejected']) assert.equal((await readActivatedGraduationAllowances(student, calendar, reader([request({ coordinatorDecision })])))[0].extraHours, 0);
});
test('FR103 overlapping paid requests cannot double-count the same course hours', async () => {
  const result = await readActivatedGraduationAllowances(student, calendar, reader([request(), request({ _id: 'duplicate-course' })]));
  assert.equal(result[0].verified, false);
});
test('FR103 missing activation evidence, inconsistent hours, duplicate course codes and storage failure are unknown', async () => {
  for (const extra of [{ settledAt: null }, { requestedHours: NaN }, { requestedHours: 5 }, { courses: [] }, { courses: [{ courseCode: 'A', creditHours: 2 }, { courseCode: ' a ', creditHours: 2 }] }]) assert.equal((await readActivatedGraduationAllowances(student, calendar, reader([request(extra)])))[0].verified, false);
  const result = await readActivatedGraduationAllowances(student, calendar, { requests: { find: () => { throw Error('PRIVATE'); } } });
  assert.equal(result[0].verified, false); assert.ok(!JSON.stringify(result).includes('PRIVATE'));
  assert.ok(codes({ remaining: [course('A', { creditHours: 28 })], activatedAllowances: result }).includes('EXTRA_HOURS_UNVERIFIED'));
});
test('FR103 activated grants apply only to the approved courses placed in the approved term', async () => {
  const activatedAllowances = await readActivatedGraduationAllowances(student, calendar, reader([request()]));
  const remaining = [course('A'), course('B', { creditHours: 24 })];
  assert.equal(checkGraduationPlan(input({ remaining, assignments: [{ courseCode: 'A', term: 'Winter' }, { courseCode: 'B', term: 'Winter' }], activatedAllowances })).valid, true);
  assert.ok(codes({ remaining: [course('B', { creditHours: 28 })], assignments: [{ courseCode: 'B', term: 'Winter' }], activatedAllowances }).includes('APPROVED_COURSE_TERM'));
  assert.ok(codes({ remaining: [course('A', { creditHours: 28, offeringSeason: 'Spring' })], assignments: [{ courseCode: 'A', term: 'Spring' }], activatedAllowances }).includes('CREDIT_LIMIT'));
});
test('FR103 uses shared allowance/probation rules and blocks invalid student data', () => {
  assert.equal(checkGraduationPlan(input({ student: { ...student, semester: 1 } })).terms[0].limit, 34);
  assert.equal(checkGraduationPlan(input({ student: { ...student, standing: 'Probation' } })).terms[0].limit, 24);
  assert.equal(checkGraduationPlan(input({ student: { ...student, gpa: 3.7 } })).terms[0].limit, 18);
  assert.ok(codes({ student: { ...student, gpa: null } }).includes('MISSING_GPA'));
  for (const semester of [null, 0, -1, 3.5, Infinity]) assert.ok(codes({ student: { ...student, semester } }).includes('UNKNOWN_LIMIT'));
});
test('FR103 rejects overlaps, duplicate terms, excessive completion windows and accepts the last term day', () => {
  assert.ok(codes({ calendar: calendar.map(term => term._id === 'w' ? { ...term, termEnd: '2027-04-01' } : term) }).includes('INVALID_WINDOW'));
  assert.ok(codes({ calendar: calendar.map(term => term._id === 's' ? { ...term, termEnd: '2028-01-01' } : term) }).includes('INVALID_WINDOW'));
  assert.ok(codes({ calendar: [...calendar, calendar[0]] }).includes('AMBIGUOUS_TERM'));
  assert.equal(checkGraduationPlan(input({ now: new Date('2027-01-31T12:00Z') })).valid, true);
});
test('FR103 every remaining course, season and prerequisite order are checked, with a single approved exception', () => {
  const remaining = [course('A'), course('B', { offeringSeason: 'Spring', prerequisites: ['A'] })];
  assert.ok(codes({ remaining }).includes('UNASSIGNED_COURSE'));
  assert.ok(codes({ remaining, assignments: [{ courseCode: 'A', term: 'Winter' }, { courseCode: 'B', term: 'Winter' }] }).includes('PREREQUISITE_ORDER'));
  assert.equal(checkGraduationPlan(input({ remaining, assignments: [{ courseCode: 'A', term: 'Winter' }, { courseCode: 'B', term: 'Spring' }] })).valid, true);
  assert.ok(codes({ remaining, assignments: [], approvedExitExamCourseCode: 'A' }).includes('UNASSIGNED_COURSE'));
});
test('FR103 production history/allowance readers integrate into evaluation without trusting browser hours', async () => {
  const catalogue = [catalogueCourse('A'), catalogueCourse('B', { creditHours: 24 })];
  const deps = { courses: { find: () => query(catalogue) }, records: { find: () => query([]) }, schedules: { find: () => query([{ status: 'Draft', courses: [{ courseCode: 'A' }] }]) } };
  const grants = reader([request()]);
  const options = { students: { findById: () => query(student) }, courses: { exists: async () => true }, terms: { find: () => query(calendar) },
    loadHistory: target => loadGraduationAcademicHistory(target, deps), loadAllowances: (target, terms) => readActivatedGraduationAllowances(target, terms, grants),
    loadExitExam: async () => null, now: input().now };
  const plan = { academicYear: '2026-2027', assignments: [{ courseCode: 'A', term: 'Winter' }, { courseCode: 'B', term: 'Winter' }] };
  assert.equal((await evaluateGraduationPlan(student._id, plan, options)).valid, true);
  assert.equal((await evaluateGraduationPlan(student._id, { ...plan, activatedAllowances: [{ extraHours: 100 }] }, { ...options, loadAllowances: async () => [] })).valid, false);
});
test('FR103 course-specific activated limits remain correct when an exit-exam check rearranges placements', async () => {
  const activatedAllowances = await readActivatedGraduationAllowances(student, calendar, reader([request({ academicTerm: 'p' })]));
  const result = checkExitExamPlacement({ ...input(), remaining: [course('A', { offeringSeason: 'Spring' }), course('B', { offeringSeason: 'Spring', creditHours: 24 })],
    records: [{ courseCode: 'A', status: 'failed', academicYear: '2025-2026', term: 'Winter' }], activatedAllowances,
    plan: { status: 'Draft', academicYear: '2026-2027', assignments: [{ courseCode: 'B', term: 'Spring' }] } });
  assert.equal(result.status, 'CAN_SCHEDULE'); assert.deepEqual(result.availableTerms, ['Spring', 'Summer']);
});
