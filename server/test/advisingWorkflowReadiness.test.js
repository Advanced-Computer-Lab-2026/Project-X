import { test, afterEach, mock } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import AcademicTerm from '../models/AcademicTerm.js';
import AdvisingRequest from '../models/AdvisingRequest.js';
import AdvisingSlotChangeRequest from '../models/AdvisingSlotChangeRequest.js';
import Course from '../models/Course.js';
import CourseOffering from '../models/CourseOffering.js';
import CourseRecord from '../models/CourseRecord.js';
import ExtraHoursRequest from '../models/ExtraHoursRequest.js';
import Student from '../models/Student.js';
import StudentSchedule from '../models/StudentSchedule.js';
import { assessScheduleReadiness, deriveTermWorkflowReadiness } from '../services/advisingWorkflowReadiness.js';
import { buildCoordinatorPendingWork } from '../services/coordinatorPendingWork.js';
import { advanceAdvisingWorkflowRevision } from '../services/advisingWorkflowRevision.js';

afterEach(() => mock.restoreAll());

const oid = (n) => new mongoose.Types.ObjectId(n.toString(16).padStart(24, '0'));
const student = { _id: oid(1), studentId: '65-00123', type: 'Advising', major: 'CS', semester: 5, gpa: 2.4, workflowStatus: 'Pending Approval' };
const schedule = (overrides = {}) => ({
  _id: oid(2), student: student._id, academicTerm: oid(3), status: 'Ready for Student Review', complete: true,
  courses: [{ offeringId: oid(11), courseCode: 'CSEN501', creditHours: 4, slots: [
    { slotId: oid(12), type: 'Lecture', meetingNumber: 1, day: 'Sunday', location: 'H1', startTime: '08:30', endTime: '10:00' },
    { slotId: oid(13), type: 'Tutorial', meetingNumber: 1, day: 'Monday', location: 'C7.01', startTime: '10:15', endTime: '11:45' },
  ] }],
  ...overrides,
});
const context = (overrides = {}) => ({
  allowedHours: 30,
  approvedExtraHours: 0,
  validationIssues: [],
  latestAttempts: new Map(),
  passed: new Set(),
  courseByCode: new Map([['CSEN501', { _id: oid(14), code: 'CSEN501', name: 'Databases', creditHours: 4, type: 'core', major: 'CS', offeringSeason: 'Winter', prerequisites: [], curriculumPlacements: [{ semester: 5, scope: 'Common' }] }]]),
  offeringByCourseId: new Map([[String(oid(14)), { _id: oid(11), course: oid(14), status: 'Open', scheduleSlots: [
    { _id: oid(12), type: 'Lecture', meetingNumber: 1, day: 'Sunday', location: 'H1', startTime: '08:30', endTime: '10:00', capacity: 30, enrolledCount: 1 },
    { _id: oid(13), type: 'Tutorial', meetingNumber: 1, day: 'Monday', location: 'C7.01', startTime: '10:15', endTime: '11:45', capacity: 30, enrolledCount: 1 },
  ] }]]),
  ...overrides,
});

test('Ready to Process is derived from the same valid complete schedule snapshot used by processing', () => {
  const result = assessScheduleReadiness({ student, schedule: schedule(), context: context() });
  assert.equal(result.workflowStatus, 'Ready to Process');
  assert.equal(result.canProcess, true);
  assert.deepEqual(result.blockingReasons, []);
  const [dashboardRow] = buildCoordinatorPendingWork({
    students: [student], schedules: [schedule()],
    readinessByStudent: new Map([[String(student._id), result]]),
  });
  assert.equal(dashboardRow.workflowStatus, result.workflowStatus);
  assert.deepEqual(dashboardRow.blockingReasons, result.blockingReasons);
});

test('workflow revision fence requires a transaction and atomically increments legacy students', async () => {
  await assert.rejects(advanceAdvisingWorkflowRevision(student._id, null), /requires a transaction session/);
  const session = { transaction: true };
  let captured;
  mock.method(Student, 'updateOne', async (filter, update, options) => {
    captured = { filter, update, options };
    return { acknowledged: true, matchedCount: 1 };
  });
  await advanceAdvisingWorkflowRevision(student._id, session, { workflowStatus: 'Processed' });
  assert.deepEqual(captured.filter, { _id: student._id });
  assert.deepEqual(captured.update, { $inc: { workflowRevision: 1 }, $set: { workflowStatus: 'Processed' } });
  assert.equal(captured.options.session, session);
  // MongoDB's $inc initializes a missing numeric field, so students predating the field remain supported.
});

test('stored student workflow labels do not create blockers without authoritative request records', () => {
  for (const workflowStatus of ['Pending Approval', 'Awaiting Payment Choice', 'Ready to Process']) {
    const result = assessScheduleReadiness({ student: { ...student, workflowStatus }, schedule: schedule(), context: context() });
    assert.equal(result.workflowStatus, 'Ready to Process');
    assert.equal(result.canProcess, true);
  }
});

