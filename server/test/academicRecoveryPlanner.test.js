import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildRecoveryAnalysis, recoveryPlannerLimits } from '../services/academicRecoveryPlanner.js';

const now = new Date('2026-12-01T00:00:00Z');
const terms = [
  { _id: 'w27', name: 'Winter 2027', termStart: '2027-01-01', termEnd: '2027-03-01' },
  { _id: 'p27', name: 'Spring 2027', termStart: '2027-04-01', termEnd: '2027-06-01' },
  { _id: 's27', name: 'Summer 2027', termStart: '2027-07-01', termEnd: '2027-09-01' },
  { _id: 'w28', name: 'Winter 2028', termStart: '2028-01-01', termEnd: '2028-03-01' },
];
const student = (values = {}) => ({ _id: 'student-1', type: 'Advising', major: 'CS', faculty: 'MET', semester: 5,
  gpa: 2.5, standing: 'Good Academic Standing', fullName: 'Synthetic Student', studentId: '99-00001', ...values });
const course = (code, hours = 4, semester = 1, prerequisites = [], extra = {}) => ({
  _id: code, code, name: `Course ${code}`, type: 'core', major: 'CS', creditHours: hours,
  curriculumPlacements: [{ scope: 'CS', semester }], prerequisites, ...extra,
});
const offering = (item, termId, values = {}) => ({ _id: `${item.code}-${termId}`, course: item._id,
  academicTerm: termId, status: 'Open', capacity: 30, enrolledCount: 0,
  eligibleMajors: [], eligibleCohorts: [], scheduleSlots: [], ...values });
const analyse = ({ catalogue = [], records = [], studentData = student(), termRows = terms,
  offers = catalogue.flatMap((item) => termRows.map((term) => offering(item, term._id))), schedules = [], activatedAllowances = [], approvedExitExams = [] } = {}) =>
  buildRecoveryAnalysis({ student: studentData, catalogue, records, terms: termRows, offerings: offers,
    schedules, activatedAllowances, approvedExitExams, now });

function assertFoundPlanIsValid(strategy, catalogue, completed = [], currentCourses = []) {
  assert.equal(strategy.status, 'found');
  const assigned = new Map(strategy.assignments.map((item) => [item.courseCode, item]));
  assert.equal(assigned.size, strategy.assignments.length, 'a course appears once');
  const passed = new Set(completed.map((item) => item.courseCode));
  const totals = new Map();
  for (const item of strategy.assignments) {
    const source = catalogue.find((candidate) => candidate.code === item.courseCode);
    assert.ok(source, `planned course ${item.courseCode} is in the required curriculum`);
    assert.ok(source.options.some((option) => String(option.termId) === String(item.termId)), `${item.courseCode} has a real eligible open offering`);
    totals.set(item.termId, (totals.get(item.termId) || 0) + item.creditHours);
    for (const prerequisite of item.prerequisites) {
      if (passed.has(prerequisite)) continue;
      assert.ok(assigned.has(prerequisite), `${item.courseCode} prerequisite ${prerequisite} is passed or planned`);
      assert.ok(assigned.get(prerequisite).termIndex < item.termIndex, `${item.courseCode} follows ${prerequisite} in a later term`);
    }
  }
  for (const term of strategy.termLoads) assert.ok(term.creditHours <= term.creditLimit, `${term.termName} stays within its verified limit`);
}

test('academic analysis separates passed, failed, unattended, remaining and current scheduled courses', () => {
  const rows = [course('CSEN 101'), course('CSEN 201', 4, 2, ['CSEN 101']), course('CSEN 301'), course('CSEN 401')];
  const result = analyse({ catalogue: rows, records: [
    { courseCode: 'CSEN 101', status: 'passed', creditHours: 4, academicYear: '2024-2025', term: 'Winter' },
    { courseCode: 'CSEN 201', status: 'failed', grade: 'F', creditHours: 4, academicYear: '2025-2026', term: 'Winter' },
    { courseCode: 'CSEN 301', status: 'unattended', creditHours: 4, academicYear: '2025-2026', term: 'Spring' },
  ], schedules: [{ academicTerm: 'w27', status: 'Ready for Student Review', courses: [{ courseCode: 'CSEN 401', courseName: 'Course CSEN 401', creditHours: 4 }] }] });
  assert.equal(result.summary.completed, 1);
  assert.equal(result.summary.completedCreditHours, 4);
  assert.equal(result.summary.failed, 1);
  assert.equal(result.summary.unattended, 1);
  assert.equal(result.summary.remaining, 3);
  assert.deepEqual(result.currentCourses.map((item) => item.courseCode), ['CSEN 401']);
  assert.ok(!result.courses.some((item) => item.code === 'CSEN 401'));
});

