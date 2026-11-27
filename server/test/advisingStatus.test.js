// Req 59 / FR6 / FR50-52 / FR81-82: the advising workflow status is calculated per academic term,
// including Change Request Pending (from slot-change records) and Reopened (from the schedule history).
import { test, afterEach, mock } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import Student from '../models/Student.js';
import AcademicTerm from '../models/AcademicTerm.js';
import StudentSchedule from '../models/StudentSchedule.js';
import AdvisingSlotChangeRequest from '../models/AdvisingSlotChangeRequest.js';
import AdvisingRequest from '../models/AdvisingRequest.js';
import ExtraHoursRequest from '../models/ExtraHoursRequest.js';
import CourseRecord from '../models/CourseRecord.js';
import Course from '../models/Course.js';
import CourseOffering from '../models/CourseOffering.js';
import { deriveStudentWorkflow, deriveTermWorkflows, wasReopened } from '../services/advisingStatus.js';
import { getAdvisingStudents } from '../controllers/advisingStudentController.js';

afterEach(() => mock.restoreAll());

const oid = (n) => new mongoose.Types.ObjectId(n.toString(16).padStart(24, '0'));
const WINTER = oid(1);
const SUMMER = oid(2);
const query = (value) => {
  const q = { select: () => q, populate: () => q, sort: () => q, lean: () => q, session: () => q, then: (ok, ko) => Promise.resolve(value).then(ok, ko) };
  return q;
};
const student = (n, workflowStatus = 'Draft', extra = {}) => ({ _id: oid(100 + n), studentId: `65-0000${n}`, fullName: `Student ${n}`, type: 'Advising', workflowStatus, blockingStep: '', updatedAt: new Date('2026-10-01T10:00:00Z'), ...extra });
let nextScheduleId = 200;
const schedule = (owner, term, status, extra = {}) => ({
  _id: oid(nextScheduleId++), student: owner._id, academicTerm: term, status,
  courses: [{ courseCode: 'CSEN501' }], validationIssues: [], workflowHistory: [], updatedAt: new Date('2026-11-10T10:00:00Z'), ...extra,
});

// ---------------------------------------------------------------- pure derivation
test('no schedule gives Not Started, even when the stored copy says Reopened', () => {
  const result = deriveStudentWorkflow(student(1, 'Reopened'), null);
  assert.equal(result.workflowStatus, 'Not Started');
  assert.equal(result.blockingStep, 'Create the advising draft schedule');
});

test('a Draft follows its own courses and issues', () => {
  const s = student(1);
  assert.equal(deriveStudentWorkflow(s, schedule(s, WINTER, 'Draft', { courses: [] })).blockingStep, 'Select courses for the draft');
  assert.equal(deriveStudentWorkflow(s, schedule(s, WINTER, 'Draft', { validationIssues: ['a', 'b'] })).blockingStep, 'Resolve 2 validation issues');
  assert.equal(deriveStudentWorkflow(s, schedule(s, WINTER, 'Draft')).blockingStep, 'Mark the schedule ready for student review');
});

test('Ready and Processed come from the schedule', () => {
  const s = student(1);
  assert.equal(deriveStudentWorkflow(s, schedule(s, WINTER, 'Ready for Student Review')).workflowStatus, 'Ready for Student Review');
  assert.deepEqual(deriveStudentWorkflow(s, schedule(s, WINTER, 'Processed')).blockingStep, '');
});

test('FR82: a Draft whose last action is Reopened shows Reopened with the draft blocking step', () => {
  const s = student(1, 'Processed');
  const reopened = schedule(s, WINTER, 'Draft', { validationIssues: ['x'], workflowHistory: [{ action: 'Ready for Student Review' }, { action: 'Processed' }, { action: 'Reopened' }] });
  assert.equal(wasReopened(reopened), true);
  assert.deepEqual(
    { ...deriveStudentWorkflow(s, reopened), updatedAt: undefined },
    { workflowStatus: 'Reopened', blockingStep: 'Resolve 1 validation issue', updatedAt: undefined },
  );
});

test('FR82: Reopened ends once the schedule is marked ready again', () => {
  const s = student(1, 'Reopened');
  const again = schedule(s, WINTER, 'Ready for Student Review', { workflowHistory: [{ action: 'Processed' }, { action: 'Reopened' }, { action: 'Ready for Student Review' }] });
  assert.equal(deriveStudentWorkflow(s, again).workflowStatus, 'Ready for Student Review');
});

test('FR40-48: pending slot-change requests on a Ready schedule give Change Request Pending', () => {
  const s = student(1);
  const result = deriveStudentWorkflow(s, schedule(s, WINTER, 'Ready for Student Review'), 1);
  assert.equal(result.workflowStatus, 'Change Request Pending');
  assert.equal(result.blockingStep, 'Approve or reject 1 pending slot-change request');
});

test('a stale stored Change Request Pending is ignored when nothing is pending', () => {
  const s = student(1, 'Change Request Pending');
  assert.equal(deriveStudentWorkflow(s, schedule(s, WINTER, 'Ready for Student Review'), 0).workflowStatus, 'Ready for Student Review');
});

test('approval and payment labels without authoritative records are not trusted', () => {
  const s = student(1, 'Pending Approval', { blockingStep: 'Coordinator approval' });
  const result = deriveStudentWorkflow(s, schedule(s, WINTER, 'Draft'));
  assert.equal(result.workflowStatus, 'Draft');
  assert.notEqual(result.blockingStep, 'Coordinator approval');
});

