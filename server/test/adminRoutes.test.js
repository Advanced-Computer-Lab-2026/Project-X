import assert from 'node:assert/strict';
import { after, afterEach, before, test } from 'node:test';
import { randomBytes } from 'node:crypto';
import jwt from 'jsonwebtoken';
import express from 'express';
import { once } from 'node:events';
import adminRoutes from '../src/routes/adminRoutes.js';
import { User } from '../models/User.js';
import { RevokedToken } from '../models/RevokedToken.js';
const originalRevokedExists = RevokedToken.exists;
before(() => { RevokedToken.exists = async () => null; });
after(() => { RevokedToken.exists = originalRevokedExists; });
import { Student } from '../models/Student.js';
import { ActivityEvent } from '../src/models/ActivityEvent.js';
import AcademicTerm from '../models/AcademicTerm.js';
import StudentSchedule from '../models/StudentSchedule.js';
import AdvisingSlotChangeRequest from '../models/AdvisingSlotChangeRequest.js';
import AdvisingRequest from '../models/AdvisingRequest.js';
import ExtraHoursRequest from '../models/ExtraHoursRequest.js';
import CourseRecord from '../models/CourseRecord.js';
import Course from '../models/Course.js';
import CourseOffering from '../models/CourseOffering.js';
import { errorHandler } from '../middleware/errorHandler.js';

const coordinatorId = '64b000000000000000000011';
const adminId = '64b000000000000000000012';
const studentId = '64b000000000000000000013';
const advisorId = '64b000000000000000000014';
const academicTermId = '64b000000000000000000016';
const query = (value) => {
  const q = { select: () => q, populate: () => q, sort: () => q, skip: () => q, limit: () => q, lean: () => q, session: () => q,
    then: (resolve, reject) => Promise.resolve(value).then(resolve, reject) };
  return q;
};
const original = {
  userFindById: User.findById, studentFindById: Student.findById,
  studentFindOne: Student.findOne, studentFind: Student.find, studentCount: Student.countDocuments,
  studentDistinct: Student.distinct, userFind: User.find,
  eventFind: ActivityEvent.find, eventCreate: ActivityEvent.create,
  academicTermFindById: AcademicTerm.findById, scheduleFind: StudentSchedule.find, scheduleFindOne: StudentSchedule.findOne, scheduleDistinct: StudentSchedule.distinct,
  slotChangeFind: AdvisingSlotChangeRequest.find,
  advisingRequestFind: AdvisingRequest.find, extraHoursFind: ExtraHoursRequest.find,
  courseRecordFind: CourseRecord.find, courseFind: Course.find, offeringFind: CourseOffering.find,
};

before(() => { process.env.JWT_SECRET = randomBytes(32).toString('hex'); process.env.JWT_EXPIRES_IN = '1h'; });
afterEach(() => {
  User.findById = original.userFindById; Student.findById = original.studentFindById;
  Student.findOne = original.studentFindOne; Student.find = original.studentFind; Student.countDocuments = original.studentCount;
  Student.distinct = original.studentDistinct; User.find = original.userFind;
  ActivityEvent.find = original.eventFind; ActivityEvent.create = original.eventCreate;
  AcademicTerm.findById = original.academicTermFindById; StudentSchedule.find = original.scheduleFind; StudentSchedule.findOne = original.scheduleFindOne; StudentSchedule.distinct = original.scheduleDistinct;
  AdvisingSlotChangeRequest.find = original.slotChangeFind;
  AdvisingRequest.find = original.advisingRequestFind; ExtraHoursRequest.find = original.extraHoursFind;
  CourseRecord.find = original.courseRecordFind; Course.find = original.courseFind; CourseOffering.find = original.offeringFind;
});

