import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkGraduationFeasibility, loadGraduationFeasibility } from '../services/graduationFeasibility.js';

const student = { _id: 'student', type: 'Advising', semester: 8, gpa: 2, standing: 'Good Academic Standing' };
const course = (courseCode, creditHours = 4, offeringSeason = 'Winter/Summer', prerequisites = []) => ({ courseCode, courseName: courseCode, creditHours, offeringSeason, prerequisites });
const calendar = [
  { _id: 'w', name: 'Winter 2026', termStart: '2026-09-01', termEnd: '2027-01-31' },
  { _id: 'p', name: 'Spring 2027', termStart: '2027-02-01', termEnd: '2027-06-30' },
  { _id: 's', name: 'Summer 2027', termStart: '2027-07-01', termEnd: '2027-08-31' },
];
const known = ['w','p','s'].map(termId => ({ termId, verified: true, extraHours: 0 }));
const input = extra => ({ student, remaining: [course('A'), course('B',4,'Spring/Summer',['A']), course('C',4,'Winter/Summer',['B'])], completed: [], calendar, academicYear: '2026-2027', activatedAllowances: known, now: new Date('2026-11-26'), ...extra });
test('feasibility finds a full Winter/Spring/Summer suggestion with validated totals', () => {
  const result = checkGraduationFeasibility(input());
  assert.equal(result.status, 'FEASIBLE'); assert.equal(result.validation.valid, true);
  assert.deepEqual(result.assignments.map(item => item.term), ['Winter','Spring','Summer']);
  assert.equal(result.readOnly, true); assert.deepEqual(result.validation.terms.map(term => term.totalHours), [4,4,4]);
});
test('feasibility explains the screenshot prerequisite chain rather than suggesting same-term prerequisites', () => {
  const remaining = [course('CSIS402',4,'Spring/Summer'), course('CSEN601',4,'Spring/Summer',['CSIS402']), course('CSEN702',4,'Winter/Summer',['CSEN601'])];
  const result = checkGraduationFeasibility(input({ remaining }));
  assert.equal(result.status, 'NOT_FEASIBLE'); assert.deepEqual(result.blockingChain, ['CSIS402','CSEN601','CSEN702']);
  assert.ok(result.reasons[0].includes('after its prerequisite'));
});
test('missing credit hours, calendar, GPA, missing prerequisites and cycles are inconclusive data results', () => {
  for (const changes of [
    { remaining: [course('A',null)] }, { calendar: [] }, { student: { ...student, gpa: null } },
    { remaining: [course('A',4,'Winter/Summer',['MISSING'])] },
    { remaining: [course('A',4,'Winter/Summer',['B']),course('B',4,'Spring/Summer',['A'])] },
    { requirementWarnings: ['Missing transfer evidence'] },
  ]) assert.equal(checkGraduationFeasibility(input(changes)).status, 'NEEDS_DATA');
});
test('a bounded search reports uncertainty rather than impossibility', () => {
  assert.equal(checkGraduationFeasibility(input({ maxSearchStates: 0 })).status, 'SEARCH_LIMIT');
});
test('total capacity and course seasons can prove no plan fits current limits', () => {
  const result = checkGraduationFeasibility(input({ remaining: [course('A',25),course('B',25),course('C',25)] }));
  assert.equal(result.status, 'NOT_FEASIBLE'); assert.match(result.reasons[0], /75.*72/);
});
test('only unknown allowances can yield an inconclusive possible-extra-hours result', () => {
  const remaining = [course('A',28,'Summer')];
  assert.equal(checkGraduationFeasibility(input({ remaining, activatedAllowances: [] })).status, 'APPROVAL_CHECK_REQUIRED');
  assert.equal(checkGraduationFeasibility(input({ remaining })).status, 'NOT_FEASIBLE');
  assert.equal(checkGraduationFeasibility(input({ remaining, student: { ...student, gpa: 3.8 }, activatedAllowances: [] })).status, 'NOT_FEASIBLE');
});
test('activated course-specific grants are validated against suggested assignments', () => {
  const remaining = [course('A',4,'Summer'),course('B',24,'Summer')];
  const activatedAllowances = [...known.filter(term => term.termId !== 's'), { termId: 's', verified: true, extraHours: 4, grants: [{ extraHours: 4, courseCodes: ['A'] }] }];
  assert.equal(checkGraduationFeasibility(input({ remaining, activatedAllowances })).status, 'FEASIBLE');
  activatedAllowances[2].grants[0].courseCodes = ['OTHER'];
  assert.equal(checkGraduationFeasibility(input({ remaining, activatedAllowances })).status, 'NOT_FEASIBLE');
});
test('a verified linked exit exception can replace only its one course', () => {
  const remaining = [course('A',4,'Winter',['B']),course('B',4,'Summer')];
  const result = checkGraduationFeasibility(input({ remaining, approvedExitExam: { courseCode: 'A', requestId: 'verified' } }));
  assert.equal(result.status, 'FEASIBLE'); assert.equal(result.assignments.find(item => item.courseCode === 'A').term, null);
  assert.equal(result.validation.exitExam.requestId, 'verified');
});
test('production loader reads the current student, history, terms and allowances without any plan writes', async () => {
  const query = value => ({ lean: async () => structuredClone(value) });
  let histories = 0, allowances = 0, exitReads = 0;
  const options = { students: { findById: () => query(student) }, terms: { find: () => query(calendar) },
    loadHistory: async value => { histories++; value.courseRecord = { remaining: input().remaining, completed: [] }; },
    loadAllowances: async () => { allowances++; return known; }, loadExitExam: async () => { exitReads++; return null; }, now: input().now };
  assert.equal((await loadGraduationFeasibility('student','2026-2027',options)).status, 'FEASIBLE');
  assert.equal(histories,1); assert.equal(allowances,1); assert.equal(exitReads,0);
  assert.equal(await loadGraduationFeasibility('missing','2026-2027',{ ...options, students: { findById: () => query(null) } }), null);
});
