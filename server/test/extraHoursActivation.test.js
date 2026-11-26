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
