import assert from 'node:assert/strict';
import { afterEach, mock, test } from 'node:test';
import mongoose from 'mongoose';
import Course from '../models/Course.js';
import CourseOffering from '../models/CourseOffering.js';
import ExtraHoursRequest from '../models/ExtraHoursRequest.js';
import Student from '../models/Student.js';
import StudentSchedule from '../models/StudentSchedule.js';
import { activateExtraHours, revokeExtraHours } from '../services/extraHoursActivation.js';

afterEach(() => mock.restoreAll());

const query = (value) => {
  const q = {
    select: () => q,
    session: () => q,
    lean: async () => value,
    then: (resolve, reject) => Promise.resolve(value).then(resolve, reject),
  };
  return q;
};

test('extra-hours activation advances the shared fence without overwriting a workflow-owned student status', async () => {
  const studentId = new mongoose.Types.ObjectId();
  const termId = new mongoose.Types.ObjectId();
  const requestId = new mongoose.Types.ObjectId();
  const courseId = new mongoose.Types.ObjectId();
  const offeringId = new mongoose.Types.ObjectId();
  const scheduleId = new mongoose.Types.ObjectId();
  const session = { transaction: true };
  const schedule = { _id: scheduleId, student: studentId, academicTerm: termId, status: 'Draft', courses: [] };
  const course = { _id: courseId, code: 'CSEN501', name: 'Databases', creditHours: 4 };
  const offering = { _id: offeringId, course: courseId, academicTerm: termId, status: 'Open', enrolledCount: 0, capacity: 30 };
  const request = {
    _id: requestId, student: studentId, academicTerm: termId,
    coordinatorDecision: 'Approved', settlementStatus: 'Unsettled', totalCost: 100,
    courses: [{ courseCode: 'CSEN501', courseName: 'Databases', creditHours: 4 }],
  };
  let scheduleRead = 0;
  let studentUpdate;

  mock.method(StudentSchedule, 'findOne', () => query(scheduleRead++ === 0
    ? schedule
    : { ...schedule, courses: [{ courseCode: 'CSEN501', creditHours: 4, extraHoursRequest: requestId }] }));
  mock.method(Course, 'find', () => ({ ...query([course]), select: () => query([course]) }));
  mock.method(CourseOffering, 'find', () => ({ ...query([offering]), select: () => query([offering]) }));
  mock.method(CourseOffering, 'findOneAndUpdate', (_filter, _update, options) => {
    assert.equal(options.session, session);
    return query(offering);
  });
  mock.method(StudentSchedule, 'findOneAndUpdate', (_filter, _update, options) => {
    assert.equal(options.session, session);
    return query({ ...schedule, courses: [{ courseCode: 'CSEN501' }] });
  });
  mock.method(ExtraHoursRequest, 'updateOne', (_filter, _update, options) => {
    assert.equal(options.session, session);
    return Promise.resolve({ matchedCount: 1 });
  });
  mock.method(Student, 'findById', () => query({ workflowStatus: 'Processed', blockingStep: '' }));
  mock.method(Student, 'updateOne', (filter, update, options) => {
    studentUpdate = { filter, update, options };
    return Promise.resolve({ matchedCount: 1 });
  });

  const result = await activateExtraHours(request, { session, settlementStatus: 'Settled' });

  assert.equal(result.workflow, null, 'a status owned by another workflow is not rewritten');
  assert.equal(String(studentUpdate.filter._id), String(studentId));
  assert.equal(studentUpdate.update.$inc.workflowRevision, 1, 'activation still fences concurrent readiness checks');
  assert.equal(studentUpdate.update.$set, undefined);
  assert.equal(studentUpdate.options.session, session);
});

test('extra-hours revocation advances workflowRevision once in its transaction even when the visible status is workflow-owned', async () => {
  const studentId = new mongoose.Types.ObjectId();
  const termId = new mongoose.Types.ObjectId();
  const requestId = new mongoose.Types.ObjectId();
  const session = { transaction: true };
  const request = { _id: requestId, student: studentId, academicTerm: termId };
  let revisionWrite;
  let historyWrite;

  mock.method(StudentSchedule, 'findOne', () => query(null));
  mock.method(ExtraHoursRequest, 'updateOne', (_filter, _update, options) => {
    historyWrite = options;
    return Promise.resolve({ matchedCount: 1 });
  });
  mock.method(Student, 'findById', () => query({ workflowStatus: 'Processed', blockingStep: '' }));
  mock.method(Student, 'updateOne', (filter, update, options) => {
    revisionWrite = { filter, update, options };
    return Promise.resolve({ matchedCount: 1 });
  });

  const result = await revokeExtraHours(request, { session, settlementStatus: 'Refunded' });

  assert.deepEqual(result, { removedCourses: [], workflow: null });
  assert.equal(historyWrite.session, session);
  assert.equal(String(revisionWrite.filter._id), String(studentId));
  assert.deepEqual(revisionWrite.update, { $inc: { workflowRevision: 1 } });
  assert.equal(revisionWrite.options.session, session);
});


