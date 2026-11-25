// FR80-82: mark an advising schedule Ready for Student Review, process it, reopen it with a reason.
// Database reads are mocked through model statics; saves run the real schema validation but write nothing.
import { test, afterEach, mock } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import Student from '../models/Student.js';
import CourseRecord from '../models/CourseRecord.js';
import Course from '../models/Course.js';
import CourseOffering from '../models/CourseOffering.js';
import StudentSchedule from '../models/StudentSchedule.js';
import AcademicTerm from '../models/AcademicTerm.js';
import AdvisingSlotChangeRequest from '../models/AdvisingSlotChangeRequest.js';
import AdvisingRequest from '../models/AdvisingRequest.js';
import ExtraHoursRequest from '../models/ExtraHoursRequest.js';
import { markReadyForReview, processSchedule, reopenSchedule } from '../services/advisingWorkflow.js';

afterEach(() => mock.restoreAll());

const oid = (n) => new mongoose.Types.ObjectId(n.toString(16).padStart(24, '0'));
const STUDENT_ID = oid(1);
const TERM_ID = oid(2);
const OFFERING_ID = oid(3);
const LECTURE_ID = oid(4);
const TUTORIAL_ID = oid(5);
const STAFF = { id: oid(6).toString(), fullName: 'Noura Hassan', email: 'noura.hassan@guc.edu.eg', role: 'ADVISOR' };

const query = (value) => {
  const q = { select: () => q, populate: () => q, sort: () => q, lean: () => q, session: () => q, then: (ok, ko) => Promise.resolve(value).then(ok, ko) };
  return q;
};

const timetable = [
  { _id: LECTURE_ID, type: 'Lecture', meetingNumber: 1, group: '1', day: 'Sunday', period: 1, startTime: '08:30', endTime: '10:00', location: 'H1', capacity: 30, enrolledCount: 1 },
  { _id: TUTORIAL_ID, type: 'Tutorial', meetingNumber: 1, group: '1', day: 'Monday', period: 2, startTime: '10:15', endTime: '11:45', location: 'C7.01', capacity: 25, enrolledCount: 1 },
];
const assigned = (slot) => {
  const { _id, capacity, enrolledCount, ...rest } = slot;
  return { slotId: _id, ...rest };
};

function setup({ status = 'Draft', slots = timetable.map(assigned), workflowStatus = 'Draft', offeringStatus = 'Open', pendingRequests = 0 } = {}) {
  const student = { _id: STUDENT_ID, studentId: '64-12345', fullName: 'Mira Salim', type: 'Advising', major: 'CS', semester: 5, gpa: 2.5, workflowStatus };
  const schedule = new StudentSchedule({
    student: STUDENT_ID, academicTerm: TERM_ID, status, complete: status !== 'Draft', validationIssues: [],
    processedAt: status === 'Processed' ? new Date() : undefined,
    courses: [{ offeringId: OFFERING_ID, courseCode: 'CSEN501', courseName: 'Databases', creditHours: 4, slots }],
  });
  const saves = [];
  schedule.save = async () => { await schedule.validate(); saves.push(schedule.toObject()); return schedule; };
  const studentUpdates = [];

  mock.method(mongoose, 'startSession', async () => ({ withTransaction: async (fn) => fn(), endSession: async () => {} }));
  mock.method(StudentSchedule, 'findById', (id) => query(String(id) === String(schedule._id) ? schedule : null));
  mock.method(Student, 'findById', () => query(student));
  mock.method(Student, 'updateOne', async (filter, update) => { studentUpdates.push(update.$set); Object.assign(student, update.$set); return { acknowledged: true }; });
  mock.method(AcademicTerm, 'findById', () => query({ _id: TERM_ID, name: 'Winter 2026', season: 'Winter' }));
  const requestQueries = [];
  mock.method(AdvisingSlotChangeRequest, 'countDocuments', (filter) => { requestQueries.push(filter); return query(pendingRequests); });
  mock.method(ExtraHoursRequest, 'find', () => query([]));
  mock.method(AdvisingRequest, 'find', () => query([]));
  mock.method(CourseRecord, 'find', () => query([]));
  mock.method(Course, 'find', () => query([{ _id: oid(7), code: 'CSEN501', name: 'Databases', creditHours: 4, prerequisites: [], type: 'core', major: 'CS', offeringSeason: 'Winter', curriculumPlacements: [{ semester: 5, scope: 'Common' }] }]));
  mock.method(CourseOffering, 'find', () => query([{ _id: OFFERING_ID, course: oid(7), academicTerm: TERM_ID, status: offeringStatus, capacity: 60, enrolledCount: 1, eligibleMajors: [], eligibleCohorts: [], scheduleSlots: timetable }]));
  return { schedule, student, saves, studentUpdates, requestQueries };
}