const token = (role) => jwt.sign({ id: role === 'ADMINISTRATOR' ? adminId : coordinatorId, role }, process.env.JWT_SECRET, { expiresIn: '1h' });
function setActorLookup() {
  User.findById = (id) => ({ select: () => Promise.resolve({ _id: id, fullName: 'Test actor', email: 'actor@guc.edu.eg', role: id === adminId ? 'ADMINISTRATOR' : 'COORDINATOR', accountStatus: 'ACTIVE' }) });
}
async function serve(run) {
  if (AcademicTerm.findById === original.academicTermFindById) AcademicTerm.findById = () => query(null);
  if (StudentSchedule.find === original.scheduleFind) StudentSchedule.find = () => query([]);
  if (StudentSchedule.findOne === original.scheduleFindOne) StudentSchedule.findOne = () => query(null);
  if (AdvisingSlotChangeRequest.find === original.slotChangeFind) AdvisingSlotChangeRequest.find = () => query([]);
  if (AdvisingRequest.find === original.advisingRequestFind) AdvisingRequest.find = () => query([]);
  if (ExtraHoursRequest.find === original.extraHoursFind) ExtraHoursRequest.find = () => query([]);
  if (CourseRecord.find === original.courseRecordFind) CourseRecord.find = () => query([]);
  if (Course.find === original.courseFind) Course.find = () => query([]);
  if (CourseOffering.find === original.offeringFind) CourseOffering.find = () => query([]);
  const app = express(); app.use(express.json()); app.use('/api/admin', adminRoutes); app.use(errorHandler);
  const server = app.listen(0, '127.0.0.1'); await once(server, 'listening');
  try { await run(`http://127.0.0.1:${server.address().port}/api/admin`); }
  finally { server.closeAllConnections(); await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve())); }
}
const headers = (role = 'COORDINATOR') => ({ Authorization: `Bearer ${token(role)}` });
const student = {
  _id: studentId, studentId: '64-12345', fullName: 'Mira Salim', email: 'mira.salim@student.guc.edu.eg',
  type: 'Advising', faculty: 'MET', major: 'CS', semester: 6, standing: 'Probation', gpa: 3.82,
  advisor: { _id: advisorId, fullName: 'Dr. Noura Hassan', email: 'noura.hassan@guc.edu.eg' },
  workflowStatus: 'Pending Approval', blockingStep: 'Coordinator approval', pendingRequestType: 'Slot Change',
  accountStatus: 'ACTIVE', updatedAt: new Date('2026-10-08T12:00:00Z'), createdAt: new Date('2026-10-01T12:00:00Z'),
};

test('FR-6 to FR-8 list includes directory fields and applies search plus all required filters', async () => {
  setActorLookup();
  AcademicTerm.findById = (id) => query({ _id: id, name: 'Winter 2026', season: 'Winter' });
  StudentSchedule.distinct = async () => [];
  const extraRequestId = '64b000000000000000000020';
  const authoritativeSchedule = { _id: '64b000000000000000000021', student: studentId, academicTerm: academicTermId, status: 'Ready for Student Review', complete: true, courses: [{ courseCode: 'CSEN501', creditHours: 4, extraHoursRequest: extraRequestId, slots: [] }], validationIssues: [] };
  StudentSchedule.find = () => query([authoritativeSchedule]);
  ExtraHoursRequest.find = () => query([{ _id: extraRequestId, student: studentId, academicTerm: academicTermId, coordinatorDecision: 'Pending', settlementStatus: 'Unsettled', courses: [{ courseCode: 'CSEN501' }] }]);
  let filterSeen;
  Student.find = (filter) => { filterSeen = filter; return { select() { return this; }, populate() { return this; }, sort() { return this; }, skip() { return this; }, limit() { return this; }, lean: async () => [student] }; };
  Student.countDocuments = async () => 1;
  Student.distinct = async (field) => ({ type: ['Advising'], advisor: [advisorId], major: ['CS'], semester: [6], standing: ['Probation'], workflowStatus: [], blockingStep: [], accountStatus: ['ACTIVE'] })[field] || [];
  User.find = () => ({ select() { return this; }, lean: async () => [{ _id: advisorId, fullName: 'Dr. Noura Hassan' }] });
  const params = new URLSearchParams({ academicTermId, q: '64-12345', type: 'Advising', advisorId, major: 'CS', semester: '6', standing: 'Probation', workflowStatus: 'Pending Approval', accountStatus: 'ACTIVE' });
  await serve(async (base) => {
    const response = await fetch(`${base}/students?${params}`, { headers: headers() });
    assert.equal(response.status, 200);
    const payload = await response.json(); const row = payload.data.students[0];
    assert.deepEqual([row.fullName, row.email, row.studentId, row.type, row.major, row.semester, row.standing], ['Mira Salim', student.email, student.studentId, 'Advising', 'CS', 6, 'Probation']);
    assert.equal(row.workflowStatus, 'Pending Approval'); assert.match(row.blockingStep, /Coordinator approval for Extra Hours is still pending/);
    assert.equal(row.accountStatus, 'ACTIVE'); assert.equal(row.advisor.fullName, 'Dr. Noura Hassan');
    assert.ok(filterSeen.$or[0].studentId.test('64-12345'));
    assert.equal(filterSeen.type, 'Advising'); assert.equal(String(filterSeen.advisor), advisorId);
    assert.equal(filterSeen.major, 'CS'); assert.equal(filterSeen.semester, 6); assert.equal(filterSeen.standing, 'Probation');
    // Req 59: with a term, advising students are matched on their calculated status/blocker, others on the stored value.
    assert.equal(filterSeen.workflowStatus, undefined); assert.equal(filterSeen.blockingStep, undefined); assert.equal(filterSeen.accountStatus, 'ACTIVE');
    assert.equal(filterSeen.$and.length, 1);
    assert.deepEqual(filterSeen.$and[0].$or[0], { type: { $ne: 'Advising' }, workflowStatus: 'Pending Approval' });
    assert.deepEqual(filterSeen.$and[0].$or[1]._id.$in.map(String), [studentId]);
  });
});