test('latest course attempts determine status while any passed attempt remains completed under existing policy', () => {
  const row = course('CSEN 101');
  const result = analyse({ catalogue: [row], records: [
    { courseCode: row.code, status: 'passed', academicYear: '2024-2025', term: 'Spring', creditHours: 4 },
    { courseCode: row.code, status: 'failed', academicYear: '2025-2026', term: 'Winter', creditHours: 4 },
  ] });
  assert.equal(result.summary.completed, 1);
  assert.equal(result.summary.remaining, 0);
  assert.ok(result.planningLimitations.some((item) => item.includes('later failed attempt')));
});

test('multi-level prerequisites are ordered and independently validated', () => {
  const rows = [course('CSEN 301', 4, 1), course('CSEN 401', 4, 2, ['CSEN 301']), course('CSEN 501', 4, 3, ['CSEN 401'])];
  const result = analyse({ catalogue: rows });
  const fastest = result.strategies.find((item) => item.id === 'fastest');
  assertFoundPlanIsValid(fastest, result.courses, []);
  assert.ok(fastest.assignments.find((item) => item.courseCode === 'CSEN 301').termIndex
    < fastest.assignments.find((item) => item.courseCode === 'CSEN 401').termIndex);
  assert.ok(fastest.assignments.find((item) => item.courseCode === 'CSEN 401').termIndex
    < fastest.assignments.find((item) => item.courseCode === 'CSEN 501').termIndex);
});

test('circular prerequisites are rejected as invalid academic data', () => {
  const result = analyse({ catalogue: [course('CSEN 101', 4, 1, ['CSEN 201']), course('CSEN 201', 4, 2, ['CSEN 101'])] });
  assert.ok(result.strategies.length);
  assert.ok(result.strategies.every((item) => item.status === 'invalid'));
  assert.ok(result.strategies[0].message.includes('cycle'));
});

test('missing prerequisite blocks generated plans instead of being silently ignored', () => {
  const result = analyse({ catalogue: [course('CSEN 301', 4, 3, ['CSEN 201'])] });
  assert.equal(result.strategies.length, 0);
  assert.ok(result.planningLimitations.some((item) => item.includes('neither passed nor available')));
});

test('offering status, remaining seats, major eligibility and curriculum season are enforced', () => {
  const row = course('CSEN 101', 4, 1);
  const cases = [
    [offering(row, 'w27', { status: 'Draft' })],
    [offering(row, 'w27', { capacity: 2, enrolledCount: 2 })],
    [offering(row, 'w27', { eligibleMajors: ['DMET'] })],
    [offering(row, 'p27')],
  ];
  for (const offers of cases) {
    const result = analyse({ catalogue: [row], offers });
    assert.equal(result.courses[0].options.length, 0);
    assert.ok(result.strategies.every((strategy) => strategy.status !== 'found'));
  }
});

test('standard and probationary allowances are used, including only settled or deferred activated grants', () => {
  const row = course('CSEN 101', 28, 1);
  const plain = analyse({ catalogue: [row], studentData: student({ semester: 9, gpa: 2.5 }) });
  assert.ok(plain.strategies.every((strategy) => strategy.status !== 'found'));
  const probation = analyse({ catalogue: [row], studentData: student({ semester: 9, gpa: 3.7 }) });
  assert.ok(probation.strategies.every((strategy) => strategy.status !== 'found'));
  const activated = analyse({ catalogue: [row], studentData: student({ semester: 9, gpa: 2.5 }), activatedAllowances: [
    { termId: 'w27', verified: true, extraHours: 4, grants: [{ requestId: 'request-1', extraHours: 4, courseCodes: ['CSEN101'] }] },
    ...terms.slice(1).map((term) => ({ termId: term._id, verified: true, extraHours: 0, grants: [] })),
  ] });
  assert.ok(activated.strategies.some((strategy) => strategy.status === 'found'));
  assert.ok(activated.terms.find((term) => term.id === 'w27').creditLimit === 28);
});

