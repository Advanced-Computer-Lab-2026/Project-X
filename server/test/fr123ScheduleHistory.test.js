import assert from 'node:assert/strict';
import { after, afterEach, mock, test } from 'node:test';
import { randomBytes } from 'node:crypto';
import express from 'express';
import jwt from 'jsonwebtoken';
import mongoose from 'mongoose';
import Student from '../models/Student.js';
import StudentSchedule from '../models/StudentSchedule.js';
import AcademicTerm from '../models/AcademicTerm.js';
import AdvisingSlotChangeRequest from '../models/AdvisingSlotChangeRequest.js';
import AdvisingRequest from '../models/AdvisingRequest.js';
import ExtraHoursRequest from '../models/ExtraHoursRequest.js';
import User from '../models/User.js';
import { RevokedToken } from '../models/RevokedToken.js';
import historyRoutes from '../routes/advisingScheduleHistoryRoutes.js';
import { getGlobalScheduleHistory, getStudentScheduleHistory } from '../controllers/advisingScheduleHistoryController.js';
import { currentScheduleVersion, nextScheduleVersion, reopenedScheduleVersion, resolveWorkflowHistoryVersions } from '../services/scheduleVersion.js';
import { markReadyForReview, processSchedule, reopenSchedule } from '../services/advisingWorkflow.js';
import CourseRecord from '../models/CourseRecord.js';
import Course from '../models/Course.js';
import CourseOffering from '../models/CourseOffering.js';
import { ActivityEvent } from '../src/models/ActivityEvent.js';
import { Notification } from '../models/Notification.js';

const ORIGINAL_ENV = { secret: process.env.JWT_SECRET, expiry: process.env.JWT_EXPIRES_IN };
process.env.JWT_SECRET = randomBytes(32).toString('hex');
process.env.JWT_EXPIRES_IN = '1h';
after(() => {
  if (ORIGINAL_ENV.secret === undefined) delete process.env.JWT_SECRET; else process.env.JWT_SECRET = ORIGINAL_ENV.secret;
  if (ORIGINAL_ENV.expiry === undefined) delete process.env.JWT_EXPIRES_IN; else process.env.JWT_EXPIRES_IN = ORIGINAL_ENV.expiry;
});
afterEach(() => mock.restoreAll());

const oid = (n) => new mongoose.Types.ObjectId(n.toString(16).padStart(24, '0'));
const STUDENT_ID = oid(1), TERM_ID = oid(2), OFFERING_ID = oid(3), LECTURE_ID = oid(4), TUTORIAL_ID = oid(5);
const STAFF = { id: oid(6).toString(), fullName: 'Noura Hassan', email: 'noura.hassan@guc.edu.eg', role: 'ADVISOR' };
const studentRecord = { _id: STUDENT_ID, studentId: '64-12345', fullName: 'Mira Salim', type: 'Advising', workflowStatus: 'Ready for Student Review' };
const timetable = [
  { _id: LECTURE_ID, type: 'Lecture', meetingNumber: 1, group: '1', day: 'Sunday', period: 1, startTime: '08:30', endTime: '10:00', location: 'H1', capacity: 30, enrolledCount: 1 },
  { _id: TUTORIAL_ID, type: 'Tutorial', meetingNumber: 1, group: '1', day: 'Monday', period: 2, startTime: '10:15', endTime: '11:45', location: 'C7.01', capacity: 25, enrolledCount: 1 },
];
const assigned = (slot) => { const { _id, capacity, enrolledCount, ...rest } = slot; return { slotId: _id, ...rest }; };
const query = (value) => {
  const q = { select: () => q, populate: () => q, sort: () => q, skip: () => q, limit: () => q, session: () => q, lean: () => q,
    then: (resolve, reject) => Promise.resolve(value).then(resolve, reject) };
  return q;
};
const res = () => ({ statusCode: 200, status(code) { this.statusCode = code; return this; }, json(body) { this.body = body; return this; } });

