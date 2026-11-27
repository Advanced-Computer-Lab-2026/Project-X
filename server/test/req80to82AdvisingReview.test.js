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
import { ActivityEvent } from '../src/models/ActivityEvent.js';
import { Notification } from '../models/Notification.js';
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

function setup({ status = 'Draft', slots = timetable.map(assigned), workflowStatus = 'Draft', offeringStatus = 'Open', pendingRequests = 0,
  studentActive = true, accountStatus = 'ACTIVE', studentMissing = false, failNotification = false,
  extraHoursRecords = [], legacyRequests = [], scheduleExtraHoursRequest = null } = {}) {
  const student = { _id: STUDENT_ID, studentId: '64-12345', fullName: 'Mira Salim', type: 'Advising', active: studentActive, accountStatus, major: 'CS', semester: 5, gpa: 2.5, workflowStatus };
  const schedule = new StudentSchedule({
    student: STUDENT_ID, academicTerm: TERM_ID, status, complete: status !== 'Draft', validationIssues: [],
    processedAt: status === 'Processed' ? new Date() : undefined,
    courses: [{ offeringId: OFFERING_ID, courseCode: 'CSEN501', courseName: 'Databases', creditHours: 4, slots,
      ...(scheduleExtraHoursRequest ? { extraHoursRequest: scheduleExtraHoursRequest } : {}) }],
  });
  const saves = [];
  schedule.save = async () => { await schedule.validate(); saves.push(schedule.toObject()); return schedule; };
  const studentUpdates = [];
  const events = [];
  const notices = [];
  const extraHoursQueries = [];
  const legacyExtraHoursQueries = [];

  mock.method(mongoose, 'startSession', async () => ({ withTransaction: async (fn) => {
    const snapshot = schedule.toObject();
    const studentSnapshot = { ...student };
    const eventCount = events.length, noticeCount = notices.length, updateCount = studentUpdates.length;
    try { return await fn(); } catch (error) {
      schedule.overwrite(snapshot); Object.assign(student, studentSnapshot);
      events.length = eventCount; notices.length = noticeCount; studentUpdates.length = updateCount;
      throw error;
    }
  }, endSession: async () => {} }));
  mock.method(StudentSchedule, 'findById', (id) => query(String(id) === String(schedule._id) ? schedule : null));
  mock.method(Student, 'findById', () => query(student));
  mock.method(Student, 'findOne', filter => query(String(filter._id) === String(STUDENT_ID) && filter.type === 'Advising'
    && !studentMissing && student.active && student.accountStatus === 'ACTIVE' ? student : null));
  mock.method(Student, 'updateOne', async (filter, update) => { studentUpdates.push({ ...update.$set, $inc: update.$inc }); Object.assign(student, update.$set); return { acknowledged: true, matchedCount: 1 }; });
  mock.method(AcademicTerm, 'findById', () => query({ _id: TERM_ID, name: 'Winter 2026', season: 'Winter' }));
  const requestQueries = [];
  const pendingSlotChangeRecords = Array.from({ length: pendingRequests }, (_, index) => ({
    _id: oid(100 + index), schedule: schedule._id, student: STUDENT_ID, academicTerm: TERM_ID, status: 'Pending',
  }));
  mock.method(AdvisingSlotChangeRequest, 'find', (filter) => {
    requestQueries.push(filter);
    return query(pendingSlotChangeRecords.filter((record) => String(record.schedule) === String(schedule._id)
      && record.status === filter.status));
  });
  mock.method(ExtraHoursRequest, 'find', (filter) => {
    extraHoursQueries.push(filter);
    const students = filter.student?.$in || [filter.student];
    return query(extraHoursRecords.filter((record) => students.map(String).includes(String(record.student))
      && String(record.academicTerm) === String(filter.academicTerm)));
  });
  mock.method(AdvisingRequest, 'find', (filter) => {
    legacyExtraHoursQueries.push(filter);
    const students = filter.student?.$in || [filter.student];
    return query(legacyRequests.filter((record) => students.map(String).includes(String(record.student))
      && String(record.academicTerm) === String(filter.academicTerm)));
  });
  mock.method(ActivityEvent, 'findOne', filter => query(events.find(event => event.idempotencyKey === filter.idempotencyKey) || null));
  mock.method(ActivityEvent, 'create', async docs => {
    const created = docs.map(doc => ({ ...doc, _id: new mongoose.Types.ObjectId() })); events.push(...created); return created;
  });
  mock.method(ActivityEvent, 'updateOne', (filter, update) => {
    const event = events.find(item => String(item._id) === String(filter._id));
    if (event) Object.assign(event, update.$set);
    return Promise.resolve({ matchedCount: event ? 1 : 0 });
  });
  mock.method(Notification, 'findOneAndUpdate', async (filter, update) => {
    if (failNotification) throw new Error('Injected notification persistence failure');
    let notice = notices.find(item => String(item.sourceEventId) === String(filter.sourceEventId)
      && String(item.recipientId) === String(filter.recipientId) && item.recipientModel === filter.recipientModel);
    if (!notice) { notice = { ...update.$setOnInsert, _id: new mongoose.Types.ObjectId() }; notices.push(notice); }
    return notice;
  });
  mock.method(CourseRecord, 'find', () => query([]));
  mock.method(Course, 'find', () => query([{ _id: oid(7), code: 'CSEN501', name: 'Databases', creditHours: 4, prerequisites: [], type: 'core', major: 'CS', offeringSeason: 'Winter', curriculumPlacements: [{ semester: 5, scope: 'Common' }] }]));
  mock.method(CourseOffering, 'find', () => query([{ _id: OFFERING_ID, course: oid(7), academicTerm: TERM_ID, status: offeringStatus, capacity: 60, enrolledCount: 1, eligibleMajors: [], eligibleCohorts: [], scheduleSlots: timetable }]));
  return { schedule, student, saves, studentUpdates, requestQueries, extraHoursQueries, legacyExtraHoursQueries, events, notices };
}