test('Req 59 filters and facets use the calculated status of advising students, not the stale stored one', async () => {
  setActorLookup();
  AcademicTerm.findById = (id) => query({ _id: id, name: 'Winter 2026', season: 'Winter' });
  StudentSchedule.distinct = async () => [];
  // Stored copy says Draft, but the persisted schedule of the term is Ready for Student Review.
  const stale = { ...student, workflowStatus: 'Draft', blockingStep: 'Select courses for the draft' };
  StudentSchedule.find = () => query([{ student: studentId, academicTerm: academicTermId, status: 'Ready for Student Review', complete: true, courses: [{ courseCode: 'CSEN 401' }], validationIssues: [], updatedAt: new Date('2026-11-13T10:00:00Z') }]);
  AdvisingSlotChangeRequest.find = () => query([]);
  const seen = [];
  Student.find = (filter) => { seen.push(filter); return { select() { return this; }, populate() { return this; }, sort() { return this; }, skip() { return this; }, limit() { return this; }, lean: async () => [stale] }; };
  Student.countDocuments = async () => 1;
  Student.distinct = async (field) => ({ type: ['Advising'], advisor: [], major: ['CS'], semester: [6], standing: ['Probation'], workflowStatus: [], blockingStep: [], accountStatus: ['ACTIVE'] })[field] || [];
  User.find = () => ({ select() { return this; }, lean: async () => [] });
  await serve(async (base) => {
    const response = await fetch(`${base}/students?academicTermId=${academicTermId}&workflowStatus=${encodeURIComponent('Ready for Student Review')}`, { headers: headers() });
    assert.equal(response.status, 200);
    const payload = await response.json();
    assert.equal(payload.data.students[0].workflowStatus, 'Ready for Student Review');
    assert.match(payload.data.students[0].blockingStep, /schedule|slot|course|offering/i);
    const main = seen.find((filter) => filter.$and);
    assert.deepEqual(main.$and[0].$or[1]._id.$in.map(String), [studentId], 'the stale Draft student matches the calculated filter');
    assert.ok(payload.data.facets.workflowStatuses.includes('Ready for Student Review'), 'facet lists the calculated status');
    assert.ok(!payload.data.facets.workflowStatuses.includes('Draft'), 'facet does not list the stale stored status');
    assert.ok(payload.data.facets.blockingSteps.some((step) => /schedule|slot|course|offering/i.test(step)));
    const other = await fetch(`${base}/students?academicTermId=${academicTermId}&workflowStatus=Draft`, { headers: headers() });
    assert.equal(other.status, 200);
    const draftFilter = seen.filter((filter) => filter.$and).at(-1);
    assert.deepEqual(draftFilter.$and[0].$or[1]._id.$in, [], 'the stale Draft value no longer matches this student');
  });
});

test('Req 59 requires a target term for derived workflow filters while other directory filters remain available', async () => {
  setActorLookup();
  let filterSeen;
  Student.find = (filter) => { filterSeen = filter; return { select() { return this; }, populate() { return this; }, sort() { return this; }, skip() { return this; }, limit() { return this; }, lean: async () => [student] }; };
  Student.countDocuments = async () => 1;
  Student.distinct = async () => [];
  User.find = () => ({ select() { return this; }, lean: async () => [] });
  await serve(async (base) => {
    const response = await fetch(`${base}/students?workflowStatus=${encodeURIComponent('Pending Approval')}`, { headers: headers() });
    assert.equal(response.status, 400);
    assert.equal((await response.json()).error.code, 'TARGET_TERM_REQUIRED');
    const independent = await fetch(`${base}/students?type=Advising&major=CS`, { headers: headers() });
    assert.equal(independent.status, 200);
    assert.equal(filterSeen.type, 'Advising');
    assert.equal(filterSeen.major, 'CS');
    assert.equal(filterSeen.$and, undefined);
  });
});