function historyFixture({ status = 'Draft', scheduleVersion, history = [], failStudentUpdate = false,
  pendingSlotChangeCount = 0 } = {}) {
  const schedule = new StudentSchedule({
    _id: oid(10), student: STUDENT_ID, academicTerm: TERM_ID, status,
    complete: status !== 'Draft', validationIssues: [], scheduleVersion,
    workflowHistory: history,
    courses: [{ offeringId: OFFERING_ID, courseCode: 'CSEN501', courseName: 'Databases', creditHours: 4,
      slots: timetable.map(assigned) }],
  });
  schedule.save = async (options = {}) => {
    assert.ok(options.session, 'schedule and history writes must use the transaction session');
    await schedule.validate();
    return schedule;
  };
  const student = { _id: STUDENT_ID, type: 'Advising', active: true, accountStatus: 'ACTIVE', semester: 5, gpa: 2.5,
    standing: 'Good Academic Standing', major: 'CS', faculty: 'MET', workflowStatus: status };
  const events = [], notices = [];
  const extraHoursQueries = [], legacyExtraHoursQueries = [];
  let lock = Promise.resolve();
  mock.method(mongoose, 'startSession', async () => {
    const session = {
      async withTransaction(work) {
        let unlock;
        const previous = lock;
        lock = new Promise((resolve) => { unlock = resolve; });
        await previous;
        const snapshot = schedule.toObject();
        const eventCount = events.length, noticeCount = notices.length;
        try { return await work(session); }
        catch (error) {
          schedule.overwrite(snapshot); events.length = eventCount; notices.length = noticeCount;
          throw error;
        }
        finally { unlock(); }
      },
      async endSession() {},
    };
    return session;
  });
  mock.method(StudentSchedule, 'findById', () => query(schedule));
  mock.method(AdvisingSlotChangeRequest, 'find', (filter) => {
    assert.deepEqual(filter.schedule.$in.map(String), [String(schedule._id)]);
    assert.equal(filter.status, 'Pending');
    return query(Array.from({ length: pendingSlotChangeCount }, (_, index) => ({
      _id: oid(70 + index), schedule: schedule._id, student: STUDENT_ID, academicTerm: TERM_ID, status: 'Pending',
    })));
  });
  mock.method(ExtraHoursRequest, 'find', (filter) => { extraHoursQueries.push(filter); return query([]); });
  mock.method(AdvisingRequest, 'find', (filter) => { legacyExtraHoursQueries.push(filter); return query([]); });
  mock.method(Student, 'findById', () => query(student));
  mock.method(Student, 'findOne', filter => query(String(filter._id) === String(STUDENT_ID)
    && filter.type === 'Advising' && student.active && student.accountStatus === 'ACTIVE' ? student : null));
  mock.method(Student, 'updateOne', async (_filter, update, options) => {
    assert.ok(options.session);
    assert.equal(update.$inc.workflowRevision, 1);
    if (failStudentUpdate) throw new Error('Injected persistence failure');
    Object.assign(student, update.$set);
    return { acknowledged: true, matchedCount: 1 };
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
    let notice = notices.find(item => String(item.sourceEventId) === String(filter.sourceEventId)
      && String(item.recipientId) === String(filter.recipientId) && item.recipientModel === filter.recipientModel);
    if (!notice) { notice = { ...update.$setOnInsert, _id: new mongoose.Types.ObjectId() }; notices.push(notice); }
    return notice;
  });
  mock.method(AcademicTerm, 'findById', () => query({ _id: TERM_ID, name: 'Winter 2026', season: 'Winter' }));
  mock.method(CourseRecord, 'find', () => query([]));
  mock.method(Course, 'find', () => query([{ _id: oid(7), code: 'CSEN501', name: 'Databases', creditHours: 4, prerequisites: [], type: 'core', major: 'CS', offeringSeason: 'Winter', curriculumPlacements: [{ semester: 5, scope: 'Common' }] }]));
  mock.method(CourseOffering, 'find', () => query([{ _id: OFFERING_ID, course: oid(7), academicTerm: TERM_ID, status: 'Open', capacity: 60, enrolledCount: 1, eligibleMajors: [], eligibleCohorts: [], scheduleSlots: timetable }]));
  return { schedule, student, events, notices, extraHoursQueries, legacyExtraHoursQueries };
}