test('Draft, incomplete, and invalid schedules are not processable', () => {
  for (const [changed, validationIssues] of [
    [{ status: 'Draft' }, []],
    [{ complete: false }, []],
    [{}, [{ message: 'Offering is closed.' }]],
  ]) {
    const result = assessScheduleReadiness({ student, schedule: schedule(changed), context: context({ validationIssues }) });
    assert.notEqual(result.workflowStatus, 'Ready to Process');
    assert.equal(result.canProcess, false);
  }
});

test('a pending slot change is a process blocker and remains visible with other blockers', () => {
  const current = schedule();
  const result = assessScheduleReadiness({
    student, schedule: current, context: context({ validationIssues: [{ message: 'Offering is closed.' }] }),
    slotChanges: [{ _id: oid(4), student: student._id, schedule: current._id, academicTerm: current.academicTerm, status: 'Pending' }],
  });
  assert.equal(result.workflowStatus, 'Change Request Pending');
  assert.equal(result.canProcess, false);
  assert.equal(result.pendingSlotChangeCount, 1);
  assert.ok(result.blockingReasons.length >= 2, 'the primary status does not hide validation blockers');
});

test('a slot-change record linked to this schedule but carrying another term or student blocks safely', () => {
  const current = schedule();
  const malformed = [
    { _id: oid(40), student: oid(41), schedule: current._id, academicTerm: current.academicTerm, status: 'Pending' },
    { _id: oid(42), student: current.student, schedule: current._id, academicTerm: oid(43), status: 'Pending' },
  ];
  const result = assessScheduleReadiness({ student, schedule: current, context: context(), slotChanges: malformed });
  assert.equal(result.canProcess, false);
  assert.equal(result.inconsistentSlotChangeCount, 2);
  assert.equal(result.pendingSlotChangeCount, 0);
  assert.ok(result.blockingReasons.some((reason) => /inconsistent student or term references/.test(reason)));
});

test('a pending mandatory-course removal blocks only when it concerns a currently missing mandatory course', () => {
  const current = schedule({ courses: [] });
  const latestAttempts = new Map([['CSEN101', { courseCode: 'CSEN101', status: 'failed', removalApproved: false }]]);
  const matching = { _id: oid(5), student: student._id, academicTerm: current.academicTerm, requestType: 'Mandatory Course Removal', status: 'Pending', courseCode: 'CSEN101' };
  const result = assessScheduleReadiness({
    student, schedule: current, context: context({ latestAttempts, records: [latestAttempts.get('CSEN101')] }), advisingRequests: [matching],
  });
  assert.equal(result.workflowStatus, 'Pending Approval');
  assert.equal(result.canProcess, false);
  assert.deepEqual(result.requiredApprovalIds, [String(matching._id)]);

  const unrelated = assessScheduleReadiness({
    student, schedule: current, context: context({ latestAttempts, records: [latestAttempts.get('CSEN101')] }),
    advisingRequests: [{ ...matching, _id: oid(6), courseCode: 'CSEN102' }],
  });
  assert.equal(unrelated.requiredApprovalCount, 0);
});

test('required extra-hours approval and payment choice block; a confirmed deferral is resolved', () => {
  const requestId = oid(7);
  const current = schedule({ courses: [{ ...schedule().courses[0], extraHoursRequest: requestId }] });
  const request = { _id: requestId, student: student._id, academicTerm: current.academicTerm, requestedHours: 4, courses: [{ courseCode: 'CSEN501' }] };

  const pending = assessScheduleReadiness({ student, schedule: current, context: context(), extraHoursRequests: [{ ...request, coordinatorDecision: 'Pending' }] });
  assert.equal(pending.workflowStatus, 'Pending Approval');
  assert.equal(pending.canProcess, false);

  const unsettled = assessScheduleReadiness({ student, schedule: current, context: context(), extraHoursRequests: [{ ...request, coordinatorDecision: 'Approved', settlementStatus: 'Unsettled' }] });
  assert.equal(unsettled.workflowStatus, 'Awaiting Payment Choice');
  assert.equal(unsettled.canProcess, false);

  const deferred = assessScheduleReadiness({ student, schedule: current, context: context(), extraHoursRequests: [{ ...request, coordinatorDecision: 'Approved', settlementStatus: 'Deferred' }] });
  assert.equal(deferred.workflowStatus, 'Ready to Process');
  assert.equal(deferred.canProcess, true);
  assert.equal(deferred.deferredExtraHours.length, 1);
});

test('unrelated requests do not block a schedule that does not depend on them', () => {
  const current = schedule();
  const result = assessScheduleReadiness({
    student, schedule: current, context: context(),
    advisingRequests: [{ _id: oid(8), requestType: 'Graduation Plan', status: 'Pending' }],
    extraHoursRequests: [{ _id: oid(9), coordinatorDecision: 'Pending', courses: [{ courseCode: 'MATH101' }] }],
  });
  assert.equal(result.workflowStatus, 'Ready to Process');
  assert.equal(result.canProcess, true);
});

