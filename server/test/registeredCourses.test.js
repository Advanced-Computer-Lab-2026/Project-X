import { test, afterEach, mock } from 'node:test';
import assert from 'node:assert/strict';
import AcademicTerm from '../models/AcademicTerm.js';
import StudentSchedule from '../models/StudentSchedule.js';
import CourseOffering from '../models/CourseOffering.js';
import { fetchCurrentCourses } from '../controllers/advisingStudentController.js';

const query = value => { const q = { sort: () => q, lean: async () => value }; return q; };
afterEach(() => mock.restoreAll());
const course = { offeringId: '000000000000000000000004', courseCode: 'CSEN701', courseName: 'Embedded Systems', creditHours: 4, slots: [{ type: 'Lecture', group: '2', day: 'Sunday', startTime: '08:15', endTime: '09:45', location: 'H1' }, { type: 'Tutorial', group: '2', day: 'Monday', location: 'T1' }, { type: 'Lab', group: '2', day: 'Tuesday', location: 'L1' }] };
function reads(schedule) {
  mock.method(AcademicTerm, 'findOne', () => query(null));
  mock.method(StudentSchedule, 'findOne', () => query(schedule));
}
test('registered courses use assigned snapshots without requiring a standard template', async () => {
  reads({ status: 'Processed', complete: true, academicTerm: 'term', courses: [course] });
  const offerings = mock.method(CourseOffering, 'find', () => { throw Error('Do not replace assigned slots with offering slots'); });
  const result = await fetchCurrentCourses('student', true);
  assert.equal(result[0].creditHours, 4);
  assert.deepEqual(result[0].slots, course.slots);
  assert.equal(offerings.mock.calls.length, 0);
});
test('advising registered courses are visible when complete and ready for review', async () => {
  reads({ status: 'Ready for Student Review', complete: true, courses: [course] });
  assert.equal((await fetchCurrentCourses('student', true)).length, 1);
});
test('Normal students only see processed registered courses', async () => {
  reads({ status: 'Ready for Student Review', complete: true, courses: [course] });
  assert.deepEqual(await fetchCurrentCourses('student', true, 'Normal'), []);
});
test('selected term does not fall back to a different term schedule', async () => {
  reads(null);
  const result = await fetchCurrentCourses('student', true, 'Normal', 'selected-term');
  assert.deepEqual(result, []);
  assert.equal(StudentSchedule.findOne.mock.calls.length, 1);
  assert.equal(StudentSchedule.findOne.mock.calls[0].arguments[0].academicTerm, 'selected-term');
});
test('draft and incomplete advising schedules do not expose registered details to students', async () => {
  for (const schedule of [{ status: 'Draft', complete: true }, { status: 'Processed', complete: false }, { status: 'Processed', complete: true, validationIssues: ['Missing Lab'] }]) {
    reads({ ...schedule, courses: [course] });
    assert.deepEqual(await fetchCurrentCourses('student', true), []);
    mock.restoreAll();
  }
});