test('legacy workflow versions derive only from unambiguous process/reopen order', () => {
  const history = [
    { action: 'Ready for Student Review' }, { action: 'Processed' },
    { action: 'Reopened' }, { action: 'Ready for Student Review' }, { action: 'Processed' },
  ];
  assert.deepEqual(resolveWorkflowHistoryVersions(history).map((entry) => entry.scheduleVersion), [1, 1, 1, 2, 2]);
  assert.equal(resolveWorkflowHistoryVersions([{ action: 'Reopened' }])[0].scheduleVersion, null);
  assert.equal(currentScheduleVersion({ workflowHistory: history }), 2);
});

test('automatic pre-processing reopen displays Not yet processed and leaves first processing at version 1', () => {
  const history = [
    { action: 'Ready for Student Review', scheduleVersion: 1 },
    { action: 'Reopened', byName: 'System', byRole: 'SYSTEM', reason: 'Extra-hours activation' },
  ];
  assert.equal(reopenedScheduleVersion({ workflowHistory: history }), null);
  assert.equal(currentScheduleVersion({ workflowHistory: history }), 0);
  assert.equal(nextScheduleVersion({ workflowHistory: history }), 1);
  const afterFirstProcessing = [
    ...history,
    { action: 'Ready for Student Review' },
    { action: 'Processed' },
  ];
  assert.deepEqual(resolveWorkflowHistoryVersions(afterFirstProcessing).map((entry) => entry.scheduleVersion ?? null), [1, null, 1, 1]);
});

test('hydrating legacy workflow entries does not materialize a scheduleVersion field', () => {
  const schedule = StudentSchedule.hydrate({
    _id: oid(11), student: STUDENT_ID, academicTerm: TERM_ID, status: 'Draft',
    workflowHistory: [
      { action: 'Processed', at: new Date('2025-01-01T00:00:00Z') },
      { action: 'Reopened', at: new Date('2025-01-02T00:00:00Z') },
    ],
  });
  const before = schedule.toObject().workflowHistory;
  assert.deepEqual(resolveWorkflowHistoryVersions(schedule.workflowHistory).map((entry) => [entry.action, entry.scheduleVersion]), [
    ['Processed', 1], ['Reopened', 1],
  ]);
  assert.equal(currentScheduleVersion(schedule), 1);
  assert.equal(nextScheduleVersion(schedule), 2);
  assert.equal(reopenedScheduleVersion(schedule), 1);
  assert.ok(before.every((entry) => !Object.hasOwn(entry, 'scheduleVersion')));
  assert.ok(schedule.toObject().workflowHistory.every((entry) => !Object.hasOwn(entry, 'scheduleVersion')));
});

test('processing a Mongoose-hydrated legacy schedule advances from its derived version', async () => {
  const legacyHistory = [
    { action: 'Processed', at: new Date('2025-01-01T00:00:00Z'), byName: 'Legacy Staff' },
    { action: 'Reopened', at: new Date('2025-01-02T00:00:00Z'), byName: 'Legacy Staff' },
  ];
  const { schedule } = historyFixture({ history: legacyHistory });
  assert.equal(currentScheduleVersion(schedule), 1);
  await markReadyForReview(schedule._id, STAFF);
  assert.equal(schedule.workflowHistory.at(-1).scheduleVersion, 2);
  await processSchedule(schedule._id, STAFF);
  assert.equal(schedule.scheduleVersion, 2);
  assert.deepEqual(schedule.workflowHistory.map((entry) => [entry.action, entry.scheduleVersion ?? null]), [
    ['Processed', null], ['Reopened', null],
    ['Ready for Student Review', 2], ['Processed', 2],
  ]);
});

