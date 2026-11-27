import { test } from 'node:test';
import assert from 'node:assert/strict';
import { graduationAcademicHistory, graduationOfferingSeasons } from '../services/graduationAcademicHistory.js';
import { checkGraduationPlan } from '../services/graduationPlanRules.js';
import { checkExitExamPlacement } from '../services/exitExamEligibility.js';
import { orderGraduationAssignments, prerequisiteGuidance } from '../../client/src/advising/graduationPrerequisites.js';

const student = { semester: 8, gpa: 2, major: 'CS', faculty: 'MET' };
const calendar = [
  { _id: 'winter', name: 'Winter 2026', termStart: '2026-09-01', termEnd: '2027-01-31' },
  { _id: 'spring', name: 'Spring 2027', termStart: '2027-02-01', termEnd: '2027-06-30' },
  { _id: 'summer', name: 'Summer 2027', termStart: '2027-07-01', termEnd: '2027-08-31' },
];
const course = (courseCode, offeringSeason, prerequisites = []) => ({ courseCode, courseName: courseCode, offeringSeason, prerequisites, creditHours: 4 });
const remaining = [course('A', 'Winter', []), course('B', 'Spring', ['A']), course('C', 'Winter', ['B'])];
const assignments = [{ courseCode: 'C', term: 'Summer' }, { courseCode: 'B', term: 'Spring' }, { courseCode: 'A', term: 'Winter' }];
const check = overrides => checkGraduationPlan({ student, remaining, assignments, completed: [], calendar, academicYear: '2026-2027', now: new Date('2026-11-26'), ...overrides });

test('graduation normal season uses curriculum/recommended semester or course-number prefix, with Summer always', () => {
  assert.equal(graduationOfferingSeasons({ code: 'MATH 401' }, 'CS'), 'Spring/Summer');
  assert.equal(graduationOfferingSeasons({ code: 'CSEN301' }, 'CS'), 'Winter/Summer');
  assert.equal(graduationOfferingSeasons({ code: 'DMET1001' }, 'DMET'), 'Spring/Summer');
  assert.equal(graduationOfferingSeasons({ code: 'CODE', recommendedSemester: 5 }, 'CS'), 'Winter/Summer');
  assert.equal(graduationOfferingSeasons({ code: 'MATH401', curriculumPlacements: [{ scope: 'CS', semester: 3 }], recommendedSemester: 4 }, 'CS'), 'Winter/Summer');
  assert.equal(graduationOfferingSeasons({ code: 'CODE' }, 'CS'), 'Summer');
  assert.equal(graduationOfferingSeasons({ code: 'LEGACY', offeringSeason: 'Winter/Spring' }, 'CS'), 'Winter/Spring/Summer');
});
test('graduation context resolves MATH401 and dependent odd courses into Spring/Summer and Winter/Summer', () => {
  const history = graduationAcademicHistory(student, [{ code: 'MATH 401', name: 'Math IV', major: 'CS', creditHours: 4 }, { code: 'CSEN501', name: 'Dependent', major: 'CS', creditHours: 4, prerequisites: ['MATH 401'] }], []);
  assert.equal(history.remaining.find(item => item.courseCode === 'MATH 401').offeringSeason, 'Spring/Summer');
  assert.equal(history.remaining.find(item => item.courseCode === 'CSEN501').offeringSeason, 'Winter/Summer');
});
test('Winter -> Spring -> Summer prerequisites work; same-term, reversed and missing prerequisites fail', () => {
  assert.equal(check({}).valid, true);
  const together = assignments.map(item => ({ ...item, term: 'Summer' }));
  assert.ok(check({ assignments: together }).issues.some(issue => issue.code === 'PREREQUISITE_ORDER'));
  assert.ok(check({ assignments: assignments.map(item => item.courseCode === 'A' ? { ...item, term: 'Summer' } : item) }).issues.some(issue => issue.code === 'PREREQUISITE_ORDER'));
  assert.ok(check({ assignments: assignments.filter(item => item.courseCode !== 'A') }).issues.some(issue => issue.code === 'PREREQUISITE_ORDER'));
});
test('Summer is allowed for every course, but normal wrong seasons, prerequisites and credit limits still apply', () => {
  assert.equal(check({ remaining: [course('A','Winter')], assignments: [{ courseCode: 'A', term: 'Summer' }] }).valid, true);
  assert.equal(check({ remaining: [course('A','Spring')], assignments: [{ courseCode: 'A', term: 'Summer' }] }).valid, true);
  assert.ok(check({ remaining: [course('A','Winter')], assignments: [{ courseCode: 'A', term: 'Spring' }] }).issues.some(issue => issue.code === 'WRONG_SEASON'));
  assert.ok(check({ remaining: [{ ...course('A','Winter'), creditHours: 35 }], assignments: [{ courseCode: 'A', term: 'Summer' }] }).issues.some(issue => issue.code === 'CREDIT_LIMIT'));
});
test('Summer repeat possibility prevents exit-exam eligibility', () => {
  const result = checkExitExamPlacement({ student, remaining: [course('A','Winter',['B']), course('B','Spring')], completed: [], records: [{ courseCode: 'A', status: 'failed' }], calendar, now: new Date('2026-11-26'),
    plan: { status: 'Draft', academicYear: '2026-2027', assignments: [{ courseCode: 'B', term: 'Spring' }] } });
  assert.equal(result.status, 'CAN_SCHEDULE'); assert.ok(result.availableTerms.includes('Summer'));
});
test('prerequisites are ordered first without mutating placements or dropping cycles/missing metadata', () => {
  const snapshot = structuredClone(assignments);
  assert.deepEqual(orderGraduationAssignments(assignments, remaining).assignments.map(item => item.courseCode), ['A','B','C']);
  assert.deepEqual(assignments, snapshot);
  const cycle = orderGraduationAssignments(assignments, [course('A','Winter',['B']), course('B','Spring',['A']), course('C','Winter',['B'])]);
  assert.equal(cycle.assignments.length, 3); assert.equal(cycle.unresolved.length, 3);
  assert.deepEqual(orderGraduationAssignments(assignments, [], []).assignments, assignments);
  assert.deepEqual(orderGraduationAssignments(assignments, remaining, [{ courseCode: 'B' }]).unresolved, []);
});
test('live prerequisite messages distinguish passed, missing, unassigned, ready and invalid order', () => {
  assert.equal(prerequisiteGuidance(remaining[2], assignments)[0].blocked, false);
  assert.match(prerequisiteGuidance(remaining[2], assignments)[0].message, /Spring, before Summer/);
  assert.equal(prerequisiteGuidance(remaining[2], assignments, [{ courseCode: ' b ' }])[0].message, 'B: completed');
  assert.equal(prerequisiteGuidance(remaining[2], assignments.filter(item => item.courseCode !== 'B'))[0].blocked, true);
  assert.match(prerequisiteGuidance(remaining[2], assignments.map(item => item.courseCode === 'B' ? { ...item, term: null } : item))[0].message, /choose an earlier term/);
  assert.match(prerequisiteGuidance(remaining[2], assignments.map(item => item.courseCode === 'B' ? { ...item, term: 'Summer' } : item))[0].message, /must be completed before Summer/);
});
