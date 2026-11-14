import { test } from 'node:test';
import assert from 'node:assert/strict';
import { planRestoration } from '../scripts/restoreStudentAcademicData.js';
import { buildCourses } from '../seed/curriculum/plan.js';

const source = () => buildCourses().courses.map(({ record }) => structuredClone(record));

test('repair fills only missing metadata and snapshot hours, preserving history and assignments', () => {
  const courses = source();
  const code = courses[0].code;
  courses[0].major = 'CUSTOM';
  courses[0].creditHours = 3;
  const schedule = { _id: 'schedule', courses: [{ courseCode: code, creditHours: null, slots: [{ slotId: 'keep' }] }] };
  const record = { _id: 'attempt', courseCode: code, creditHours: 3, status: 'passed', grade: 'A' };
  const before = structuredClone({ courses, schedule, record });
  const plan = planRestoration(courses, [schedule], [record]);
  const update = plan.updates.find(item => item.code === code);
  assert.equal(update.fields.major, undefined);
  assert.equal(update.fields.creditHours, undefined);
  assert.deepEqual(plan.scheduleUpdates[0].fields, { 'courses.0.creditHours': 3 });
  assert.equal(plan.recordUpdates.length, 0);
  assert.deepEqual({ courses, schedule, record }, before);
  assert.deepEqual(plan.conflicts, []);
  assert.deepEqual(plan.unresolved, []);
});

test('repair is idempotent after missing fields are filled', () => {
  const courses = source();
  const plan = planRestoration(courses, [], []);
  for (const update of plan.updates) Object.assign(courses.find(course => course._id === update.id), update.fields);
  assert.equal(planRestoration(courses, [], []).updates.length, 0);
  assert.ok(courses.every(course => course.curriculumFlags.some(note => note.startsWith('TEST DATA ASSUMPTION:'))));
});

test('duplicate course identities and conflicting historical credits block repair', () => {
  const courses = source();
  assert.throws(() => planRestoration([...courses, { ...courses[0], code: courses[0].code.replaceAll(' ', '') }], [], []), /Duplicate normalized/);
  const plan = planRestoration(courses, [], [{ _id: 'attempt', courseCode: courses[0].code, creditHours: 999 }]);
  assert.equal(plan.conflicts.length, 1);
  assert.equal(plan.recordUpdates.length, 0);
});