test('current schedules consume term capacity and are not forecast as passed', () => {
  const prerequisite = course('CSEN 101', 18, 1);
  const dependent = course('CSEN 201', 4, 2, ['CSEN 101']);
  const result = analyse({ catalogue: [prerequisite, dependent], schedules: [{ academicTerm: 'w27', status: 'Processed', courses: [
    { courseCode: prerequisite.code, courseName: prerequisite.name, creditHours: prerequisite.creditHours },
  ] }] });
  assert.equal(result.currentCourses.length, 1);
  assert.ok(result.planningLimitations.some((item) => item.includes('will not assume')));
  assert.equal(result.strategies.length, 0, 'the dependent course is not recommended before a pass is recorded');
});

test('approved scheduling removal remains a degree obligation and is explained', () => {
  const row = course('CSEN 101');
  const result = analyse({ catalogue: [row], records: [{ courseCode: row.code, status: 'failed', removalApproved: true,
    academicYear: '2025-2026', term: 'Winter', creditHours: 4 }] });
  assert.equal(result.summary.remaining, 1);
  assert.ok(result.courses[0].removalApproved);
  assert.ok(result.planningLimitations.some((item) => item.includes('does not erase the degree requirement')));
});

test('Bachelor Project eligibility uses the existing authoritative rule and linked exit exceptions are not transferred', () => {
  const row = course('CSEN 101', 4, 1);
  const result = analyse({ catalogue: [row], approvedExitExams: [{ courseCode: row.code, academicYear: '2026-2027', graduationPlan: 'plan-1' }] });
  assert.equal(typeof result.bachelorProjectEligibility.eligible, 'boolean');
  assert.equal(result.approvedExitExams[0].formalPlanLinked, true);
  assert.ok(result.planningLimitations.some((item) => item.includes('tied to their formal GraduationPlan')));
});

test('strategies use distinct objectives without presenting lighter load as GPA optimization', () => {
  const rows = ['CSEN 101', 'CSEN 201', 'CSEN 301'].map((code) => course(code, 8, 1));
  const result = analyse({ catalogue: rows });
  assert.equal(result.strategies[0].id, 'fastest');
  assert.equal(result.strategies.at(-1).id, 'lighter-load');
  assert.equal(result.strategies.at(-1).label, 'Lighter term loads');
  assert.ok(result.strategies.every((strategy) => !strategy.label.toLowerCase().includes('gpa')));
  for (const strategy of result.strategies.filter((item) => item.status === 'found')) assertFoundPlanIsValid(strategy, result.courses);
});

test('infeasible work returns a valid partial strategy with explicit unresolved reasons', () => {
  const available = course('CSEN 101', 4, 1);
  const unavailable = course('CSEN 201', 4, 2);
  const result = analyse({ catalogue: [available, unavailable], offers: [offering(available, 'w27')] });
  const partial = result.strategies.find((strategy) => strategy.status === 'partial');
  assert.ok(partial);
  assert.deepEqual(partial.assignments.map((item) => item.courseCode), ['CSEN 101']);
  assert.equal(partial.unresolvedCourses[0].courseCode, 'CSEN 201');
  assert.match(partial.unresolvedCourses[0].reason, /no confirmed open offering/i);
});

test('search-budget exhaustion is explicit and a found plan is not described as globally optimal', () => {
  const rows = Array.from({ length: 12 }, (_, index) => course(`CSEN ${100 + index}`, 2, index % 2 ? 2 : 1));
  const result = analyse({ catalogue: rows });
  assert.equal(recoveryPlannerLimits.maxSearchStates, 30000);
  assert.ok(result.strategies.some((strategy) => strategy.searchBudgetExhausted || strategy.searchComplete === false));
  assert.ok(result.planningLimitations.some((item) => item.includes('optimality')) || result.strategies.some((item) => !item.searchComplete));
});

test('results are deterministic and large curricula stay within the search budget', () => {
  const rows = Array.from({ length: 35 }, (_, index) => course(`CSEN ${200 + index}`, 2, index % 2 ? 2 : 1));
  const first = analyse({ catalogue: rows });
  const second = analyse({ catalogue: rows });
  assert.deepEqual(first.strategies.map((item) => item.assignments), second.strategies.map((item) => item.assignments));
  assert.ok(first.strategies.every((item) => item.states <= recoveryPlannerLimits.maxSearchStates));
});