test('FR80: a complete, valid draft becomes Ready for Student Review and the student status follows', async () => {
  const { schedule, saves, studentUpdates } = setup();
  await markReadyForReview(schedule._id, STAFF);
  assert.equal(schedule.status, 'Ready for Student Review');
  assert.equal(schedule.complete, true, 'the student view requires complete=true');
  assert.deepEqual([...schedule.validationIssues], []);
  assert.equal(saves.length, 1);
  assert.equal(studentUpdates[0].workflowStatus, 'Ready for Student Review');
  const [entry] = schedule.workflowHistory;
  assert.equal(entry.action, 'Ready for Student Review');
  assert.equal(entry.byName, 'Noura Hassan');
  assert.equal(entry.byRole, 'ADVISOR');
});

test('FR80: blocked while a required slot is missing; nothing is saved', async () => {
  const { schedule, saves, studentUpdates } = setup({ slots: [assigned(timetable[0])] });
  await assert.rejects(markReadyForReview(schedule._id, STAFF), (error) => error.status === 409 && /1 validation issue remains/.test(error.message) && /Tutorial/.test(error.message));
  assert.equal(schedule.status, 'Draft');
  assert.equal(saves.length, 0);
  assert.equal(studentUpdates.length, 0);
});

test('FR80: blocked when the course offering is no longer published', async () => {
  const { schedule } = setup({ offeringStatus: 'Draft' });
  await assert.rejects(markReadyForReview(schedule._id, STAFF), (error) => error.status === 409 && /not published/.test(error.message));
});

test('FR80: only a Draft can be marked ready', async () => {
  const { schedule } = setup({ status: 'Ready for Student Review' });
  await assert.rejects(markReadyForReview(schedule._id, STAFF), (error) => error.status === 409 && /already Ready/.test(error.message));
  const processed = setup({ status: 'Processed' });
  await assert.rejects(markReadyForReview(processed.schedule._id, STAFF), (error) => error.status === 409 && /Reopen/.test(error.hint));
});

test('FR81: a reviewed valid schedule is processed and finalized', async () => {
  const { schedule, studentUpdates } = setup({ status: 'Ready for Student Review', workflowStatus: 'Ready for Student Review' });
  await processSchedule(schedule._id, STAFF);
  assert.equal(schedule.status, 'Processed');
  assert.ok(schedule.processedAt instanceof Date);
  assert.equal(studentUpdates[0].workflowStatus, 'Processed');
  assert.equal(studentUpdates[0].blockingStep, '');
  assert.equal(schedule.workflowHistory.at(-1).action, 'Processed');
});

test('FR81: a Draft must be marked ready first, and a processed schedule cannot be processed again', async () => {
  const draft = setup();
  await assert.rejects(processSchedule(draft.schedule._id, STAFF), (error) => error.status === 409 && /Ready for Student Review/.test(error.message));
  const processed = setup({ status: 'Processed' });
  await assert.rejects(processSchedule(processed.schedule._id, STAFF), (error) => error.status === 409 && /already processed/.test(error.message));
});