test('FR-123 process → reopen → process records versions 1 → 1 → 2', async () => {
  const { schedule, events, notices, extraHoursQueries, legacyExtraHoursQueries } = historyFixture();
  await markReadyForReview(schedule._id, STAFF);
  await processSchedule(schedule._id, STAFF);
  await reopenSchedule(schedule._id, STAFF, 'Approved timetable change');
  await markReadyForReview(schedule._id, STAFF);
  await processSchedule(schedule._id, STAFF);
  assert.deepEqual(schedule.workflowHistory.map((entry) => [entry.action, entry.scheduleVersion]), [
    ['Ready for Student Review', 1], ['Processed', 1], ['Reopened', 1],
    ['Ready for Student Review', 2], ['Processed', 2],
  ]);
  assert.equal(schedule.scheduleVersion, 2);
  assert.equal(extraHoursQueries.length, 4);
  assert.equal(legacyExtraHoursQueries.length, 4);
  assert.ok(extraHoursQueries.every((filter) => (filter.student.$in || [filter.student]).map(String).includes(String(STUDENT_ID))
    && String(filter.academicTerm) === String(TERM_ID)));
  assert.ok(legacyExtraHoursQueries.every((filter) => (filter.student.$in || [filter.student]).map(String).includes(String(STUDENT_ID))
    && String(filter.academicTerm) === String(TERM_ID)));
  assert.deepEqual(events.map(event => event.action), [
    'ADVISING_SCHEDULE_READY_FOR_REVIEW', 'ADVISING_SCHEDULE_PROCESSED',
    'ADVISING_SCHEDULE_REOPENED', 'ADVISING_SCHEDULE_READY_FOR_REVIEW',
    'ADVISING_SCHEDULE_PROCESSED',
  ]);
  assert.equal(notices.length, 5);
});

test('FR-123 failed persistence rolls back status, version, and newly appended history', async () => {
  const { schedule } = historyFixture({ status: 'Ready for Student Review', failStudentUpdate: true });
  await assert.rejects(processSchedule(schedule._id, STAFF), /Injected persistence failure/);
  assert.equal(schedule.status, 'Ready for Student Review');
  assert.equal(schedule.scheduleVersion, undefined);
  assert.deepEqual(schedule.workflowHistory, []);
});

test('unsuccessful processing and reopening do not create events or advance the version', async () => {
  const draft = historyFixture({ status: 'Draft' });
  await assert.rejects(processSchedule(draft.schedule._id, STAFF), (error) => error.status === 409);
  assert.equal(draft.schedule.scheduleVersion, undefined);
  assert.equal(draft.schedule.workflowHistory.length, 0);

  const ready = historyFixture({ status: 'Ready for Student Review' });
  await assert.rejects(reopenSchedule(ready.schedule._id, STAFF, 'Not processed yet'), (error) => error.status === 409);
  assert.equal(ready.schedule.scheduleVersion, undefined);
  assert.equal(ready.schedule.workflowHistory.length, 0);
});

test('processing is blocked while a slot-change request is Pending', async () => {
  const { schedule } = historyFixture({ status: 'Ready for Student Review', pendingSlotChangeCount: 1 });
  await assert.rejects(processSchedule(schedule._id, STAFF), (error) => (
    error.status === 409 && /slot-change request is still pending/.test(error.message)
  ));
  assert.equal(schedule.status, 'Ready for Student Review');
  assert.equal(schedule.scheduleVersion, undefined);
  assert.deepEqual(schedule.workflowHistory, []);
});

test('concurrent processing produces one committed version and rejects the duplicate transition', async () => {
  const { schedule } = historyFixture({ status: 'Ready for Student Review' });
  const results = await Promise.allSettled([processSchedule(schedule._id, STAFF), processSchedule(schedule._id, STAFF)]);
  assert.equal(results.filter((result) => result.status === 'fulfilled').length, 1);
  assert.equal(results.filter((result) => result.status === 'rejected').length, 1);
  assert.equal(schedule.scheduleVersion, 1);
  assert.deepEqual(schedule.workflowHistory.map((entry) => [entry.action, entry.scheduleVersion]), [['Processed', 1]]);
});

test('concurrent reopening records the current version once and does not advance it', async () => {
  const { schedule } = historyFixture({ status: 'Processed', scheduleVersion: 1,
    history: [{ action: 'Processed', scheduleVersion: 1, at: new Date(), ...STAFF }] });
  const results = await Promise.allSettled([reopenSchedule(schedule._id, STAFF, 'Change requested'), reopenSchedule(schedule._id, STAFF, 'Change requested')]);
  assert.equal(results.filter((result) => result.status === 'fulfilled').length, 1);
  assert.equal(results.filter((result) => result.status === 'rejected').length, 1);
  assert.equal(schedule.scheduleVersion, 1);
  assert.deepEqual(schedule.workflowHistory.map((entry) => [entry.action, entry.scheduleVersion]), [['Processed', 1], ['Reopened', 1]]);
});