test('FR80: a complete, valid draft becomes Ready for Student Review and notifies its advising student', async () => {
  const { schedule, saves, studentUpdates, extraHoursQueries, legacyExtraHoursQueries, events, notices } = setup();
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
  assert.equal(events.length, 1);
  assert.equal(events[0].action, 'ADVISING_SCHEDULE_READY_FOR_REVIEW');
  assert.equal(events[0].notificationStatus, 'SENT');
  assert.equal(notices.length, 1);
  assert.equal(notices[0].recipientModel, 'Student');
  assert.equal(String(notices[0].recipientId), String(STUDENT_ID));
  assert.equal(String(notices[0].relatedEntityId), String(schedule._id));
  assert.equal(String(notices[0].sourceEventId), String(events[0]._id));
  assert.deepEqual(extraHoursQueries[0], {
    student: STUDENT_ID,
    coordinatorDecision: 'Approved',
    settlementStatus: { $in: ['Settled', 'Deferred'] },
    academicTerm: TERM_ID,
  });
  assert.deepEqual(legacyExtraHoursQueries[0], {
    student: STUDENT_ID,
    requestType: 'Extra Hours',
    status: 'Approved',
    academicTerm: TERM_ID,
  });
});

test('FR80: blocked while a required slot is missing; nothing is saved', async () => {
  const { schedule, saves, studentUpdates, events, notices } = setup({ slots: [assigned(timetable[0])] });
  await assert.rejects(markReadyForReview(schedule._id, STAFF), (error) => error.status === 409 && /1 validation issue remains/.test(error.message) && /Tutorial/.test(error.message));
  assert.equal(schedule.status, 'Draft');
  assert.equal(saves.length, 0);
  assert.equal(studentUpdates.length, 0);
  assert.equal(events.length, 0);
  assert.equal(notices.length, 0);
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

test('FR81: a reviewed valid schedule is processed and finalized with one student notice', async () => {
  const { schedule, studentUpdates, events, notices } = setup({ status: 'Ready for Student Review', workflowStatus: 'Ready for Student Review' });
  await processSchedule(schedule._id, STAFF);
  assert.equal(schedule.status, 'Processed');
  assert.ok(schedule.processedAt instanceof Date);
  assert.equal(studentUpdates[0].workflowStatus, 'Processed');
  assert.equal(studentUpdates[0].blockingStep, '');
  assert.equal(studentUpdates[0].$inc.workflowRevision, 1, 'processing participates in the shared request write fence');
  assert.equal(schedule.workflowHistory.at(-1).action, 'Processed');
  assert.equal(events[0].action, 'ADVISING_SCHEDULE_PROCESSED');
  assert.equal(notices.length, 1);
  assert.equal(String(notices[0].sourceEventId), String(events[0]._id));
});

test('FR81: a Draft must be marked ready first, and a processed schedule cannot be processed again', async () => {
  const draft = setup();
  await assert.rejects(processSchedule(draft.schedule._id, STAFF), (error) => error.status === 409 && /Ready for Student Review/.test(error.message));
  const processed = setup({ status: 'Processed' });
  await assert.rejects(processSchedule(processed.schedule._id, STAFF), (error) => error.status === 409 && /already processed/.test(error.message));
});

test('FR81: blocked while a slot-change request on this schedule is Pending; nothing is saved', async () => {
  const { schedule, saves, requestQueries, events, notices } = setup({ status: 'Ready for Student Review', workflowStatus: 'Ready for Student Review', pendingRequests: 2 });
  await assert.rejects(processSchedule(schedule._id, STAFF), (error) => error.status === 409
    && /2 slot-change requests are still pending/.test(error.message));
  assert.deepEqual(requestQueries[0].schedule.$in.map(String), [String(schedule._id)]);
  assert.equal(requestQueries[0].status, 'Pending');
  assert.equal(schedule.status, 'Ready for Student Review');
  assert.equal(saves.length, 0);
  assert.equal(events.length, 0);
  assert.equal(notices.length, 0);
});

test('FR80 skips notifications for inactive student identities without blocking the transition', async () => {
  const inactive = setup({ studentActive: false });
  await markReadyForReview(inactive.schedule._id, STAFF);
  assert.equal(inactive.events.length, 0);
  assert.equal(inactive.notices.length, 0);
  assert.equal(inactive.schedule.status, 'Ready for Student Review');
});

test('FR80 skips notifications when the schedule has no matching student identity', async () => {
  const missing = setup({ studentMissing: true });
  await markReadyForReview(missing.schedule._id, STAFF);
  assert.equal(missing.schedule.status, 'Ready for Student Review');
  assert.equal(missing.events.length, 0);
  assert.equal(missing.notices.length, 0);
});

test('FR80 notification persistence failure aborts the transition and rolls back state', async () => {
  const failed = setup({ failNotification: true });
  await assert.rejects(markReadyForReview(failed.schedule._id, STAFF), /Injected notification persistence failure/);
  assert.equal(failed.schedule.status, 'Draft', 'the transaction rolls back the state transition');
  assert.equal(failed.schedule.workflowHistory.length, 0);
  assert.equal(failed.student.workflowStatus, 'Draft');
  assert.equal(failed.events.length, 0);
  assert.equal(failed.notices.length, 0);
});

test('a repeated schedule-ready transition is rejected without another event or notice', async () => {
  const { schedule, events, notices } = setup();
  await markReadyForReview(schedule._id, STAFF);
  await assert.rejects(markReadyForReview(schedule._id, STAFF), error => error.status === 409);
  assert.equal(events.length, 1);
  assert.equal(notices.length, 1);
});

test('FR81: a stale stored "Change Request Pending" does not block when no request is Pending', async () => {
  const { schedule } = setup({ status: 'Ready for Student Review', workflowStatus: 'Change Request Pending' });
  await processSchedule(schedule._id, STAFF);
  assert.equal(schedule.status, 'Processed');
});

test('FR81: a stale Pending Approval student label does not block without an authoritative pending request', async () => {
  const { schedule } = setup({ status: 'Ready for Student Review', workflowStatus: 'Pending Approval' });
  await processSchedule(schedule._id, STAFF);
  assert.equal(schedule.status, 'Processed');
});

test('FR81: an authoritative pending extra-hours approval blocks processing', async () => {
  const requestId = oid(77);
  const { schedule, saves } = setup({
    status: 'Ready for Student Review', workflowStatus: 'Ready for Student Review', scheduleExtraHoursRequest: requestId,
    extraHoursRecords: [{ _id: requestId, student: STUDENT_ID, academicTerm: TERM_ID, coordinatorDecision: 'Pending', requestedHours: 4, courses: [{ courseCode: 'CSEN501' }] }],
  });
  await assert.rejects(processSchedule(schedule._id, STAFF), (error) => error.status === 409 && /approval.*pending/i.test(error.message));
  assert.equal(schedule.status, 'Ready for Student Review');
  assert.equal(saves.length, 0);
});

test('FR81: an authoritative approved but unsettled extra-hours choice blocks processing', async () => {
  const requestId = oid(78);
  const { schedule, saves } = setup({
    status: 'Ready for Student Review', workflowStatus: 'Awaiting Payment Choice', scheduleExtraHoursRequest: requestId,
    extraHoursRecords: [{ _id: requestId, student: STUDENT_ID, academicTerm: TERM_ID, coordinatorDecision: 'Approved', settlementStatus: 'Unsettled', requestedHours: 4, courses: [{ courseCode: 'CSEN501' }] }],
  });
  await assert.rejects(processSchedule(schedule._id, STAFF), (error) => error.status === 409 && /payment or deferral choice/i.test(error.message));
  assert.equal(schedule.status, 'Ready for Student Review');
  assert.equal(saves.length, 0);
});

test('FR81: a confirmed deferral is resolved and does not block schedule processing', async () => {
  const requestId = oid(79);
  const { schedule } = setup({
    status: 'Ready for Student Review', scheduleExtraHoursRequest: requestId,
    extraHoursRecords: [{ _id: requestId, student: STUDENT_ID, academicTerm: TERM_ID, coordinatorDecision: 'Approved', settlementStatus: 'Deferred', requestedHours: 4, courses: [{ courseCode: 'CSEN501' }] }],
  });
  await processSchedule(schedule._id, STAFF);
  assert.equal(schedule.status, 'Processed');
});

test('FR81: blocked when the schedule stopped being valid during the review', async () => {
  const { schedule } = setup({ status: 'Ready for Student Review', workflowStatus: 'Ready for Student Review', offeringStatus: 'Closed' });
  await assert.rejects(processSchedule(schedule._id, STAFF), (error) => error.status === 409 && /cannot be processed/.test(error.message));
});

test('FR82: reopening returns the schedule to Draft, records the reason and notifies the student', async () => {
  const { schedule, studentUpdates, events, notices } = setup({ status: 'Processed', workflowStatus: 'Processed' });
  await reopenSchedule(schedule._id, STAFF, '  Student failed the makeup exam  ');
  assert.equal(schedule.status, 'Draft');
  assert.equal(schedule.complete, false, 'the student view hides incomplete schedules');
  assert.equal(schedule.processedAt, undefined);
  assert.equal(schedule.courses[0].slots.length, 2, 'courses and slots are kept for the advisor');
  const entry = schedule.workflowHistory.at(-1);
  assert.equal(entry.action, 'Reopened');
  assert.equal(entry.reason, 'Student failed the makeup exam');
  assert.equal(studentUpdates[0].workflowStatus, 'Reopened');
  assert.equal(events[0].action, 'ADVISING_SCHEDULE_REOPENED');
  assert.equal(notices[0].recipientModel, 'Student');
  assert.equal(String(notices[0].sourceEventId), String(events[0]._id));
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
  const { schedule, events, notices } = setup();
  await markReadyForReview(schedule._id, STAFF);
  await processSchedule(schedule._id, STAFF);
  await reopenSchedule(schedule._id, STAFF, 'Lab group changed');
  await markReadyForReview(schedule._id, STAFF);
  assert.deepEqual(schedule.workflowHistory.map((item) => item.action), ['Ready for Student Review', 'Processed', 'Reopened', 'Ready for Student Review']);
  assert.equal(schedule.status, 'Ready for Student Review');
  assert.deepEqual(events.map(event => event.action), [
    'ADVISING_SCHEDULE_READY_FOR_REVIEW', 'ADVISING_SCHEDULE_PROCESSED',
    'ADVISING_SCHEDULE_REOPENED', 'ADVISING_SCHEDULE_READY_FOR_REVIEW',
  ]);
  assert.equal(notices.length, 4);
  assert.equal(new Set(notices.map(notice => String(notice.sourceEventId))).size, 4);
});