// ---------------------------------------------------------------- one term at a time
function mockTermData({ students, schedules, requests = [] }) {
  const seen = { scheduleFilters: [], requestFilters: [] };
  mock.method(StudentSchedule, 'find', (filter) => {
    seen.scheduleFilters.push(filter);
    return query(schedules.filter(s => String(s.academicTerm) === String(filter.academicTerm) && filter.student.$in.map(String).includes(String(s.student))));
  });
  mock.method(AdvisingSlotChangeRequest, 'find', (filter) => {
    seen.requestFilters.push(filter);
    const ids = filter.schedule.$in.map(String);
    return query(requests.filter(r => ids.includes(String(r.schedule)) && r.status === filter.status));
  });
  mock.method(AdvisingRequest, 'find', () => query([]));
  mock.method(ExtraHoursRequest, 'find', () => query([]));
  mock.method(CourseRecord, 'find', () => query([]));
  mock.method(Course, 'find', () => query([]));
  mock.method(CourseOffering, 'find', () => query([]));
  mock.method(Student, 'find', () => query(students));
  mock.method(AcademicTerm, 'exists', (filter) => query([String(WINTER), String(SUMMER)].includes(String(filter._id)) ? { _id: filter._id } : null));
  mock.method(AcademicTerm, 'findById', (termId) => query([String(WINTER), String(SUMMER)].includes(String(termId)) ? { _id: termId, name: 'Winter 2026', season: 'Winter' } : null));
  return seen;
}

test('Req 59: a draft in Summer does not change the Winter status of the same student (Ziad case)', async () => {
  const ziad = student(1, 'Draft');
  const winter = schedule(ziad, WINTER, 'Ready for Student Review');
  const summer = schedule(ziad, SUMMER, 'Draft', { validationIssues: ['a', 'b', 'c', 'd'] });
  mockTermData({ students: [ziad], schedules: [winter, summer] });
  assert.equal((await deriveTermWorkflows([ziad], WINTER)).get(String(ziad._id)).workflowStatus, 'Ready for Student Review');
  assert.equal((await deriveTermWorkflows([ziad], SUMMER)).get(String(ziad._id)).workflowStatus, 'Draft');
});

test('pending requests are only looked up for Ready schedules and counted per schedule', async () => {
  const a = student(1), b = student(2);
  const ready = schedule(a, WINTER, 'Ready for Student Review');
  const draft = schedule(b, WINTER, 'Draft');
  const seen = mockTermData({ students: [a, b], schedules: [ready, draft], requests: [
    { _id: oid(300), student: a._id, academicTerm: WINTER, schedule: ready._id, status: 'Pending' },
    { _id: oid(301), student: a._id, academicTerm: WINTER, schedule: ready._id, status: 'Pending' },
    { _id: oid(302), student: a._id, academicTerm: WINTER, schedule: ready._id, status: 'Rejected' },
  ] });
  const map = await deriveTermWorkflows([a, b], WINTER);
  assert.deepEqual(seen.requestFilters[0].schedule.$in.map(String), [String(ready._id)]);
  assert.equal(map.get(String(a._id)).workflowStatus, 'Change Request Pending');
  assert.ok(map.get(String(a._id)).blockingReasons.some(reason => /2 slot-change requests? are still pending\./.test(reason)), JSON.stringify(map.get(String(a._id)).blockingReasons));
  assert.equal(map.get(String(b._id)).workflowStatus, 'Draft');
});

// ---------------------------------------------------------------- FR50-52 list endpoint
async function list(params) {
  const res = { statusCode: 200, body: null, status(code) { this.statusCode = code; return this; }, json(body) { this.body = body; return this; } };
  await getAdvisingStudents({ query: params }, res);
  return res;
}

test('FR50: the list needs a valid, existing academic term and says how to fix it', async () => {
  mockTermData({ students: [], schedules: [] });
  for (const [params, status, code] of [
    [{}, 400, 'ACADEMIC_TERM_REQUIRED'],
    [{ academicTermId: 'winter' }, 400, 'INVALID_ACADEMIC_TERM_ID'],
    [{ academicTermId: String(oid(99)) }, 404, 'ACADEMIC_TERM_NOT_FOUND'],
  ]) {
    const res = await list(params);
    assert.equal(res.statusCode, status);
    assert.equal(res.body.error.code, code);
    assert.ok(res.body.error.hint, 'every error carries a hint');
  }
});

test('FR50-52: rows show the status of the selected term and the status filter uses it', async () => {
  const ziad = student(1, 'Draft');
  const omar = student(2, 'Reopened');
  const reopened = schedule(omar, WINTER, 'Draft', { workflowHistory: [{ action: 'Processed' }, { action: 'Reopened' }], updatedAt: new Date('2026-11-12T10:00:00Z') });
  mockTermData({
    students: [ziad, omar],
    schedules: [schedule(ziad, WINTER, 'Ready for Student Review'), schedule(ziad, SUMMER, 'Draft', { validationIssues: ['a'] }), reopened],
  });

  const all = await list({ academicTermId: String(WINTER) });
  assert.equal(all.statusCode, 200);
  assert.deepEqual(all.body.students.map(s => [s.studentId, s.workflowStatus]), [['65-00002', 'Reopened'], ['65-00001', 'Ready for Student Review']],
    'sorted by the latest schedule update');
  assert.equal(new Date(all.body.students[0].updatedAt).toISOString(), '2026-11-12T10:00:00.000Z');

  const filtered = await list({ academicTermId: String(WINTER), workflowStatus: 'Ready for Student Review' });
  assert.deepEqual(filtered.body.students.map(s => s.studentId), ['65-00001']);
  assert.equal(filtered.body.count, 1);

  const summer = await list({ academicTermId: String(SUMMER), workflowStatus: 'Not Started' });
  assert.deepEqual(summer.body.students.map(s => s.studentId), ['65-00002'], 'a stored Reopened does not leak into another term');
  assert.equal(summer.body.students[0].updatedAt, null, 'no schedule in the term means no last-update time');
});