test('selected-student endpoint returns required fields and does not rewrite legacy history', async () => {
  const legacyHistory = [
    { _id: oid(20), action: 'Ready for Student Review', at: new Date('2026-01-01T10:00:00Z'), byName: 'Staff One', byEmail: 'one@guc.edu.eg', byRole: 'COORDINATOR' },
    { _id: oid(21), action: 'Processed', at: new Date('2026-01-02T10:00:00Z'), byName: 'Staff One', byEmail: 'one@guc.edu.eg', byRole: 'COORDINATOR' },
    { _id: oid(22), action: 'Reopened', reason: 'Please revise', at: new Date('2026-01-03T10:00:00Z'), byName: 'Staff Two', byEmail: 'two@guc.edu.eg', byRole: 'ADMINISTRATOR' },
  ];
  mock.method(Student, 'findOne', () => query(studentRecord));
  mock.method(StudentSchedule, 'find', () => query([{ _id: oid(10), academicTerm: { name: 'Winter 2026' }, workflowHistory: legacyHistory }]));
  const response = res();
  await getStudentScheduleHistory({ params: { studentId: String(STUDENT_ID) }, query: {} }, response, (error) => { throw error; });
  assert.equal(response.statusCode, 200);
  assert.deepEqual(response.body.entries.map((entry) => [entry.studentId, entry.action, entry.scheduleVersion]), [
    ['64-12345', 'Reopened', 1], ['64-12345', 'Processed', 1],
  ]);
  assert.equal(response.body.entries[0].staffFullName, 'Staff Two');
  assert.equal(response.body.entries[0].staffEmail, 'two@guc.edu.eg');
  assert.equal(response.body.entries[0].staffRole, 'ADMINISTRATOR');
  assert.equal(response.body.entries[0].reason, 'Please revise');
  assert.equal(response.body.entries[1].reason, null);
  assert.equal(legacyHistory[1].scheduleVersion, undefined, 'legacy records remain unchanged');
});

test('system automatic reopening has explicit display labels in selected-student and global history', async () => {
  const timestamp = new Date('2026-11-27T09:15:00.000Z');
  const ready = { _id: oid(24), action: 'Ready for Student Review', at: new Date('2026-11-27T09:00:00Z') };
  const systemReopen = { _id: oid(25), action: 'Reopened', at: timestamp, reason: 'Extra-hours courses were activated.', byName: 'System', byRole: 'SYSTEM' };
  const history = [ready, systemReopen];
  const schedule = { _id: oid(10), academicTerm: { name: 'Winter 2026' }, workflowHistory: history };
  mock.method(Student, 'findOne', () => query(studentRecord));
  mock.method(StudentSchedule, 'find', () => query([schedule]));
  let response = res();
  await getStudentScheduleHistory({ params: { studentId: '64-12345' }, query: {} }, response, (error) => { throw error; });
  const selected = response.body.entries[0];
  assert.equal(selected.scheduleVersion, null);
  assert.equal(selected.scheduleVersionLabel, 'Not yet processed');
  assert.equal(selected.staffFullName, 'System');
  assert.equal(selected.staffEmail, null);
  assert.equal(selected.staffEmailStatus, 'NOT_APPLICABLE');
  assert.equal(selected.staffRole, 'System');
  assert.equal(new Date(selected.at).getTime(), timestamp.getTime());
  assert.equal(selected.reason, 'Extra-hours courses were activated.');

  mock.method(StudentSchedule, 'aggregate', async () => [{ entries: [{
    studentId: '64-12345', scheduleId: oid(10), academicTerm: TERM_ID,
    entry: systemReopen, fullHistory: history,
  }], total: [{ value: 1 }] }]);
  mock.method(AcademicTerm, 'find', () => query([{ _id: TERM_ID, name: 'Winter 2026' }]));
  response = res();
  await getGlobalScheduleHistory({ query: {} }, response, (error) => { throw error; });
  const global = response.body.entries[0];
  assert.equal(global.scheduleVersionLabel, 'Not yet processed');
  assert.equal(global.staffEmail, null);
  assert.equal(global.staffEmailStatus, 'NOT_APPLICABLE');
  assert.equal(global.staffRole, 'System');
});

