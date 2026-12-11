import assert from 'node:assert/strict';
import { test } from 'node:test';
import Course from '../models/Course.js';
import { buildCourses, validateCourses } from '../seed/curriculum/plan.js';
import { LANGUAGE_COURSES } from '../seed/curriculum/officialCurriculum.js';
import { evaluateCourseEligibility } from '../services/advisingEligibility.js';
import { graduationOfferingSeasons } from '../services/graduationAcademicHistory.js';

test('catalogue timing defaults to fixed and validates explicit flexible metadata', async () => {
  const course = new Course({ code: 'ANY101', name: 'A course', creditHours: 4 });
  assert.equal(course.curriculumTiming, 'Fixed');
  course.curriculumTiming = 'Flexible';
  await course.validate();
  course.curriculumTiming = 'Unknown';
  await assert.rejects(course.validate(), /curriculumTiming/);
});

test('curriculum data keeps flexible availability and the confirmed progression chains', () => {
  const { courses } = buildCourses();
  assert.deepEqual(validateCourses(courses), []);
  const byCode = new Map(courses.map(item => [item.record.code, item.record]));
  for (const source of LANGUAGE_COURSES) {
    const course = byCode.get(source.code);
    assert.equal(course.curriculumTiming, 'Flexible');
    assert.equal(course.curriculumPlacements.length, 10);
    assert.deepEqual(course.prerequisites, source.prerequisites);
  }
  for (const sequence of [['DE 101', 'DE 202', 'DE 303', 'DE 404'], ['AS 102', 'SM 101', 'CPS 402', 'RPW 401']]) {
    assert.deepEqual(byCode.get(sequence[0]).prerequisites, []);
    sequence.slice(1).forEach((code, index) => assert.deepEqual(byCode.get(code).prerequisites, [sequence[index]]));
  }
  assert.equal(byCode.get('CSEN 102').curriculumTiming, 'Fixed');
});

test('generic database metadata permits any term but still requires passed prerequisites', () => {
  const course = { _id: 'course', code: 'LEVEL202', curriculumTiming: 'Flexible', prerequisites: ['LEVEL101'],
    curriculumPlacements: [{ scope: 'Common', semester: 1 }] };
  const ctx = { student: { major: 'CS', semester: 5 }, term: { name: 'Spring 2027' }, passed: new Set(), latestAttempts: new Map(),
    offeringByCourseId: new Map([['course', { _id: 'offering', status: 'Open', eligibleMajors: ['CS'] }]]) };
  assert.equal(evaluateCourseEligibility(course, ctx).code, 'PREREQUISITES_NOT_MET');
  ctx.passed.add('LEVEL101');
  assert.equal(evaluateCourseEligibility(course, ctx).eligible, true);
  assert.equal(evaluateCourseEligibility(course, { ...ctx, term: { name: 'Summer 2027' } }).eligible, true);
  assert.equal(evaluateCourseEligibility(course, { ...ctx, offeringByCourseId: new Map() }).code, 'NO_PUBLISHED_OFFERING');
  assert.equal(graduationOfferingSeasons(course, 'CS'), 'Winter/Spring/Summer');
  assert.equal(evaluateCourseEligibility({ ...course, curriculumTiming: 'Fixed' }, ctx).code, 'NOT_OFFERED_IN_SEASON');
});
