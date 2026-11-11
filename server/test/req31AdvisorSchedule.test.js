import assert from 'node:assert/strict';
import { test, beforeEach, afterEach, mock } from 'node:test';
import { randomBytes } from 'node:crypto';
import { RevokedToken } from '../models/RevokedToken.js';
import AcademicTerm from '../models/AcademicTerm.js';
import Student from '../models/Student.js';
import StudentSchedule from '../models/StudentSchedule.js';
import * as controller from '../controllers/schedulingController.js';

// FR31: Advisors, Coordinators and Administrators read an Advising student's draft, review-ready or processed schedule.
const id = n => n.toString(16).padStart(24, '0');
const TERM = id(1), SID = id(2), OFFERING = id(4), SLOT = id(5);
const query = value => { const q = { session: () => q, populate: () => q, sort: () => q, limit: () => q, lean: () => q, select: () => q, then: (resolve, reject) => Promise.resolve(value).then(resolve, reject) }; return q; };
const advisingStudent = (type = 'Advising') => ({ _id: SID, studentId: '64-12345', fullName: 'Test Student', major: 'CS', semester: 3, type, active: true, accountStatus: 'ACTIVE' });
const course = () => ({ offeringId: OFFERING, courseCode: 'CSEN301', courseName: 'Algorithms', creditHours: 6, slots: [{ slotId: SLOT, type: 'Lecture', day: 'Sunday', startTime: '09:00', endTime: '10:00', location: 'H1' }] });
const record = overrides => ({ student: SID, academicTerm: TERM, status: 'Draft', complete: false, validationIssues: ['Missing lab slot'], courses: [course()], ...overrides });
beforeEach(() => { process.env.JWT_SECRET = randomBytes(32).toString('hex'); mock.method(console, 'error', () => {}); mock.method(RevokedToken, 'exists', async () => null); });
afterEach(() => mock.restoreAll());
async function call(fn, req = {}) {
  const result = { status: 200 }; const res = { status(n) { result.status = n; return this; }, json(body) { result.body = body; return this; } };
  await fn({ params: { studentId: '64-12345' }, query: { termId: TERM }, body: {}, user: { id: id(10), role: 'ADVISOR' }, ...req }, res); return result;
}
function reads(student, schedule) {
  mock.method(AcademicTerm, 'findById', () => query({ _id: TERM, name: 'Winter 2026' }));
  mock.method(Student, 'findOne', () => query(student)); mock.method(StudentSchedule, 'findOne', () => query(schedule));
}

for (const role of ['ADVISOR', 'COORDINATOR', 'ADMINISTRATOR']) {
  test(`${role} reads an advising student's incomplete draft with its validation issues and days off`, async () => {
    reads(advisingStudent(), record());
    const result = await call(controller.getStudentWeeklySchedule, { user: { id: id(10), role } });
    assert.equal(result.status, 200);
    assert.equal(result.body.data.status, 'Draft'); assert.equal(result.body.data.complete, false);
    assert.deepEqual(result.body.data.validationIssues, ['Missing lab slot']);
    assert.equal(result.body.data.schedule[0].courseCode, 'CSEN301');
    assert.ok(result.body.data.daysOff.includes('Monday')); assert.ok(!result.body.data.daysOff.includes('Sunday'));
  });
}
test('an advising draft with no courses yet does not crash the staff view', async () => {
  reads(advisingStudent(), record({ courses: [] }));
  const result = await call(controller.getStudentWeeklySchedule);
  assert.equal(result.status, 200); assert.deepEqual(result.body.data.schedule, []); assert.equal(result.body.data.daysOff.length, 7);
});
test('advisor reads review-ready and processed advising schedules', async () => {
  for (const status of ['Ready for Student Review', 'Processed']) {
    mock.restoreAll(); mock.method(console, 'error', () => {});
    reads(advisingStudent(), record({ status, complete: true, validationIssues: [] }));
    assert.equal((await call(controller.getStudentWeeklySchedule)).status, 200);
  }
});
test('advisor cannot read a normal student schedule and is told why, without a lookup of the schedule', async () => {
  const lookup = mock.method(StudentSchedule, 'findOne', () => query(null));
  mock.method(AcademicTerm, 'findById', () => query({ _id: TERM, name: 'Winter 2026' })); mock.method(Student, 'findOne', () => query(advisingStudent('Normal')));
  const result = await call(controller.getStudentWeeklySchedule);
  assert.equal(result.status, 403); assert.match(result.body.error.message, /Advising students only/); assert.ok(result.body.error.hint);
  assert.equal(lookup.mock.calls.length, 0);
});
test('staff get a clear 404 with next step when the student has no schedule for the term', async () => {
  reads(advisingStudent(), null);
  const result = await call(controller.getStudentWeeklySchedule);
  assert.equal(result.status, 404); assert.match(result.body.error.message, /Test Student has no schedule for Winter 2026/); assert.match(result.body.error.hint, /Coordinator/);
});
test('students still cannot see incomplete drafts or other students', async () => {
  reads(advisingStudent(), record());
  assert.equal((await call(controller.getStudentWeeklySchedule, { user: { id: SID, role: 'ADVISING_STUDENT' } })).status, 403);
  mock.restoreAll(); mock.method(console, 'error', () => {}); reads(null, record());
  assert.equal((await call(controller.getStudentWeeklySchedule, { user: { id: SID, role: 'ADVISING_STUDENT' }, params: { studentId: '64-99999' } })).status, 403);
});
test('students keep the original schedule-not-available wording', async () => {
  reads(advisingStudent(), null);
  const result = await call(controller.getStudentWeeklySchedule, { user: { id: SID, role: 'ADVISING_STUDENT' } });
  assert.equal(result.status, 404); assert.match(result.body.error.message, /No schedule is available for this term/);
});