test('ambiguous legacy entries display null version and invalid pagination fails before reads', async () => {
  mock.method(Student, 'findOne', () => query(studentRecord));
  mock.method(StudentSchedule, 'find', () => query([{ _id: oid(10), workflowHistory: [{ _id: oid(23), action: 'Reopened', at: new Date() }] }]));
  const response = res();
  await getStudentScheduleHistory({ params: { studentId: String(STUDENT_ID) }, query: {} }, response, (error) => { throw error; });
  assert.equal(response.body.entries[0].scheduleVersion, null);
  const invalid = res();
  await getStudentScheduleHistory({ params: { studentId: String(STUDENT_ID) }, query: { pageSize: '101' } }, invalid, (error) => { throw error; });
  assert.equal(invalid.statusCode, 400);
});

test('global endpoint paginates, limits the pipeline to advising students, and returns history fields', async () => {
  const event = { _id: oid(30), action: 'Processed', at: new Date('2026-02-03T12:00:00Z'), byName: 'Staff One', byEmail: 'one@guc.edu.eg', byRole: 'COORDINATOR' };
  let pipeline;
  mock.method(StudentSchedule, 'aggregate', async (value) => {
    pipeline = value;
    return [{ entries: [{ studentId: '64-12345', scheduleId: oid(10), academicTerm: TERM_ID, entry: event,
      fullHistory: [{ action: 'Ready for Student Review' }, event] }], total: [{ value: 26 }] }];
  });
  mock.method(AcademicTerm, 'find', () => query([{ _id: TERM_ID, name: 'Winter 2026' }]));
  const response = res();
  await getGlobalScheduleHistory({ query: { page: '2', pageSize: '25' } }, response, (error) => { throw error; });
  assert.equal(response.body.page, 2);
  assert.equal(response.body.total, 26);
  assert.equal(response.body.hasMore, false);
  assert.equal(response.body.entries[0].scheduleVersion, 1);
  assert.equal(response.body.entries[0].academicTerm, 'Winter 2026');
  assert.equal(response.body.entries[0].staffEmail, 'one@guc.edu.eg');
  assert.ok(pipeline.some((stage) => stage.$match?.['studentRecord.type'] === 'Advising'));
  assert.ok(pipeline.some((stage) => stage.$facet?.entries?.some((item) => item.$skip === 25)));
});

test('selected-student history combines FR-124/125 filters before pagination and searches saved staff snapshots', async () => {
  const rows = [{ _id: oid(10), academicTerm: { name: 'Winter 2026' }, workflowHistory: [
    { _id: oid(31), action: 'Processed', at: new Date('2026-04-24T20:59:59.999Z'), byName: 'Old Staff Name', byEmail: 'old.staff@guc.edu.eg', byRole: 'COORDINATOR' },
    { _id: oid(32), action: 'Reopened', at: new Date('2026-04-24T19:00:00.000Z'), byName: 'Other Staff', byEmail: 'other@guc.edu.eg', byRole: 'ADMINISTRATOR' },
    { _id: oid(33), action: 'Processed', at: new Date('2026-04-24T21:00:00.000Z'), byName: 'Old Staff Name', byEmail: 'old.staff@guc.edu.eg', byRole: 'COORDINATOR' },
  ] }];
  mock.method(Student, 'findOne', (filter) => {
    assert.deepEqual(filter, { studentId: '64-12345', type: 'Advising' });
    return query(studentRecord);
  });
  mock.method(StudentSchedule, 'find', (filter) => {
    assert.equal(String(filter.student), String(STUDENT_ID));
    return query(rows);
  });
  const response = res();
  await getStudentScheduleHistory({ params: { studentId: '64-12345' }, query: {
    page: '1', pageSize: '1', action: 'Processed', startDate: '2026-04-24', endDate: '2026-04-24', search: ' OLD.STAFF@GUC.EDU.EG ',
  } }, response, (error) => { throw error; });
  assert.equal(response.statusCode, 200);
  assert.equal(response.body.total, 1);
  assert.equal(response.body.entries.length, 1);
  assert.equal(response.body.entries[0].staffFullName, 'Old Staff Name');
  assert.equal(response.body.entries[0].staffEmail, 'old.staff@guc.edu.eg');
  assert.equal(response.body.entries[0].at.toISOString(), '2026-04-24T20:59:59.999Z');
});