test('FR81: blocked while a slot-change request on this schedule is Pending; nothing is saved', async () => {
  const { schedule, saves, requestQueries } = setup({ status: 'Ready for Student Review', workflowStatus: 'Ready for Student Review', pendingRequests: 2 });
  await assert.rejects(processSchedule(schedule._id, STAFF), (error) => error.status === 409
    && /2 slot-change requests are still pending/.test(error.message) && /Approve or reject/.test(error.hint));
  assert.equal(String(requestQueries[0].schedule), String(schedule._id));
  assert.equal(requestQueries[0].status, 'Pending');
  assert.equal(schedule.status, 'Ready for Student Review');
  assert.equal(saves.length, 0);
});

test('FR81: a stale stored "Change Request Pending" does not block when no request is Pending', async () => {
  const { schedule } = setup({ status: 'Ready for Student Review', workflowStatus: 'Change Request Pending' });
  await processSchedule(schedule._id, STAFF);
  assert.equal(schedule.status, 'Processed');
});

for (const [workflowStatus, pattern] of [['Pending Approval', /approval/], ['Awaiting Payment Choice', /pay/]]) {
  test(`FR81: blocked while the student is "${workflowStatus}"`, async () => {
    const { schedule, saves } = setup({ status: 'Ready for Student Review', workflowStatus });
    await assert.rejects(processSchedule(schedule._id, STAFF), (error) => error.status === 409 && pattern.test(error.message));
    assert.equal(schedule.status, 'Ready for Student Review');
    assert.equal(saves.length, 0);
  });
}

test('FR81: blocked when the schedule stopped being valid during the review', async () => {
  const { schedule } = setup({ status: 'Ready for Student Review', workflowStatus: 'Ready for Student Review', offeringStatus: 'Closed' });
  await assert.rejects(processSchedule(schedule._id, STAFF), (error) => error.status === 409 && /cannot be processed/.test(error.message));
});

test('FR82: reopening returns the schedule to Draft, hides it and records the reason', async () => {
  const { schedule, studentUpdates } = setup({ status: 'Processed', workflowStatus: 'Processed' });
  await reopenSchedule(schedule._id, STAFF, '  Student failed the makeup exam  ');
  assert.equal(schedule.status, 'Draft');
  assert.equal(schedule.complete, false, 'the student view hides incomplete schedules');
  assert.equal(schedule.processedAt, undefined);
  assert.equal(schedule.courses[0].slots.length, 2, 'courses and slots are kept for the advisor');
  const entry = schedule.workflowHistory.at(-1);
  assert.equal(entry.action, 'Reopened');
  assert.equal(entry.reason, 'Student failed the makeup exam');
  assert.equal(studentUpdates[0].workflowStatus, 'Reopened');
});

test('FR82: a reason is required and limited in length', async () => {
  const { schedule } = setup({ status: 'Processed' });
  for (const reason of [undefined, '', '   ', 42]) {
    await assert.rejects(reopenSchedule(schedule._id, STAFF, reason), (error) => error.status === 400 && /reason/.test(error.message));
  }
  await assert.rejects(reopenSchedule(schedule._id, STAFF, 'x'.repeat(501)), (error) => error.status === 400 && /too long/.test(error.message));
  assert.equal(schedule.status, 'Processed');
});

test('FR82: only a processed schedule can be reopened', async () => {
  for (const status of ['Draft', 'Ready for Student Review']) {
    const { schedule } = setup({ status });
    await assert.rejects(reopenSchedule(schedule._id, STAFF, 'Needs a change'), (error) => error.status === 409 && /not Processed/.test(error.message));
  }
});

test('FR80-82: the full cycle ready -> processed -> reopened -> ready again keeps an ordered history', async () => {
  const { schedule } = setup();
  await markReadyForReview(schedule._id, STAFF);
  await processSchedule(schedule._id, STAFF);
  await reopenSchedule(schedule._id, STAFF, 'Lab group changed');
  await markReadyForReview(schedule._id, STAFF);
  assert.deepEqual(schedule.workflowHistory.map((item) => item.action), ['Ready for Student Review', 'Processed', 'Reopened', 'Ready for Student Review']);
  assert.equal(schedule.status, 'Ready for Student Review');
});