test('settlement reopening records the currently processed version and emits one transactional student notice', async () => {
  const studentId = new mongoose.Types.ObjectId();
  const termId = new mongoose.Types.ObjectId();
  const requestId = new mongoose.Types.ObjectId();
  const courseId = new mongoose.Types.ObjectId();
  const offeringId = new mongoose.Types.ObjectId();
  const scheduleId = new mongoose.Types.ObjectId();
  const session = { transaction: true };
  const schedule = {
    _id: scheduleId, student: studentId, academicTerm: termId, status: 'Ready for Student Review',
    scheduleVersion: 1, courses: [],
    workflowHistory: [
      { action: 'Processed', scheduleVersion: 1 },
      { action: 'Reopened', scheduleVersion: 1 },
      { action: 'Ready for Student Review', scheduleVersion: 2 },
    ],
  };
  const course = { _id: courseId, code: 'CSEN501', name: 'Databases', creditHours: 4 };
  const offering = { _id: offeringId, course: courseId, academicTerm: termId, status: 'Open', enrolledCount: 0, capacity: 30 };
  const request = {
    _id: requestId, student: studentId, academicTerm: termId,
    coordinatorDecision: 'Approved', settlementStatus: 'Unsettled', totalCost: 100,
    courses: [{ courseCode: 'CSEN501', courseName: 'Databases', creditHours: 4 }],
  };
  let scheduleReads = 0;
  let reopenWrite;
  let notice;

  mock.method(StudentSchedule, 'findOne', () => query(scheduleReads++ === 0
    ? schedule
    : { ...schedule, status: 'Draft', courses: [{ courseCode: 'CSEN501', creditHours: 4, extraHoursRequest: requestId }] }));
  mock.method(Course, 'find', () => ({ ...query([course]), select: () => query([course]) }));
  mock.method(CourseOffering, 'find', () => ({ ...query([offering]), select: () => query([offering]) }));
  mock.method(CourseOffering, 'findOneAndUpdate', (_filter, _update, options) => {
    assert.equal(options.session, session);
    return query(offering);
  });
  mock.method(StudentSchedule, 'findOneAndUpdate', (_filter, _update, options) => {
    assert.equal(options.session, session);
    return query({ ...schedule, status: 'Ready for Student Review', courses: [{ courseCode: 'CSEN501' }] });
  });
  mock.method(StudentSchedule, 'updateOne', (filter, update, options) => {
    reopenWrite = { filter, update, options };
    return Promise.resolve({ matchedCount: 1 });
  });
  mock.method(ExtraHoursRequest, 'updateOne', (_filter, _update, options) => {
    assert.equal(options.session, session);
    return Promise.resolve({ matchedCount: 1 });
  });
  mock.method(Student, 'findById', () => query({ workflowStatus: 'Processed', blockingStep: '' }));
  mock.method(Student, 'updateOne', (_filter, _update, options) => {
    assert.equal(options.session, session);
    return Promise.resolve({ matchedCount: 1 });
  });

  const result = await activateExtraHours(request, {
    session, settlementStatus: 'Settled', now: new Date('2026-11-27T10:00:00Z'),
    actor: { id: studentId, role: 'ADVISING_STUDENT' },
    notify: async (payload) => { notice = payload; return { _id: new mongoose.Types.ObjectId() }; },
  });

  assert.equal(result.scheduleReopened, true);
  assert.deepEqual(reopenWrite.filter, { _id: scheduleId, status: 'Ready for Student Review' });
  assert.equal(reopenWrite.options.session, session);
  const history = reopenWrite.update.$push.workflowHistory;
  assert.equal(history.action, 'Reopened');
  assert.equal(history.scheduleVersion, 1, 'reopening identifies the currently processed version, not the pending review version');
  assert.equal(history.byName, 'System');
  assert.equal(history.byRole, 'SYSTEM');
  assert.equal(history.byEmail, undefined);
  assert.equal(notice.studentId, studentId);
  assert.equal(notice.studentType, 'Advising');
  assert.equal(notice.actorRole, 'ADVISING_STUDENT');
  assert.equal(notice.eventAction, 'ADVISING_SCHEDULE_REOPENED');
  assert.equal(notice.eventKey, `schedule:${scheduleId}:extra-hours-reopened:${requestId}`);
  assert.equal(notice.notificationType, 'ADVISING_SCHEDULE_REOPENED');
  assert.equal(notice.relatedEntityId, scheduleId);
  assert.equal(notice.details.scheduleVersion, 1);
  assert.equal(notice.session, session);
});