test('term workflow queries scope every authoritative request source to the selected term', async () => {
  const termId = oid(10), seen = {};
  const query = (value) => {
    const q = { select: () => q, lean: () => q, session: () => q, then: (resolve, reject) => Promise.resolve(value).then(resolve, reject) };
    return q;
  };
  mock.method(StudentSchedule, 'find', (filter) => { seen.schedules = filter; return query([]); });
  mock.method(AdvisingRequest, 'find', (filter) => { seen.advising = filter; return query([]); });
  mock.method(ExtraHoursRequest, 'find', (filter) => { seen.extraHours = filter; return query([]); });
  mock.method(AdvisingSlotChangeRequest, 'find', () => { throw new Error('slot changes are not queried without a review-ready schedule'); });
  mock.method(Student, 'findById', () => query(student));
  mock.method(AcademicTerm, 'findById', () => query(null));
  mock.method(CourseRecord, 'find', () => query([]));
  mock.method(Course, 'find', () => query([]));
  mock.method(CourseOffering, 'find', () => query([]));

  await deriveTermWorkflowReadiness({ students: [student], academicTermId: termId });
  for (const filter of Object.values(seen)) assert.equal(String(filter.academicTerm), String(termId));
});

test('term workflow associates slot changes by schedule ID and exposes inconsistent references instead of hiding them', async () => {
  const termId = oid(10);
  const query = (value) => {
    const q = { select: () => q, lean: () => q, session: () => q,
      then: (resolve, reject) => Promise.resolve(value).then(resolve, reject) };
    return q;
  };
  const current = schedule();
  mock.method(StudentSchedule, 'find', () => query([current]));
  mock.method(AdvisingRequest, 'find', () => query([]));
  mock.method(ExtraHoursRequest, 'find', () => query([]));
  mock.method(AdvisingSlotChangeRequest, 'find', (filter) => {
    assert.deepEqual(filter, { schedule: { $in: [current._id] }, status: 'Pending' });
    return query([{ _id: oid(44), schedule: current._id, student: oid(45), academicTerm: termId, status: 'Pending' }]);
  });
  mock.method(AcademicTerm, 'findById', () => query({ _id: termId, name: 'Winter 2026', season: 'Winter' }));
  mock.method(CourseRecord, 'find', () => query([]));
  mock.method(Course, 'find', () => query([{ _id: oid(14), code: 'CSEN501', name: 'Databases', creditHours: 4, type: 'core', major: 'CS', offeringSeason: 'Winter', prerequisites: [], curriculumPlacements: [{ semester: 5, scope: 'Common' }] }]));
  mock.method(CourseOffering, 'find', () => query([...context().offeringByCourseId.values()]));
  const [result] = [...(await deriveTermWorkflowReadiness({ students: [student], academicTermId: termId })).values()];
  assert.equal(result.canProcess, false);
  assert.equal(result.inconsistentSlotChangeCount, 1);
  assert.match(result.blockingStep, /inconsistent student or term references/);
});

test('preloaded term-scoped slot changes do not hide a schedule-linked record with mismatched references', async () => {
  const termId = oid(10);
  const query = (value) => {
    const q = { select: () => q, lean: () => q, session: () => q,
      then: (resolve, reject) => Promise.resolve(value).then(resolve, reject) };
    return q;
  };
  const current = schedule();
  mock.method(AdvisingSlotChangeRequest, 'find', (filter) => {
    assert.deepEqual(filter, { schedule: { $in: [current._id] }, status: 'Pending' });
    return query([{ _id: oid(46), schedule: current._id, student: student._id, academicTerm: oid(47), status: 'Pending' }]);
  });
  mock.method(AcademicTerm, 'findById', () => query({ _id: termId, name: 'Winter 2026', season: 'Winter' }));
  mock.method(CourseRecord, 'find', () => query([]));
  mock.method(Course, 'find', () => query([{ _id: oid(14), code: 'CSEN501', name: 'Databases', creditHours: 4, type: 'core', major: 'CS', offeringSeason: 'Winter', prerequisites: [], curriculumPlacements: [{ semester: 5, scope: 'Common' }] }]));
  mock.method(CourseOffering, 'find', () => query([...context().offeringByCourseId.values()]));
  const results = await deriveTermWorkflowReadiness({
    students: [student], academicTermId: termId, schedules: [current], slotChanges: [], advisingRequests: [], extraHoursRequests: [],
  });
  const result = results.get(String(student._id));
  assert.equal(result.workflowStatus, 'Change Request Pending');
  assert.equal(result.canProcess, false);
  assert.equal(result.inconsistentSlotChangeCount, 1);
  assert.match(result.blockingStep, /inconsistent student or term references/);
});