test('FR-6 lists students without a selected target term and validates invalid term filters', async () => {
  setActorLookup();
  Student.find = () => ({ select() { return this; }, populate() { return this; }, sort() { return this; }, skip() { return this; }, limit() { return this; }, lean: async () => [student] });
  Student.countDocuments = async () => 1;
  Student.distinct = async (field) => ({ type: ['Advising'], advisor: [advisorId], major: ['CS'], semester: [6], standing: ['Probation'], workflowStatus: ['Pending Approval'], blockingStep: ['Coordinator approval'], accountStatus: ['ACTIVE'] })[field] || [];
  User.find = () => ({ select() { return this; }, lean: async () => [{ _id: advisorId, fullName: 'Dr. Noura Hassan' }] });
  await serve(async (base) => {
    const missing = await fetch(`${base}/students`, { headers: headers() });
    assert.equal(missing.status, 200);
    assert.equal((await missing.json()).data.students.length, 1);
    const invalid = await fetch(`${base}/students?academicTermId=not-an-id`, { headers: headers() });
    assert.equal(invalid.status, 400);
    assert.equal((await invalid.json()).error.code, 'INVALID_TARGET_TERM');
  });
});

test('FR-6 marks Schedule Assigned only when StudentSchedule matches the selected target term', async () => {
  setActorLookup();
  const normalStudent = { ...student, type: 'Normal', workflowStatus: 'Not Started', advisor: null };
  const assignedAt = new Date('2026-10-08T15:00:00Z');
  AcademicTerm.findById = (id) => query({ _id: id, name: 'Winter 2026', season: 'Winter' });
  StudentSchedule.distinct = async () => [studentId];
  StudentSchedule.find = () => query([{ student: studentId, academicTerm: academicTermId, updatedAt: assignedAt }]);
  Student.find = () => ({ select() { return this; }, populate() { return this; }, sort() { return this; }, skip() { return this; }, limit() { return this; }, lean: async () => [normalStudent] });
  Student.countDocuments = async () => 1;
  Student.distinct = async (field) => ({ type: ['Normal'], advisor: [], major: ['CS'], semester: [6], standing: ['Good Academic Standing'], workflowStatus: ['Not Started'], blockingStep: [], accountStatus: ['ACTIVE'] })[field] || [];
  User.find = () => ({ select() { return this; }, lean: async () => [] });
  await serve(async (base) => {
    const response = await fetch(`${base}/students?academicTermId=${academicTermId}`, { headers: headers() });
    assert.equal(response.status, 200);
    const payload = await response.json();
    assert.equal(payload.data.students[0].workflowStatus, 'Schedule Assigned');
    assert.equal(payload.data.students[0].scheduleAssigned, true);
    assert.equal(new Date(payload.data.students[0].lastUpdated).toISOString(), assignedAt.toISOString());
    assert.ok(payload.data.facets.workflowStatuses.includes('Schedule Assigned'));
  });
});

test('FR-8 rejects invalid filter input with a corrective API error', async () => {
  setActorLookup();
  AcademicTerm.findById = (id) => query({ _id: id, name: 'Winter 2026', season: 'Winter' });
  StudentSchedule.distinct = async () => [];
  await serve(async (base) => {
    const response = await fetch(`${base}/students?academicTermId=${academicTermId}&semester=zero`, { headers: headers() });
    assert.equal(response.status, 400);
    const payload = await response.json(); assert.equal(payload.error.code, 'INVALID_SEMESTER_FILTER'); assert.ok(payload.error.hint);
  });
});

test('FR-9 opens the selected student and returns that student’s activity history', async () => {
  setActorLookup();
  AcademicTerm.findById = (id) => query({ _id: id, name: 'Winter 2026', season: 'Winter' });
  const history = [{ _id: '64b000000000000000000015', action: 'ADVISOR_REASSIGNED', details: { advisorName: 'Dr. Noura Hassan' }, createdAt: new Date(), actorRole: 'COORDINATOR' }];
  Student.findById = () => ({ populate() { return this; }, lean: async () => student });
  StudentSchedule.findOne = () => ({ select() { return this; }, lean: async () => null });
  ActivityEvent.find = () => ({ sort() { return this; }, limit() { return this; }, lean: async () => history });
  await serve(async (base) => {
    const response = await fetch(`${base}/students/${studentId}?academicTermId=${academicTermId}`, { headers: headers() });
    assert.equal(response.status, 200); const payload = await response.json();
    assert.equal(payload.data.student.id, studentId); assert.equal(payload.data.student.fullName, student.fullName);
    assert.equal(payload.data.history[0].action, 'ADVISOR_REASSIGNED');
  });
});