test('automatic-reopen notification failure aborts activation before the request can be committed', async () => {
  const studentId = new mongoose.Types.ObjectId();
  const termId = new mongoose.Types.ObjectId();
  const requestId = new mongoose.Types.ObjectId();
  const scheduleId = new mongoose.Types.ObjectId();
  const session = { transaction: true };
  const schedule = {
    _id: scheduleId, student: studentId, academicTerm: termId, status: 'Ready for Student Review',
    scheduleVersion: 1, courses: [], workflowHistory: [{ action: 'Processed', scheduleVersion: 1 }],
  };
  const request = { _id: requestId, student: studentId, academicTerm: termId, coordinatorDecision: 'Approved', settlementStatus: 'Unsettled', courses: [] };
  let reads = 0;
  let requestUpdateCalls = 0;
  const failure = new Error('notification persistence failed');
  mock.method(StudentSchedule, 'findOne', () => query(reads++ === 0 ? schedule : { ...schedule, status: 'Draft' }));
  mock.method(Course, 'find', () => query([]));
  mock.method(CourseOffering, 'find', () => query([]));
  mock.method(StudentSchedule, 'updateOne', (_filter, _update, options) => {
    assert.equal(options.session, session);
    return Promise.resolve({ matchedCount: 1 });
  });
  mock.method(ExtraHoursRequest, 'updateOne', () => { requestUpdateCalls += 1; return Promise.resolve({ matchedCount: 1 }); });
  await assert.rejects(activateExtraHours(request, {
    session, settlementStatus: 'Settled', actor: { id: studentId, role: 'ADVISING_STUDENT' },
    notify: async ({ session: notificationSession }) => { assert.equal(notificationSession, session); throw failure; },
  }), failure);
  assert.equal(requestUpdateCalls, 0, 'the parent transaction must abort before settlement persistence continues');
});


test('extra-hours auto-reopen before any processing omits a version instead of inventing one', async () => {
  const studentId = new mongoose.Types.ObjectId();
  const termId = new mongoose.Types.ObjectId();
  const requestId = new mongoose.Types.ObjectId();
  const scheduleId = new mongoose.Types.ObjectId();
  const session = { transaction: true };
  const schedule = {
    _id: scheduleId, student: studentId, academicTerm: termId, status: 'Ready for Student Review',
    courses: [], workflowHistory: [{ action: 'Ready for Student Review', scheduleVersion: 1 }],
  };
  const request = { _id: requestId, student: studentId, academicTerm: termId, coordinatorDecision: 'Approved', settlementStatus: 'Unsettled', courses: [] };
  let reads = 0;
  let historyWrite;
  let notice;

  mock.method(StudentSchedule, 'findOne', () => query(reads++ === 0 ? schedule : { ...schedule, status: 'Draft' }));
  mock.method(Course, 'find', () => query([]));
  mock.method(CourseOffering, 'find', () => query([]));
  mock.method(StudentSchedule, 'updateOne', (_filter, update, options) => {
    historyWrite = { update, options };
    return Promise.resolve({ matchedCount: 1 });
  });
  mock.method(ExtraHoursRequest, 'updateOne', (_filter, _update, options) => {
    assert.equal(options.session, session);
    return Promise.resolve({ matchedCount: 1 });
  });
  mock.method(Student, 'findById', () => query({ workflowStatus: 'Processed', blockingStep: '' }));
  mock.method(Student, 'updateOne', (_filter, _update, options) => {
    assert.equal(options.session, session);
    return Promise.resolve({ matchedCount: 1 });
  });

  const result = await activateExtraHours(request, {
    session, settlementStatus: 'Deferred', actor: { id: studentId, role: 'ADVISING_STUDENT' },
    notify: async (payload) => { notice = payload; return { _id: new mongoose.Types.ObjectId() }; },
  });
  assert.equal(result.scheduleReopened, true);
  const event = historyWrite.update.$push.workflowHistory;
  assert.equal(event.byName, 'System');
  assert.equal(event.byRole, 'SYSTEM');
  assert.equal(event.byEmail, undefined);
  assert.equal(Object.hasOwn(event, 'scheduleVersion'), false);
  assert.equal(notice.details.scheduleVersion, null);
  assert.equal(notice.session, session);
});