test('global history applies combined action, Cairo dates, and snapshot search before its pagination facet', async () => {
  let pipeline;
  mock.method(StudentSchedule, 'aggregate', async (value) => {
    pipeline = value;
    return [{ entries: [], total: [] }];
  });
  const response = res();
  await getGlobalScheduleHistory({ query: {
    page: '2', pageSize: '10', action: 'Reopened', startDate: '2026-04-24', endDate: '2026-04-24', search: '  64-00123  ',
  } }, response, (error) => { throw error; });
  assert.equal(response.statusCode, 200);
  const eventMatchIndex = pipeline.findIndex((stage) => stage.$match?.['workflowHistory.action'] === 'Reopened');
  const facetIndex = pipeline.findIndex((stage) => stage.$facet);
  assert.ok(eventMatchIndex > pipeline.findIndex((stage) => stage.$unwind?.path === '$workflowHistory'));
  assert.ok(eventMatchIndex < facetIndex, 'all filters must be applied before the pagination/count facet');
  const match = pipeline[eventMatchIndex].$match;
  assert.deepEqual(match['workflowHistory.at'], {
    $gte: new Date('2026-04-23T22:00:00.000Z'), $lt: new Date('2026-04-24T21:00:00.000Z'),
  });
  assert.equal(match.$or[0]['studentRecord.studentId'].$regex, '64-00123');
  assert.equal(pipeline[facetIndex].$facet.entries[0].$skip, 10);
  assert.equal(response.body.total, 0);
  assert.equal(response.body.hasMore, false);
});

test('invalid schedule history date filters return a helpful 400 before reading history', async () => {
  mock.method(StudentSchedule, 'aggregate', () => { throw new Error('History must not be read for an invalid filter'); });
  const response = res();
  await getGlobalScheduleHistory({ query: { startDate: '2026-05-02', endDate: '2026-05-01' } }, response, (error) => { throw error; });
  assert.equal(response.statusCode, 400);
  assert.equal(response.body.error.code, 'INVALID_HISTORY_FILTER');
  assert.match(response.body.error.message, /on or before/);
});

const USER_ID = oid(40).toString();
const tokenFor = (role) => jwt.sign({ id: USER_ID, role, authVersion: 0 }, process.env.JWT_SECRET, { expiresIn: '1h' });

test('history routes require Coordinator or Administrator and deny Advisor and student roles', async () => {
  mock.method(RevokedToken, 'exists', async () => null);
  mock.method(User, 'findById', (id) => ({ select: async () => ({ _id: id, fullName: 'Staff', email: 'staff@guc.edu.eg', role: id === USER_ID ? currentRole : 'COORDINATOR', accountStatus: 'ACTIVE', authVersion: 0 }) }));
  mock.method(Student, 'findById', (id) => ({ select: async () => ({ _id: id, fullName: 'Student', email: 'student@student.guc.edu.eg', role: currentRole, accountStatus: 'ACTIVE', authVersion: 0 }) }));
  let currentRole = 'COORDINATOR';
  const app = express(); app.use('/api/advising-schedule-history', historyRoutes);
  const server = await new Promise((resolve) => { const instance = app.listen(0, '127.0.0.1', () => resolve(instance)); });
  try {
    for (const role of ['COORDINATOR', 'ADMINISTRATOR']) {
      currentRole = role;
      const response = await fetch(`http://127.0.0.1:${server.address().port}/api/advising-schedule-history?pageSize=bad`, { headers: { Authorization: `Bearer ${tokenFor(role)}` } });
      assert.equal(response.status, 400, `${role} passes authorization and reaches pagination validation`);
    }
    for (const role of ['ADVISOR', 'ADVISING_STUDENT', 'NORMAL_STUDENT']) {
      currentRole = role;
      const response = await fetch(`http://127.0.0.1:${server.address().port}/api/advising-schedule-history`, { headers: { Authorization: `Bearer ${tokenFor(role)}` } });
      assert.equal(response.status, 403, `${role} is denied`);
    }
    const unauthenticated = await fetch(`http://127.0.0.1:${server.address().port}/api/advising-schedule-history`);
    assert.equal(unauthenticated.status, 401);
  } finally {
    server.closeAllConnections();
    await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  }
});