test('Req 59 admin student details calculate the advising status from the schedule, not the stale student copy', async () => {
  setActorLookup();
  const stale = { ...student, type: 'Advising', workflowStatus: 'Draft', blockingStep: 'Select courses for the draft' };
  const updatedAt = new Date('2026-11-13T10:00:00Z');
  AcademicTerm.findById = (id) => query({ _id: id, name: 'Winter 2026', season: 'Winter' });
  Student.findById = () => ({ populate() { return this; }, lean: async () => stale });
  const draft = { student: studentId, academicTerm: academicTermId, status: 'Draft', courses: [{ courseCode: 'CSEN 401' }], validationIssues: [], updatedAt };
  StudentSchedule.findOne = () => query(draft);
  StudentSchedule.find = () => query([draft]);
  ActivityEvent.find = () => ({ sort() { return this; }, limit() { return this; }, lean: async () => [] });
  await serve(async (base) => {
    const response = await fetch(`${base}/students/${studentId}?academicTermId=${academicTermId}`, { headers: headers() });
    assert.equal(response.status, 200);
    const { student: view } = (await response.json()).data;
    assert.equal(view.workflowStatus, 'Draft');
    assert.notEqual(view.blockingStep, stale.blockingStep);
    assert.equal(view.blocker, view.blockingStep);
    assert.equal(new Date(view.lastUpdated).toISOString(), updatedAt.toISOString());
  });
});

test('FR-9 student details use the same selected term for schedule assignment status', async () => {
  setActorLookup();
  const normalStudent = { ...student, type: 'Normal', workflowStatus: 'Not Started', advisor: null };
  const assignedAt = new Date('2026-10-08T16:00:00Z');
  AcademicTerm.findById = (id) => query({ _id: id, name: 'Winter 2026', season: 'Winter' });
  Student.findById = () => ({ populate() { return this; }, lean: async () => normalStudent });
  StudentSchedule.findOne = (filter) => {
    assert.equal(String(filter.student), studentId);
    assert.equal(String(filter.academicTerm), academicTermId);
    return { select() { return this; }, lean: async () => ({ student: studentId, updatedAt: assignedAt }) };
  };
  ActivityEvent.find = () => ({ sort() { return this; }, limit() { return this; }, lean: async () => [] });
  await serve(async (base) => {
    const response = await fetch(`${base}/students/${studentId}?academicTermId=${academicTermId}`, { headers: headers() });
    assert.equal(response.status, 200);
    const payload = await response.json();
    assert.equal(payload.data.student.workflowStatus, 'Schedule Assigned');
    assert.equal(payload.data.student.scheduleAssigned, true);
    assert.equal(new Date(payload.data.student.lastUpdated).toISOString(), assignedAt.toISOString());
  });
});

test('FR-10 administrator activation changes access, records audit events, and preserves student data', async () => {
  setActorLookup();
  const stored = { ...student, async save() { this.persisted = true; } }; const events = [];
  Student.findById = async () => stored;
  ActivityEvent.create = async (value) => { events.push(value); return value; };
  await serve(async (base) => {
    const response = await fetch(`${base}/students/${studentId}/account-status`, { method: 'PATCH', headers: { ...headers('ADMINISTRATOR'), 'Content-Type': 'application/json' }, body: JSON.stringify({ accountStatus: 'INACTIVE' }) });
    assert.equal(response.status, 200); assert.equal((await response.json()).data.student.accountStatus, 'INACTIVE');
    assert.equal(stored.persisted, true); assert.equal(stored.workflowStatus, 'Pending Approval'); assert.equal(stored.advisor._id, advisorId);
    assert.equal(events[0].action, 'ACCOUNT_DEACTIVATED'); assert.equal(events[0].details.previousStatus, 'ACTIVE');
    const reactivated = await fetch(`${base}/students/${studentId}/account-status`, { method: 'PATCH', headers: { ...headers('ADMINISTRATOR'), 'Content-Type': 'application/json' }, body: JSON.stringify({ accountStatus: 'ACTIVE' }) });
    assert.equal(reactivated.status, 200); assert.equal((await reactivated.json()).data.student.accountStatus, 'ACTIVE');
    assert.equal(events[1].action, 'ACCOUNT_ACTIVATED'); assert.equal(events[1].details.previousStatus, 'INACTIVE');
    assert.equal(stored.workflowStatus, 'Pending Approval'); assert.equal(stored.advisor._id, advisorId);
  });
});

