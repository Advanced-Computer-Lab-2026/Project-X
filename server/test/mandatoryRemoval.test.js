import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mandatoryCourseRecords, removalEvidence, removalReasonIssue } from '../services/mandatoryRemoval.js';
import { evaluateCourseEligibility, getMandatoryCourses } from '../services/advisingEligibility.js';
import { latestAttemptsByCode, passedCodeSet } from '../services/advisingAllowance.js';

const record = (courseCode, status = 'failed', extra = {}) => ({ courseCode, status, creditHours: 4, term: 'Winter', academicYear: '2025-2026', ...extra });
const second = 'Incorrect Mandatory Designation (Second Makeup Eligibility)';
const deferral = 'Deferral (Completed > 157 Credit Hours)';

test('mandatory candidates use normalized latest attempts and exclude passes and approved removals', () => {
  const records = [record('A'), record(' a ', 'passed', { term: 'Spring' }), record('B', 'failed', { removalApproved: true }), record('C', 'unattended'), record(' c ', 'failed', { term: 'Spring' })];
  assert.deepEqual(mandatoryCourseRecords(records).map(row => row.courseCode), [' c ']);
});

test('makeup evidence counts failed subjects including approved removals, never repeated passed hours', () => {
  const records = [record('A', 'passed', { creditHours: 80 }), record(' a ', 'passed', { creditHours: 80, term: 'Spring' }), record('B', 'passed', { creditHours: 78 }), record('C'), record(' c ', 'failed', { term: 'Spring' }), record('D', 'failed', { removalApproved: true }), record('E', 'failed'), record('E', 'passed', { term: 'Spring' })];
  const evidence = removalEvidence(records, 'C');
  assert.equal(evidence.completedHours, 162);
  assert.equal(evidence.failedCourseCount, 2);
  assert.equal(evidence.latestAttempt.term, 'Spring');
  assert.equal(removalReasonIssue(second, evidence), null);
  assert.equal(removalReasonIssue(second, removalEvidence([...records, record('F')], 'C')).code, 'SECOND_MAKEUP_INELIGIBLE');
});

test('deferral requires strictly more than 157 completed hours on the server', () => {
  assert.equal(removalReasonIssue(deferral, { completedHours: 157 }).code, 'DEFERRAL_HOURS_INELIGIBLE');
  assert.equal(removalReasonIssue(deferral, { completedHours: 158 }), null);
  for (const count of [0, 3, 4]) assert.equal(removalReasonIssue(second, { failedCourseCount: count }).code, 'SECOND_MAKEUP_INELIGIBLE');
  for (const count of [1, 2]) assert.equal(removalReasonIssue(second, { failedCourseCount: count }), null);
});

test('makeup evidence retains actual attempts and does not invent restricted pairs', () => {
  const evidence = removalEvidence([record('A'), record('A', 'failed', { term: 'First-Makeup' })], 'A');
  assert.equal(evidence.makeupAttempts.length, 1);
  assert.equal(removalReasonIssue('Incorrect Mandatory Designation (First Makeup Eligibility)', evidence), null);
  assert.equal(removalReasonIssue('Deferral (Restricted CS/Math/Physics Course Pair)', evidence), null);
});

test('approved removal permits ordinary eligibility but still enforces prerequisites and published offerings', () => {
  const course = { _id: 'courseA', code: 'A', name: 'Course A', creditHours: 4, type: 'core', major: 'CS', offeringSeason: 'Winter' };
  const records = [record('A', 'failed', { removalApproved: true })];
  const offering = { _id: 'offering', status: 'Open' };
  const ctx = { student: { major: 'CS', semester: 7 }, term: { name: 'Winter 2026' }, records, passed: passedCodeSet(records), latestAttempts: latestAttemptsByCode(records), courseByCode: new Map([['A', course]]), offeringByCourseId: new Map([['courseA', offering]]) };
  assert.deepEqual(getMandatoryCourses(ctx), []);
  assert.equal(evaluateCourseEligibility(course, ctx).eligible, true);
  assert.equal(evaluateCourseEligibility({ ...course, prerequisites: ['B'] }, ctx).code, 'PREREQUISITES_NOT_MET');
  offering.status = 'Draft';
  assert.equal(evaluateCourseEligibility(course, ctx).code, 'NO_PUBLISHED_OFFERING');
  assert.equal(records[0].status, 'failed');
  assert.equal(records[0].creditHours, 4);
});