test('FR-10 blocks coordinators and rejects invalid account-state changes', async () => {
  setActorLookup();
  await serve(async (base) => {
    const forbidden = await fetch(`${base}/students/${studentId}/account-status`, { method: 'PATCH', headers: { ...headers(), 'Content-Type': 'application/json' }, body: JSON.stringify({ accountStatus: 'INACTIVE' }) });
    assert.equal(forbidden.status, 403);
    const invalid = await fetch(`${base}/students/${studentId}/account-status`, { method: 'PATCH', headers: { ...headers('ADMINISTRATOR'), 'Content-Type': 'application/json' }, body: JSON.stringify({ accountStatus: 'DISABLED' }) });
    assert.equal(invalid.status, 400); assert.equal((await invalid.json()).error.code, 'INVALID_ACCOUNT_STATUS');
  });
});

function setAdvisorLookup() {
  User.findById = (id) => ({ select: async () => ({ _id: id, fullName: 'Advisor', email: 'advisor@guc.edu.eg', role: 'ADVISOR', accountStatus: 'ACTIVE' }) });
}

test('Advisor directory includes both student types by default and respects explicit type filters', async () => {
  setAdvisorLookup();
  const normalStudent = { ...student, type: 'Normal', advisor: null };
  let expectedType;
  Student.find = (filter) => {
    assert.equal(filter.type, expectedType);
    assert.ok(filter.$or[0].studentId.test('64-12345'));
    return { select() { return this; }, populate() { return this; }, sort() { return this; }, skip() { return this; }, limit() { return this; }, lean: async () => expectedType === 'Normal' ? [normalStudent] : expectedType === 'Advising' ? [student] : [normalStudent, student] };
  };
  Student.countDocuments = async (filter) => { assert.equal(filter.type, expectedType); return expectedType ? 1 : 2; };
  Student.distinct = async (field, scope) => {
    assert.deepEqual(scope, {});
    return field === 'type' ? ['Normal', 'Advising'] : [];
  };
  User.find = () => ({ select() { return this; }, lean: async () => [] });
  await serve(async (base) => {
    for (const type of [undefined, 'Normal', 'Advising']) {
      expectedType = type;
      const response = await fetch(`${base}/students?q=64-12345${type ? `&type=${type}` : ''}`, { headers: headers('ADVISOR') });
      assert.equal(response.status, 200);
      const payload = await response.json();
      assert.deepEqual(payload.data.students.map(row => row.type), type ? [type] : ['Normal', 'Advising']);
      assert.deepEqual(payload.data.facets.types, ['Advising', 'Normal']);
      assert.equal(payload.data.total, type ? 1 : 2);
    }
  });
});

test('Advisor can read both directory student types but cannot mutate accounts or manage staff', async () => {
  setAdvisorLookup();
  const hiddenId = '64b000000000000000000099';
  let expectedType = 'Normal';
  Student.findById = (id) => ({ populate() { return this; }, lean: async () => id === studentId ? { ...student, type: expectedType } : null });
  ActivityEvent.find = () => ({ sort() { return this; }, limit() { return this; }, lean: async () => [] });
  await serve(async (base) => {
    for (const type of ['Normal', 'Advising']) {
      expectedType = type;
      const response = await fetch(`${base}/students/${studentId}`, { headers: headers('ADVISOR') });
      assert.equal(response.status, 200);
      assert.equal((await response.json()).data.student.type, type);
    }
    const hidden = await fetch(`${base}/students/${hiddenId}`, { headers: headers('ADVISOR') });
    assert.equal(hidden.status, 404);
    const mutation = await fetch(`${base}/students/${studentId}/account-status`, { method: 'PATCH', headers: { ...headers('ADVISOR'), 'Content-Type': 'application/json' }, body: JSON.stringify({ accountStatus: 'INACTIVE' }) });
    assert.equal(mutation.status, 403);
    const staff = await fetch(`${base}/staff`, { headers: headers('ADVISOR') });
    assert.equal(staff.status, 403);
  });
});
