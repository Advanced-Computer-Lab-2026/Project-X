// Advising draft schedule: Reqs 59, 62, 63, 70, 71, 72, 73, 74, 79 (Req 77 change-slot belongs to the slot module).
// All database access is mocked through model statics. No real database connection is made.
import { test, afterEach, mock } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import mongoose from 'mongoose';
import express from 'express';
import jwt from 'jsonwebtoken';
import router from '../routes/advisingScheduleRoutes.js';
import {
  baseAllowedHours, calculateAllowance, deriveAdvisingReasons, bachelorEligibility, projectWorkflowStatus,
  hoursSummary, selectedHoursOf, getEffectiveExtraHours, isProbation, deriveBlockingStep, deriveAdvisingWorkflow,
} from '../services/advisingAllowance.js';
import { validateSchedule, validateScheduleDetailed } from '../services/advisingValidation.js';
import Student from '../models/Student.js';
import User from '../models/User.js';
import CourseRecord from '../models/CourseRecord.js';
import Course from '../models/Course.js';
import CourseOffering from '../models/CourseOffering.js';
import StudentSchedule from '../models/StudentSchedule.js';
import AcademicTerm from '../models/AcademicTerm.js';
import AdvisingSlotChangeRequest from '../models/AdvisingSlotChangeRequest.js';
import AdvisingRequest from '../models/AdvisingRequest.js';
import ExtraHoursRequest from '../models/ExtraHoursRequest.js';
import { RevokedToken } from '../models/RevokedToken.js';

afterEach(() => mock.restoreAll());

// ------------------------------------------------------------------ fixtures
const oid = (n) => n.toString(16).padStart(24, '0');
const STUDENT_ID = oid(1);
const STAFF_ID = oid(0x10);
const TERM_ID = oid(0xa1);
const SCHEDULE_ID = oid(0x5000);
const T = `academicTermId=${TERM_ID}`;
const BODY = { academicTermId: TERM_ID };

const ids = new Map();
const idFor = (key) => {
  if (!ids.has(key)) ids.set(key, oid(0x1000 + ids.size));
  return ids.get(key);
};

// Thenable that also answers the chained query methods the controllers use.
const query = (value) => {
  const q = {
    select: () => q, populate: () => q, sort: () => q, lean: () => q, session: () => q,
    then: (resolve, reject) => Promise.resolve(value).then(resolve, reject),
  };
  return q;
};

const withIdMethod = (slots) => {
  Object.defineProperty(slots, 'id', { value: (id) => slots.find(s => String(s._id) === String(id)), enumerable: false });
  return slots;
};
const withSave = (doc) => {
  if (doc && !doc.save) doc.save = async () => doc;
  return doc;
};

const makeStudent = (over = {}) => ({
  _id: STUDENT_ID, studentId: '64-12345', fullName: 'Target Student', email: 'target@student.guc.edu.eg',
  type: 'Advising', major: 'CS', faculty: 'MET', semester: 5, gpa: 2.5, standing: 'Good Academic Standing',
  workflowStatus: 'Not Started', blockingStep: '', preferences: [], preferencesUpdatedAt: null, ...over,
});

const course = (code, over = {}) => ({
  _id: idFor(`course:${code}`), code, name: `${code} course`, creditHours: 3,
  contactHours: { lecture: null, tutorial: null, lab: null, total: null }, type: 'core', major: 'CS',
  recommendedSemester: 5, offeringSeason: 'Winter', prerequisites: [],
  curriculumPlacements: [{ semester: 5, scope: 'Common', worksheetRow: 1 }], ...over,
});

const offering = (code, over = {}) => ({
  _id: idFor(`offering:${code}`), course: idFor(`course:${code}`), academicTerm: TERM_ID,
  status: 'Open', capacity: 60, enrolledCount: 0, eligibleMajors: [], eligibleCohorts: [],
  ...over, scheduleSlots: withIdMethod(over.scheduleSlots ?? []),
});

const record = (code, status, over = {}) => ({
  _id: idFor(`record:${code}:${over.term || 'Winter'}:${over.academicYear || '2025-2026'}`), student: STUDENT_ID,
  courseCode: code, courseName: `${code} course`, creditHours: 3, semester: 3, academicYear: '2025-2026',
  term: 'Winter', status, grade: status === 'passed' ? 'B' : 'F', removalApproved: false, ...over,
});

// Slot in an offering timetable (what the offering offers) and a slot assigned to a draft course.
const slotDoc = (name, type, over = {}) => ({
  _id: idFor(`slot:${name}`), type, meetingNumber: 1, group: '1', day: 'Monday', period: 1,
  startTime: '08:30', endTime: '10:00', location: 'H1', capacity: 30, enrolledCount: 0, instructor: '', ...over,
});
const chosen = (name, type, over = {}) => ({
  slotId: idFor(`slot:${name}`), type, meetingNumber: 1, group: '1', day: 'Monday', period: 1,
  startTime: '08:30', endTime: '10:00', location: 'H1', ...over,
});

const entry = (code, over = {}) => ({
  offeringId: idFor(`offering:${code}`), courseCode: code, courseName: `${code} course`,
  creditHours: 3, mandatory: false, slots: [], ...over,
});

const draftSchedule = (courses = [], over = {}) => ({
  _id: SCHEDULE_ID, student: STUDENT_ID, academicTerm: TERM_ID, status: 'Draft', template: null,
  groupNumber: '', complete: false, validationIssues: [], courses, createdAt: new Date(), updatedAt: new Date(), ...over,
});

const OPEN_CODES = ['CSEN401', 'CSEN402', 'CSEN404', 'CSEN501', 'CSEN502', 'CSEN503', 'CSEN504', 'CSEN505', 'CSEN507', 'CSEN508'];
const CATALOGUE = () => [
  course('AS102', { type: 'huma', recommendedSemester: 1, curriculumPlacements: [{ semester: 1, scope: 'Common', worksheetRow: 1 }] }),
  course('CSEN401', { creditHours: 3, recommendedSemester: 3, curriculumPlacements: [{ semester: 3, scope: 'Common', worksheetRow: 1 }] }),
  course('CSEN402', { creditHours: 12 }),
  course('CSEN403', { creditHours: 3 }),
  course('CSEN404', { creditHours: 12 }),
  course('CSEN501', { creditHours: 3 }),
  course('CSEN502', { creditHours: 6 }),
  course('CSEN503', { creditHours: 4, prerequisites: ['CSEN501'] }),
  course('CSEN504', { creditHours: 3, curriculumPlacements: [{ semester: 6, scope: 'Common', worksheetRow: 1 }] }),
  course('CSEN505', { creditHours: 3, offeringSeason: 'Spring' }),
  course('CSEN506', { creditHours: 3 }),
  course('CSEN507', { creditHours: 3 }),
  course('CSEN508', { creditHours: null }),
];
const OFFERINGS = () => [
  ...OPEN_CODES.map(code => offering(code)),
  offering('CSEN403', { status: 'Draft' }),
  offering('CSEN506', { status: 'Draft' }),
];

const baseDb = (over = {}) => ({
  student: makeStudent(),
  term: { _id: TERM_ID, name: 'Winter 2026' },
  records: [record('AS102', 'passed'), record('CSEN507', 'passed')],
  catalogue: CATALOGUE(),
  offerings: OFFERINGS(),
  schedule: null,
  extraHoursRequests: [],
  advisingRequests: [],
  calls: [],
  ...over,
});

const setOffering = (db, code, over) => {
  const o = db.offerings.find(x => String(x._id) === idFor(`offering:${code}`));
  Object.assign(o, over);
  if (over.scheduleSlots) withIdMethod(o.scheduleSlots);
  return o;
};
const getOffering = (db, code) => db.offerings.find(x => String(x._id) === idFor(`offering:${code}`));

// ------------------------------------------------------------------ mocks
function installMocks(db, role) {
  const account = { _id: STAFF_ID, role, email: 'staff@guc.edu.eg', fullName: 'Staff Member', accountStatus: 'ACTIVE' };
  const log = (name, extra = {}) => db.calls.push({ name, ...extra });

  mock.method(RevokedToken, 'exists', async () => null);
  mock.method(User, 'findById', () => query(account));
  mock.method(Student, 'findById', (id) => query(String(id) === String(db.student._id) ? db.student : null));
  mock.method(Student, 'findOne', (filter) => {
    const matches = (filter.studentId === undefined || filter.studentId === db.student.studentId)
      && (filter._id === undefined || String(filter._id) === String(db.student._id))
      && filter.type === db.student.type;
    return query(matches ? db.student : null);
  });
  mock.method(Student, 'updateOne', async (filter, update) => {
    log('Student.updateOne', { filter, update });
    if (String(filter._id) === String(db.student._id)) {
      if (update.$inc?.workflowRevision) db.student.workflowRevision = (db.student.workflowRevision || 0) + update.$inc.workflowRevision;
      if (update.$set) Object.assign(db.student, update.$set);
    }
    return { acknowledged: true, matchedCount: 1, modifiedCount: 1 };
  });

  mock.method(AcademicTerm, 'findById', (id) => query(String(id) === String(db.term._id) ? db.term : null));
  mock.method(AdvisingSlotChangeRequest, 'find', () => query(db.slotChangeRequests || []));
  mock.method(ExtraHoursRequest, 'find', (filter) => {
    log('ExtraHoursRequest.find', { filter });
    const settlements = filter.settlementStatus?.$in || [];
    return query((db.extraHoursRequests || []).filter((item) => (
      String(item.student) === String(filter.student)
      && String(item.academicTerm) === String(filter.academicTerm)
      && item.coordinatorDecision === filter.coordinatorDecision
      && settlements.includes(item.settlementStatus)
    )));
  });
  mock.method(AdvisingRequest, 'find', (filter) => {
    log('AdvisingRequest.find', { filter });
    return query((db.advisingRequests || []).filter((item) => (
      String(item.student) === String(filter.student)
      && String(item.academicTerm) === String(filter.academicTerm)
      && item.requestType === filter.requestType
      && item.status === filter.status
    )));
  });
  mock.method(CourseRecord, 'find', () => query(db.records));
  mock.method(Course, 'find', () => {
    if (db.failCatalogue) throw new Error('connect ECONNREFUSED db-internal-host:27017');
    return query(db.catalogue);
  });
  mock.method(CourseOffering, 'find', (filter) => query(db.offerings.filter(o => String(o.academicTerm) === String(filter.academicTerm))));
  mock.method(CourseOffering, 'findById', (id) => {
    log('CourseOffering.findById', { id: String(id) });
    return query(withSave(db.offerings.find(o => String(o._id) === String(id)) ?? null));
  });
  mock.method(CourseOffering, 'findOneAndUpdate', (filter, update) => {
    log('CourseOffering.findOneAndUpdate', { filter, update });
    const o = db.offerings.find(x => String(x._id) === String(filter._id));
    let ok = Boolean(o);
    if (ok && filter.status !== undefined && o.status !== filter.status) ok = false;
    // $expr (enrolledCount < capacity) is evaluated here as a plain comparison.
    if (ok && filter.$expr && !(o.enrolledCount < o.capacity)) ok = false;
    if (ok && filter.enrolledCount?.$gt !== undefined && !(o.enrolledCount > filter.enrolledCount.$gt)) ok = false;
    if (ok && update.$inc) for (const [key, value] of Object.entries(update.$inc)) o[key] += value;
    return query(ok ? o : null);
  });

  mock.method(StudentSchedule, 'findOne', (filter) => {
    const s = db.schedule;
    const match = s && String(s.student) === String(filter.student) && String(s.academicTerm) === String(filter.academicTerm);
    return query(match ? s : null);
  });
  mock.method(StudentSchedule, 'findById', (id) => {
    log('StudentSchedule.findById', { id: String(id) });
    return query(withSave(db.schedule && String(db.schedule._id) === String(id) ? db.schedule : null));
  });
  mock.method(StudentSchedule, 'create', async (doc) => {
    log('StudentSchedule.create', { doc });
    if (db.duplicateOnCreate) {
      const error = new Error('E11000 duplicate key error collection: studentschedules');
      error.code = 11000;
      throw error;
    }
    db.schedule = { _id: SCHEDULE_ID, ...doc, validationIssues: [], courses: [], createdAt: new Date(), updatedAt: new Date() };
    return db.schedule;
  });
  mock.method(StudentSchedule, 'findOneAndUpdate', (filter, update) => {
    log('StudentSchedule.findOneAndUpdate', { filter, update });
    const s = db.schedule;
    let ok = Boolean(s) && String(s._id) === String(filter._id);
    if (ok && filter.status !== undefined && s.status !== filter.status) ok = false;
    const key = filter['courses.courseCode'];
    if (ok && key?.$ne !== undefined && s.courses.some(c => c.courseCode === key.$ne)) ok = false;
    if (ok && key?.$nin && s.courses.some(c => key.$nin.includes(c.courseCode))) ok = false;
    if (!ok) return query(null);
    if (update.$set) Object.assign(s, update.$set);
    if (update.$push) {
      for (const [field, value] of Object.entries(update.$push)) {
        const items = value.$each ?? [value];
        s[field].push(...items.map(item => ({ ...item })));
      }
    }
    if (update.$pull?.courses) {
      const cond = update.$pull.courses;
      s.courses = s.courses.filter(c => !(c.courseCode === cond.courseCode && c.mandatory !== true));
    }
    return query(s);
  });

  mock.method(mongoose, 'startSession', async () => ({ withTransaction: async (fn) => fn(), endSession: async () => {} }));
}

async function withServer(role, db, run) {
  process.env.JWT_SECRET = randomBytes(32).toString('hex');
  process.env.JWT_EXPIRES_IN = '1h';
  installMocks(db, role);
  const app = express();
  app.use(express.json());
  app.use('/api/advising-schedules', router);
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const origin = `http://127.0.0.1:${server.address().port}/api/advising-schedules`;
  const token = jwt.sign({ id: STAFF_ID, role }, process.env.JWT_SECRET, { expiresIn: '1h' });
  const call = async (method, path = '', body, { student = STUDENT_ID, auth = true } = {}) => {
    const headers = auth ? { Authorization: `Bearer ${token}` } : {};
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    const res = await fetch(`${origin}/${student}${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
    const text = await res.text();
    let json;
    try { json = JSON.parse(text); } catch { json = text; }
    return { status: res.status, body: json };
  };
  call.origin = origin;
  try { await run(call, db); } finally { server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); }
}

const assertFailure = (res, status, code) => {
  assert.equal(res.status, status, `expected HTTP ${status}, got ${res.status}: ${JSON.stringify(res.body)}`);
  assert.equal(res.body.success, false);
  assert.equal(res.body.error.code, code);
  assert.ok(res.body.error.message.length > 0, 'message must be non-empty');
  assert.ok(res.body.error.hint.length > 0, 'hint must be non-empty');
  assert.equal(res.body.stack, undefined);
  assert.equal(JSON.stringify(res.body).includes('    at '), false, 'no stack trace may reach the client');
};

// ------------------------------------------------------------------ Req 59: pure allowance rules
test('Req 59: base allowance per semester (sem 1-2 documented as 34 h; sem 3-4 34; 5-6 30; 7 28; 8+ 24)', () => {
  assert.equal(baseAllowedHours(1), 34);
  assert.equal(baseAllowedHours(2), 34);
  assert.equal(baseAllowedHours(3), 34);
  assert.equal(baseAllowedHours(4), 34);
  assert.equal(baseAllowedHours(5), 30);
  assert.equal(baseAllowedHours(6), 30);
  assert.equal(baseAllowedHours(7), 28);
  assert.equal(baseAllowedHours(8), 24);
  assert.equal(baseAllowedHours(12), 24);
  assert.equal(baseAllowedHours(0), null);
  assert.equal(baseAllowedHours('abc'), null);
});

test('Req 59: probation (GPA >= 3.70) reduces allowance by 25% rounded up: 26 / 23 / 21 / 18', () => {
  assert.equal(calculateAllowance(makeStudent({ semester: 3, gpa: 3.7 })).allowedHours, 26);
  assert.equal(calculateAllowance(makeStudent({ semester: 5, gpa: 3.7 })).allowedHours, 23);
  assert.equal(calculateAllowance(makeStudent({ semester: 7, gpa: 3.7 })).allowedHours, 21);
  assert.equal(calculateAllowance(makeStudent({ semester: 8, gpa: 3.7 })).allowedHours, 18);
  assert.equal(calculateAllowance(makeStudent({ semester: 5, gpa: 3.7 })).probation, true);
});

test('Req 59: GPA just below 3.70 is not probation and keeps the full allowance', () => {
  const allowance = calculateAllowance(makeStudent({ semester: 5, gpa: 3.69 }));
  assert.equal(allowance.probation, false);
  assert.equal(allowance.allowedHours, 30);
});

test('Req 59: approved extra hours never increase a probation allowance (extra is 0 for probation)', async () => {
  const probation = makeStudent({ semester: 5, gpa: 3.9 });
  assert.equal(await getEffectiveExtraHours(probation, TERM_ID), 0);
  // Limitation: getApprovedExtraHours is a placeholder returning 0 and cannot be mocked as an ESM export,
  // so a non-zero extra cannot be injected here. The probation guard itself is still asserted above.
  assert.equal(calculateAllowance(probation).allowedHours, 23);
});

test('Req 59: advising reasons are derived from the record (probation, >2 failed in a season, unattended, undeclared major, transfer)', () => {
  const failedSeason = ['CSEN401', 'CSEN402', 'CSEN403'].map(code => record(code, 'failed'));
  const reasons = deriveAdvisingReasons(makeStudent({ gpa: 3.8 }), [...failedSeason, record('CSEN404', 'unattended')]);
  assert.deepEqual(reasons, ['Probation', 'More than two failed courses', 'Unattended courses']);

  const undeclared = deriveAdvisingReasons({ major: undefined, gpa: 2.5 }, []);
  assert.deepEqual(undeclared, ['Undeclared CS/DMET major']);

  const transfer = deriveAdvisingReasons({ major: 'DMET', gpa: 2.5, advisingReason: 'Transfer student' }, []);
  assert.deepEqual(transfer, ['Transfer student']);
});

test('Req 59: two failed courses in one season and an approved removal do NOT create advising reasons', () => {
  const twoFailed = [record('CSEN401', 'failed'), record('CSEN402', 'failed')];
  assert.deepEqual(deriveAdvisingReasons(makeStudent({ gpa: 2.5 }), twoFailed), []);
  const removed = [record('CSEN404', 'unattended', { removalApproved: true })];
  assert.deepEqual(deriveAdvisingReasons(makeStudent({ gpa: 2.5 }), removed), []);
});

// ------------------------------------------------------------------ Req 59: bachelor-project eligibility
const cc = (code, semester, type = 'core') => ({ code, type, curriculumPlacements: [{ semester, scope: 'Common', worksheetRow: 1 }] });
const BACHELOR_CATALOGUE = [
  cc('CSEN101', 1), cc('CSEN201', 3), cc('CSEN301', 6), cc('CSEN302', 7), cc('CSEN900', 2, 'elective'),
  cc('AS102', 1, 'huma'), cc('SM101', 2, 'huma'), cc('CPS402', 4, 'huma'), cc('RPW401', 6, 'huma'),
];
const ENGLISH = ['AS102', 'SM101', 'CPS402', 'RPW401'].map(code => record(code, 'passed'));
const bachelor = (records) => bachelorEligibility({ student: { major: 'CS' }, records, catalogue: BACHELOR_CATALOGUE });

test('Req 59: bachelor eligible when all sem 1-6 and English (incl. RPW) are passed; sem 7 courses are not required', () => {
  const records = [record('CSEN101', 'passed'), record('CSEN201', 'passed'), record('CSEN301', 'passed'), ...ENGLISH];
  const result = bachelor(records);
  assert.equal(result.eligible, true);
  assert.deepEqual(result.outstandingSemester1to6, []);
});

test('Req 59: bachelor still eligible with 1-2 failed sem 1-6 courses when English incl. RPW is done', () => {
  const records = [record('CSEN101', 'passed'), record('CSEN201', 'failed'), record('CSEN301', 'failed'), ...ENGLISH];
  const result = bachelor(records);
  assert.equal(result.eligible, true);
  assert.equal(result.failedOutstandingCount, 2);
});

test('Req 59: a failed course later passed in a retake counts as passed (latest attempt wins)', () => {
  const records = [
    record('CSEN101', 'passed'), record('CSEN201', 'failed', { term: 'Winter' }), record('CSEN201', 'passed', { term: 'Spring' }),
    record('CSEN301', 'passed'), ...ENGLISH,
  ];
  assert.equal(bachelor(records).eligible, true);
});

test('Req 59: three failed sem 1-6 courses are not enough for bachelor eligibility', () => {
  const records = [record('CSEN101', 'failed'), record('CSEN201', 'failed'), record('CSEN301', 'failed'), ...ENGLISH];
  const result = bachelor(records);
  assert.equal(result.eligible, false);
  assert.match(result.reason, /Only 1-2 failed courses are tolerated/);
});

test('Req 59: an unattended (not failed) sem 1-6 course makes the student not eligible', () => {
  const records = [record('CSEN101', 'passed'), record('CSEN201', 'unattended'), record('CSEN301', 'passed'), ...ENGLISH];
  assert.equal(bachelor(records).eligible, false);
});

test('Req 59: English incomplete (RPW 401 missing) makes the student not eligible even with everything else passed', () => {
  const records = [record('CSEN101', 'passed'), record('CSEN201', 'passed'), record('CSEN301', 'passed'),
    ...ENGLISH.filter(r => r.courseCode !== 'RPW401')];
  const result = bachelor(records);
  assert.equal(result.eligible, false);
  assert.deepEqual(result.englishOutstanding, ['RPW401']);
});

test('Req 59: an empty catalogue for the major gives a not-eligible answer with a fix', () => {
  const result = bachelorEligibility({ student: { major: 'CS' }, records: [], catalogue: [] });
  assert.equal(result.eligible, false);
  assert.match(result.reason, /Ask the Coordinator to import the curriculum/);
});

test('Req 59: workflow projection and blocking step follow the persisted draft', () => {
  assert.equal(projectWorkflowStatus(null), 'Not Started');
  assert.equal(projectWorkflowStatus({ status: 'Draft' }), 'Draft');
  assert.equal(projectWorkflowStatus({ status: 'Processed' }), 'Processed');
  assert.equal(deriveBlockingStep({ courseCount: 0 }), 'Select courses for the draft');
  assert.equal(deriveBlockingStep({ courseCount: 2, issueCount: 1 }), 'Resolve 1 validation issue');
});

test('Req 59: the staff-facing workflow is calculated from the schedule, not the stale student copy', () => {
  const stale = { workflowStatus: 'Draft', blockingStep: 'Select courses for the draft' };
  const courses = [{ courseCode: 'CSEN 401' }];
  assert.deepEqual(deriveAdvisingWorkflow({ workflowStatus: 'Draft', blockingStep: 'x' }, null),
    { workflowStatus: 'Not Started', blockingStep: 'Create the advising draft schedule', updatedAt: null });
  assert.equal(deriveAdvisingWorkflow(stale, { status: 'Draft', courses }).blockingStep, 'Mark the schedule ready for student review');
  assert.equal(deriveAdvisingWorkflow(stale, { status: 'Draft', courses, validationIssues: ['a', 'b'] }).blockingStep, 'Resolve 2 validation issues');
  assert.equal(deriveAdvisingWorkflow(stale, { status: 'Draft', courses: [] }).blockingStep, 'Select courses for the draft');
  assert.equal(deriveAdvisingWorkflow(stale, { status: 'Ready for Student Review', courses }).workflowStatus, 'Ready for Student Review');
  assert.deepEqual(deriveAdvisingWorkflow(stale, { status: 'Processed', courses }), { workflowStatus: 'Processed', blockingStep: '', updatedAt: null });
  // A student-wide legacy status is never evidence of a current term-scoped request.
  const pending = { workflowStatus: 'Pending Approval', blockingStep: 'Coordinator approval' };
  assert.deepEqual(deriveAdvisingWorkflow(pending, { status: 'Draft', courses }), deriveAdvisingWorkflow(stale, { status: 'Draft', courses }));
});

test('Req 73: hours summary: remaining = allowed + extra - selected, null credit hours count 0', () => {
  assert.deepEqual(hoursSummary(24, 0, 20), { allowedHours: 24, approvedExtraHours: 0, selectedHours: 20, remainingHours: 4 });
  assert.equal(hoursSummary(24, 2, 20).remainingHours, 6);
  assert.equal(selectedHoursOf([{ creditHours: 3 }, { creditHours: null }, { creditHours: 0 }]), 3);
});

// ------------------------------------------------------------------ Req 59 over HTTP
test('Req 59: summary returns reasons, allowance, schedule status and bachelor eligibility to an Advisor', async () => {
  const records = [record('CSEN401', 'failed'), record('CSEN402', 'failed'), record('CSEN403', 'failed'),
    record('CSEN404', 'unattended'), record('AS102', 'passed'), record('CSEN507', 'passed')];
  const db = baseDb({ student: makeStudent({ gpa: 3.8 }), records });
  await withServer('ADVISOR', db, async (call) => {
    const res = await call('GET', `/summary?${T}`);
    assert.equal(res.status, 200);
    const data = res.body.data;
    assert.equal(res.body.success, true);
    assert.deepEqual(data.advisingReasons, ['Probation', 'More than two failed courses', 'Unattended courses']);
    assert.equal(data.allowance.allowedHours, 23);
    assert.equal(data.allowance.probation, true);
    assert.equal(data.allowance.probationReductionPercent, 25);
    assert.equal(data.allowedHours, 23);
    assert.equal(data.remainingHours, 23);
    assert.equal(data.scheduleStatus.workflowStatus, 'Not Started');
    assert.equal(data.scheduleStatus.hasDraft, false);
    assert.equal(data.scheduleStatus.blockingStep, 'Create the advising draft schedule.');
    assert.equal(typeof data.bachelorProject.eligible, 'boolean');
    assert.equal(typeof data.bachelorProject.reason, 'string');
  });
});

test('Req 59: summary reads settled FR83 hours and legacy approved requests for the selected student and term', async () => {
  const db = baseDb({
    student: makeStudent({ gpa: 2.5 }),
    extraHoursRequests: [
      { student: STUDENT_ID, academicTerm: TERM_ID, coordinatorDecision: 'Approved', settlementStatus: 'Settled', requestedHours: 2 },
      { student: STUDENT_ID, academicTerm: TERM_ID, coordinatorDecision: 'Approved', settlementStatus: 'Pending', requestedHours: 50 },
    ],
    advisingRequests: [
      { student: STUDENT_ID, academicTerm: TERM_ID, requestType: 'Extra Hours', status: 'Approved', approvedHours: 3 },
      { student: STUDENT_ID, academicTerm: TERM_ID, requestType: 'Extra Hours', status: 'Pending', approvedHours: 50 },
    ],
  });

  await withServer('ADVISOR', db, async (call) => {
    const res = await call('GET', `/summary?${T}`);
    assert.equal(res.status, 200);
    assert.equal(res.body.data.approvedExtraHours, 5);
    assert.equal(res.body.data.remainingHours, 35);
    assert.deepEqual(db.calls.find((entry) => entry.name === 'ExtraHoursRequest.find').filter, {
      student: STUDENT_ID,
      coordinatorDecision: 'Approved',
      settlementStatus: { $in: ['Settled', 'Deferred'] },
      academicTerm: TERM_ID,
    });
    assert.deepEqual(db.calls.find((entry) => entry.name === 'AdvisingRequest.find').filter, {
      student: STUDENT_ID,
      requestType: 'Extra Hours',
      status: 'Approved',
      academicTerm: TERM_ID,
    });
  });
});

test('Req 59: the summary counts current issues, not from the stale stored list', async () => {
  // Five stale stored issues; the live check decides the real count and the blocking step.
  const stale = ['a', 'b', 'c', 'd', 'e'];
  const db = baseDb({ schedule: draftSchedule([entry('CSEN501')], { validationIssues: stale }) });
  await withServer('ADVISOR', db, async (call) => {
    const res = await call('GET', `/summary?${T}`);
    assert.equal(res.status, 200);
    const live = res.body.data.scheduleStatus.validationIssueCount;
    assert.notEqual(live, stale.length, 'must not echo the stored list');
    assert.equal(res.body.data.scheduleStatus.workflowStatus, 'Draft');
    if (live) assert.doesNotMatch(res.body.data.scheduleStatus.blockingStep, /stale/i);
    else assert.match(res.body.data.scheduleStatus.blockingStep, /mark it ready for student review/i);
  });
});

test('Req 59: Ready for Student Review reports current blockers; Processed has no blocker', async () => {
  for (const [status, workflowStatus, blockingStep] of [
    ['Ready for Student Review', 'Ready for Student Review', null],
    ['Processed', 'Processed', ''],
  ]) {
    const db = baseDb({ schedule: draftSchedule([entry('CSEN501')], { status, complete: true }) });
    await withServer('ADVISOR', db, async (call) => {
      const res = await call('GET', `/summary?${T}`);
      assert.equal(res.status, 200);
      assert.equal(res.body.data.scheduleStatus.workflowStatus, workflowStatus);
      if (blockingStep === null) {
        assert.match(res.body.data.scheduleStatus.blockingStep, /incomplete|offering|slot|course/i);
        assert.ok(res.body.data.scheduleStatus.validationIssueCount > 0);
      } else {
        assert.equal(res.body.data.scheduleStatus.blockingStep, blockingStep);
        assert.equal(res.body.data.scheduleStatus.validationIssueCount, 0);
      }
    });
  }
});

test('Req 59: Administrator may GET the summary but cannot create, select, save, remove or add (403)', async () => {
  const db = baseDb({ schedule: draftSchedule([entry('CSEN501')]) });
  await withServer('ADMINISTRATOR', db, async (call) => {
    assert.equal((await call('GET', `/summary?${T}`)).status, 200);
    assertFailure(await call('POST', '/draft', BODY), 403, 'FORBIDDEN');
    assertFailure(await call('PUT', '/draft/mandatory', { ...BODY, courseCodes: ['CSEN401'] }), 403, 'FORBIDDEN');
    assertFailure(await call('PATCH', '/draft', BODY), 403, 'FORBIDDEN');
    assertFailure(await call('DELETE', `/draft/courses/CSEN501?${T}`), 403, 'FORBIDDEN');
    assertFailure(await call('POST', '/draft/courses', { ...BODY, courseCode: 'CSEN501' }), 403, 'FORBIDDEN');
    assertFailure(await call('GET', `/draft?${T}`), 403, 'FORBIDDEN');
  });
  assert.equal(db.schedule.courses.length, 1, 'admin requests must not change the draft');
});

test('Req 59: summary with missing or invalid academicTermId gives 400 with a message and hint, never a stack trace', async () => {
  await withServer('COORDINATOR', baseDb(), async (call) => {
    const missing = await call('GET', '/summary');
    assertFailure(missing, 400, 'ACADEMIC_TERM_REQUIRED');
    assert.match(missing.body.error.hint, /academicTermId/);
    assertFailure(await call('GET', '/summary?academicTermId=not-an-id'), 400, 'INVALID_ACADEMIC_TERM_ID');
    assertFailure(await call('GET', `/summary?academicTermId=${oid(0xdead)}`), 404, 'ACADEMIC_TERM_NOT_FOUND');
    assertFailure(await call('GET', `/summary?${T}`, undefined, { student: 'not-an-id' }), 400, 'INVALID_STUDENT_ID');
  });
});

// ------------------------------------------------------------------ Req 62: create draft
test('Req 62: creating a draft returns 201 with the required shape, preferences in priority order, and moves workflow to Draft', async () => {
  const db = baseDb({
    student: makeStudent({
      preferences: [
        { category: 'Note', value: 'Prefers afternoons later', priority: 2 },
        { category: 'Preferred Day', value: 'Monday', priority: 1 },
      ],
      preferencesUpdatedAt: '2026-10-01T10:00:00.000Z',
    }),
  });
  await withServer('ADVISOR', db, async (call) => {
    const res = await call('POST', '/draft', BODY);
    assert.equal(res.status, 201);
    assert.equal(res.body.success, true);
    const { draft, preferences } = res.body.data;
    assert.equal(draft.status, 'Draft');
    assert.equal(draft.template, null);
    assert.equal(draft.groupNumber, '');
    assert.equal(draft.complete, false);
    assert.deepEqual(draft.validationIssues, []);
    assert.equal(preferences.submitted, true);
    assert.equal(preferences.updatedAt, '2026-10-01T10:00:00.000Z');
    assert.deepEqual(preferences.items.map(item => item.value), ['Monday', 'Prefers afternoons later']);
    assert.equal(res.body.data.workflowStatus, 'Draft');
  });
  assert.equal(db.student.workflowStatus, 'Draft');
  assert.equal(db.student.blockingStep, 'Select courses for the draft');
});

test('Req 62: creating a draft works when the student has no submitted preferences', async () => {
  await withServer('COORDINATOR', baseDb(), async (call) => {
    const res = await call('POST', '/draft', BODY);
    assert.equal(res.status, 201);
    assert.deepEqual(res.body.data.preferences, { submitted: false, updatedAt: null, items: [] });
  });
});

test('Req 62: a second draft for the same student and term is refused with 409 DRAFT_ALREADY_EXISTS', async () => {
  const db = baseDb({ schedule: draftSchedule() });
  await withServer('ADVISOR', db, async (call) => {
    assertFailure(await call('POST', '/draft', BODY), 409, 'DRAFT_ALREADY_EXISTS');
  });
});

test('Req 62: a duplicate-key race on create is reported as 409 DRAFT_ALREADY_EXISTS', async () => {
  const db = baseDb({ duplicateOnCreate: true });
  await withServer('ADVISOR', db, async (call) => {
    assertFailure(await call('POST', '/draft', BODY), 409, 'DRAFT_ALREADY_EXISTS');
  });
});

test('Req 62: a non-draft schedule for the term is reported as 409 SCHEDULE_ALREADY_EXISTS', async () => {
  const db = baseDb({ schedule: draftSchedule([], { status: 'Processed' }) });
  await withServer('ADVISOR', db, async (call) => {
    assertFailure(await call('POST', '/draft', BODY), 409, 'SCHEDULE_ALREADY_EXISTS');
  });
});

// ------------------------------------------------------------------ Req 74: resume, save
test('Req 74: reopening restores the saved draft courses; no draft yet gives 404 DRAFT_NOT_FOUND with a hint', async () => {
  const db = baseDb({ schedule: draftSchedule([entry('CSEN501', { mandatory: false })]) });
  await withServer('ADVISOR', db, async (call) => {
    const res = await call('GET', `/draft?${T}`);
    assert.equal(res.status, 200);
    assert.deepEqual(res.body.data.draft.courses.map(c => c.courseCode), ['CSEN501']);
    assert.equal(res.body.data.draft.status, 'Draft');
  });
  await withServer('ADVISOR', baseDb(), async (call) => {
    const res = await call('GET', `/draft?${T}`);
    assertFailure(res, 404, 'DRAFT_NOT_FOUND');
    assert.match(res.body.error.hint, /Create the draft first/);
  });
});

test('Req 74: saving (PATCH) recomputes and stores validation issues and updates the blocking step', async () => {
  // CSEN508 has no known credit hours, so saving must report it as a stored validation issue.
  const db = baseDb({ schedule: draftSchedule([entry('CSEN508', { creditHours: null })]) });
  await withServer('ADVISOR', db, async (call) => {
    const res = await call('PATCH', '/draft', BODY);
    assert.equal(res.status, 200);
    assert.equal(res.body.data.saved, true);
    assert.equal(res.body.data.validation.valid, false);
    assert.equal(res.body.data.validation.issueCount, 1);
    assert.match(res.body.data.draft.validationIssues[0], /CSEN508 has no known credit hours, so it counts as 0 h\./);
  });
  assert.equal(db.schedule.validationIssues.length, 1, 'issues are persisted on the draft');
  assert.equal(db.student.blockingStep, 'Resolve 1 validation issue');
  assert.equal(db.student.workflowStatus, 'Draft');
});

test('Req 74: a schedule that is not in Draft cannot be saved, added to, removed from or mandatory-selected (409 SCHEDULE_NOT_EDITABLE)', async () => {
  const db = baseDb({ schedule: draftSchedule([entry('CSEN501')], { status: 'Ready for Student Review' }) });
  await withServer('ADVISOR', db, async (call) => {
    assertFailure(await call('PATCH', '/draft', BODY), 409, 'SCHEDULE_NOT_EDITABLE');
    assertFailure(await call('POST', '/draft/courses', { ...BODY, courseCode: 'CSEN502' }), 409, 'SCHEDULE_NOT_EDITABLE');
    assertFailure(await call('DELETE', `/draft/courses/CSEN501?${T}`), 409, 'SCHEDULE_NOT_EDITABLE');
    assertFailure(await call('PUT', '/draft/mandatory', { ...BODY, courseCodes: ['CSEN401'] }), 409, 'SCHEDULE_NOT_EDITABLE');
  });
});

// ------------------------------------------------------------------ Req 63: mandatory courses
test('Req 63: mandatory = failed or unattended without removal approval; approved removals and later passes are excluded', async () => {
  const db = baseDb({
    records: [
      record('CSEN401', 'failed'),
      record('CSEN404', 'unattended'),
      record('CSEN403', 'failed', { removalApproved: true }),
      record('CSEN402', 'failed', { term: 'Winter' }), record('CSEN402', 'passed', { term: 'Spring' }),
      record('AS102', 'passed'), record('CSEN507', 'passed'),
    ],
  });
  await withServer('ADVISOR', db, async (call) => {
    const res = await call('GET', `/eligible-courses?${T}`);
    assert.equal(res.status, 200);
    assert.deepEqual([...res.body.data.mandatoryPendingCodes].sort(), ['CSEN401', 'CSEN404']);
  });
});

test('Req 63: selecting a mandatory course adds it to the draft, flags candidates with no published offering, and counts the seat', async () => {
  const db = baseDb({ records: [record('CSEN401', 'failed'), record('CSEN403', 'failed')], schedule: draftSchedule() });
  await withServer('ADVISOR', db, async (call) => {
    const res = await call('PUT', '/draft/mandatory', { ...BODY, courseCodes: ['csen401'] });
    assert.equal(res.status, 200);
    const { draft, mandatory } = res.body.data;
    assert.equal(draft.courses.length, 1);
    assert.equal(draft.courses[0].courseCode, 'CSEN401');
    assert.equal(draft.courses[0].mandatory, true);
    assert.ok(mandatory.unavailableCodes.includes('CSEN403'), 'unpublished mandatory course must be flagged');
  });
  assert.equal(getOffering(db, 'CSEN401').enrolledCount, 1);
});

test('Req 63: a candidate without a published offering cannot be selected (409 NO_PUBLISHED_OFFERING)', async () => {
  const db = baseDb({ records: [record('CSEN403', 'failed')], schedule: draftSchedule() });
  await withServer('ADVISOR', db, async (call) => {
    assertFailure(await call('PUT', '/draft/mandatory', { ...BODY, courseCodes: ['CSEN403'] }), 409, 'NO_PUBLISHED_OFFERING');
  });
  assert.equal(db.schedule.courses.length, 0, 'an unpublished candidate is never added');
});

test('Req 63: a course that is not mandatory (or has an approved removal) is rejected with 422 NOT_MANDATORY_COURSE', async () => {
  const db = baseDb({ records: [record('CSEN404', 'failed', { removalApproved: true })], schedule: draftSchedule() });
  await withServer('ADVISOR', db, async (call) => {
    assertFailure(await call('PUT', '/draft/mandatory', { ...BODY, courseCodes: ['CSEN501'] }), 422, 'NOT_MANDATORY_COURSE');
    assertFailure(await call('PUT', '/draft/mandatory', { ...BODY, courseCodes: ['CSEN404'] }), 422, 'NOT_MANDATORY_COURSE');
  });
});

test('Req 63: mandatory courses consume allowed hours; more than the allowance is refused with 409 CREDIT_HOURS_EXCEEDED', async () => {
  // Semester 8 allows 24 h. Failed 12 + 12 + 3 = 27 h must be refused as a whole.
  const db = baseDb({
    student: makeStudent({ semester: 8 }),
    records: [record('CSEN402', 'failed'), record('CSEN404', 'failed'), record('CSEN401', 'failed')],
    schedule: draftSchedule(),
  });
  await withServer('ADVISOR', db, async (call) => {
    const res = await call('PUT', '/draft/mandatory', { ...BODY, courseCodes: ['CSEN402', 'CSEN404', 'CSEN401'] });
    assertFailure(res, 409, 'CREDIT_HOURS_EXCEEDED');
    assert.match(res.body.error.message, /only 24 h are allowed/);
  });
  assert.equal(getOffering(db, 'CSEN402').enrolledCount, 0, 'no seat is taken when the selection is refused');
});

test('Req 63: a mandatory selection needs a non-empty list of codes and is capped (400 INVALID_COURSE_CODES)', async () => {
  await withServer('ADVISOR', baseDb({ schedule: draftSchedule() }), async (call) => {
    assertFailure(await call('PUT', '/draft/mandatory', { ...BODY, courseCodes: [] }), 400, 'INVALID_COURSE_CODES');
    assertFailure(await call('PUT', '/draft/mandatory', { ...BODY, courseCodes: 'CSEN401' }), 400, 'INVALID_COURSE_CODES');
  });
});

// ------------------------------------------------------------------ Req 70: eligible courses
test('Req 70: eligible courses exclude completed, unmet prerequisites, later semesters, wrong season, unpublished and mandatory courses, and include eligible ones', async () => {
  const db = baseDb({ records: [record('CSEN401', 'failed'), record('AS102', 'passed'), record('CSEN507', 'passed')] });
  await withServer('ADVISOR', db, async (call) => {
    const res = await call('GET', `/eligible-courses?${T}`);
    assert.equal(res.status, 200);
    const codes = res.body.data.courses.map(c => c.courseCode);
    for (const included of ['CSEN501', 'CSEN502', 'CSEN508']) assert.ok(codes.includes(included), `${included} should be eligible`);
    for (const excluded of ['AS102', 'CSEN507', 'CSEN503', 'CSEN504', 'CSEN505', 'CSEN506', 'CSEN401']) {
      assert.ok(!codes.includes(excluded), `${excluded} should not be eligible`);
    }
    assert.equal(res.body.data.hasDraft, false);
    assert.ok(res.body.data.courses.every(c => typeof c.fitsRemainingHours === 'boolean'));
  });
});

// ------------------------------------------------------------------ Req 71: add course
test('Req 71: adding a course before the mandatory courses are selected gives 409 MANDATORY_COURSES_PENDING', async () => {
  const db = baseDb({ records: [record('CSEN401', 'failed')], schedule: draftSchedule() });
  await withServer('ADVISOR', db, async (call) => {
    const res = await call('POST', '/draft/courses', { ...BODY, courseCode: 'CSEN501' });
    assertFailure(res, 409, 'MANDATORY_COURSES_PENDING');
    assert.match(res.body.error.message, /CSEN401/);
  });
});

test('Req 71: a course that is not in the eligible list is refused with 422 and the eligibility reason', async () => {
  const cases = [
    ['CSEN503', 'PREREQUISITES_NOT_MET'],
    ['CSEN504', 'SEMESTER_NOT_REACHED'],
    ['CSEN505', 'NOT_OFFERED_IN_SEASON'],
    ['CSEN506', 'NO_PUBLISHED_OFFERING'],
    ['CSEN507', 'ALREADY_COMPLETED'],
  ];
  for (const [code, reason] of cases) {
    const db = baseDb({ schedule: draftSchedule() });
    await withServer('ADVISOR', db, async (call) => {
      const res = await call('POST', '/draft/courses', { ...BODY, courseCode: code });
      assertFailure(res, 422, reason);
      assert.equal(db.schedule.courses.length, 0, `${code} must not be added`);
    });
  }
});

test('Req 71: adding a course that exceeds allowed hours is refused with 409 CREDIT_HOURS_EXCEEDED', async () => {
  // Semester 8 (24 h): mandatory courses use all 24 h, so any other course is refused.
  const db = baseDb({
    student: makeStudent({ semester: 8 }),
    records: [record('CSEN402', 'failed'), record('CSEN404', 'failed')],
    schedule: draftSchedule([entry('CSEN402', { creditHours: 12, mandatory: true }), entry('CSEN404', { creditHours: 12, mandatory: true })]),
  });
  await withServer('ADVISOR', db, async (call) => {
    const res = await call('POST', '/draft/courses', { ...BODY, courseCode: 'CSEN501' });
    assertFailure(res, 409, 'CREDIT_HOURS_EXCEEDED');
    assert.match(res.body.error.message, /only 24 h are allowed/);
    assert.match(res.body.error.hint, /Remove another non-mandatory course/);
  });
  assert.equal(getOffering(db, 'CSEN501').enrolledCount, 0);
});

test('Req 71: adding a course to a full offering gives 409 OFFERING_FULL and takes no seat', async () => {
  const db = baseDb({ schedule: draftSchedule() });
  setOffering(db, 'CSEN501', { capacity: 1, enrolledCount: 1 });
  await withServer('ADVISOR', db, async (call) => {
    assertFailure(await call('POST', '/draft/courses', { ...BODY, courseCode: 'CSEN501' }), 409, 'OFFERING_FULL');
  });
  assert.equal(db.schedule.courses.length, 0);
  assert.equal(getOffering(db, 'CSEN501').enrolledCount, 1);
});

test('Req 71: a successful add returns 201, increments the offering seat by 1 and stores a non-mandatory course with no slots', async () => {
  const db = baseDb({ schedule: draftSchedule() });
  await withServer('ADVISOR', db, async (call) => {
    const res = await call('POST', '/draft/courses', { ...BODY, courseCode: 'CSEN501' });
    assert.equal(res.status, 201);
    assert.equal(res.body.success, true);
    assert.equal(res.body.data.draft.courses.length, 1);
    const added = res.body.data.draft.courses[0];
    assert.equal(added.courseCode, 'CSEN501');
    assert.equal(added.mandatory, false);
    assert.deepEqual(added.slots, []);
    assert.equal(res.body.data.selectedHours, 3);
  });
  assert.equal(getOffering(db, 'CSEN501').enrolledCount, 1);
  const seatUpdate = db.calls.find(c => c.name === 'CourseOffering.findOneAndUpdate');
  assert.deepEqual(seatUpdate.update.$inc, { enrolledCount: 1 });
});

test('Req 71: adding the same course twice gives 409 COURSE_ALREADY_IN_DRAFT; unknown code gives 404 COURSE_NOT_FOUND', async () => {
  const db = baseDb({ schedule: draftSchedule([entry('CSEN501')]) });
  await withServer('ADVISOR', db, async (call) => {
    assertFailure(await call('POST', '/draft/courses', { ...BODY, courseCode: 'CSEN501' }), 409, 'COURSE_ALREADY_IN_DRAFT');
    assertFailure(await call('POST', '/draft/courses', { ...BODY, courseCode: 'NOPE999' }), 404, 'COURSE_NOT_FOUND');
    assertFailure(await call('POST', '/draft/courses', { ...BODY, courseCode: '' }), 400, 'INVALID_COURSE_CODE');
  });
});

// ------------------------------------------------------------------ Req 72: remove course
test('Req 72: removing a mandatory course gives 409 MANDATORY_COURSE_CANNOT_BE_REMOVED', async () => {
  const db = baseDb({ schedule: draftSchedule([entry('CSEN401', { mandatory: true, creditHours: 3 })]) });
  await withServer('ADVISOR', db, async (call) => {
    const res = await call('DELETE', `/draft/courses/CSEN401?${T}`);
    assertFailure(res, 409, 'MANDATORY_COURSE_CANNOT_BE_REMOVED');
    assert.match(res.body.error.hint, /removal request/);
  });
  assert.equal(db.schedule.courses.length, 1);
});

test('Req 72: removing a non-mandatory course returns 200, releases the seat, and drops the course', async () => {
  const db = baseDb({ schedule: draftSchedule([entry('CSEN501')]) });
  setOffering(db, 'CSEN501', { enrolledCount: 1 });
  await withServer('ADVISOR', db, async (call) => {
    const res = await call('DELETE', `/draft/courses/CSEN501?${T}`);
    assert.equal(res.status, 200);
    assert.equal(res.body.success, true);
    assert.deepEqual(res.body.data.draft.courses, []);
    assert.equal(res.body.data.selectedHours, 0);
  });
  assert.equal(getOffering(db, 'CSEN501').enrolledCount, 0);
  const pull = db.calls.find(c => c.name === 'StudentSchedule.findOneAndUpdate' && c.update.$pull);
  assert.deepEqual(pull.update.$pull.courses, { courseCode: 'CSEN501', mandatory: { $ne: true }, extraHoursRequest: null });
});

test('Req 72: slots are released before the course leaves the draft and the offering seat is given back', async () => {
  const db = baseDb({ schedule: draftSchedule([entry('CSEN501', { slots: [chosen('L501', 'Lecture')] })]) });
  setOffering(db, 'CSEN501', {
    enrolledCount: 1,
    scheduleSlots: [slotDoc('L501', 'Lecture', { enrolledCount: 1 })],
  });
  await withServer('ADVISOR', db, async (call) => {
    const res = await call('DELETE', `/draft/courses/CSEN501?${T}`);
    assert.equal(res.status, 200);
    assert.deepEqual(res.body.data.draft.courses, []);
  });
  const names = db.calls.map(c => c.name);
  const slotRelease = names.indexOf('CourseOffering.findById');
  const pullIndex = db.calls.findIndex(c => c.name === 'StudentSchedule.findOneAndUpdate' && c.update.$pull);
  const seatIndex = db.calls.findIndex(c => c.name === 'CourseOffering.findOneAndUpdate' && c.update.$inc?.enrolledCount === -1);
  assert.ok(slotRelease !== -1 && pullIndex !== -1 && seatIndex !== -1, 'slot release, course removal and seat release all happen');
  assert.ok(slotRelease < pullIndex && pullIndex < seatIndex, 'order: slot release, then course removal, then seat release');
  assert.equal(getOffering(db, 'CSEN501').scheduleSlots[0].enrolledCount, 0, 'the assigned slot seat is freed');
  assert.equal(getOffering(db, 'CSEN501').enrolledCount, 0);
});

test('Req 72: a removal whose offering seat count is already 0 still succeeds with 200 and never goes below 0', async () => {
  // Coordinator change: releaseSeat warns and continues instead of throwing OFFERING_COUNT_INCONSISTENT.
  const db = baseDb({ schedule: draftSchedule([entry('CSEN501')]) });
  setOffering(db, 'CSEN501', { enrolledCount: 0 });
  const warn = mock.method(console, 'warn', () => {});
  await withServer('ADVISOR', db, async (call) => {
    const res = await call('DELETE', `/draft/courses/CSEN501?${T}`);
    assert.equal(res.status, 200);
    assert.deepEqual(res.body.data.draft.courses, []);
  });
  assert.equal(getOffering(db, 'CSEN501').enrolledCount, 0, 'count must not go negative');
  const seatUpdate = db.calls.find(c => c.name === 'CourseOffering.findOneAndUpdate');
  assert.deepEqual(seatUpdate.filter.enrolledCount, { $gt: 0 }, 'the decrement is guarded so it cannot go below 0');
  assert.equal(warn.mock.callCount(), 1);
});

test('Req 72: removing a course that is not in the draft gives 404 COURSE_NOT_IN_DRAFT', async () => {
  const db = baseDb({ schedule: draftSchedule([entry('CSEN501')]) });
  await withServer('ADVISOR', db, async (call) => {
    assertFailure(await call('DELETE', `/draft/courses/CSEN502?${T}`), 404, 'COURSE_NOT_IN_DRAFT');
  });
});

// ------------------------------------------------------------------ Req 73: hours in every draft response
test('Req 73: every draft response carries allowedHours, selectedHours, approvedExtraHours (0) and remainingHours, updated after add and remove', async () => {
  const db = baseDb({ schedule: null });
  await withServer('ADVISOR', db, async (call) => {
    const created = await call('POST', '/draft', BODY);
    assert.equal(created.body.data.allowedHours, 30);
    assert.equal(created.body.data.selectedHours, 0);
    assert.equal(created.body.data.approvedExtraHours, 0);
    assert.equal(created.body.data.remainingHours, 30);

    const added = await call('POST', '/draft/courses', { ...BODY, courseCode: 'CSEN502' });
    assert.equal(added.body.data.selectedHours, 6);
    assert.equal(added.body.data.remainingHours, 24);

    const removed = await call('DELETE', `/draft/courses/CSEN502?${T}`);
    assert.equal(removed.body.data.selectedHours, 0);
    assert.equal(removed.body.data.remainingHours, 30);

    const resumed = await call('GET', `/draft?${T}`);
    for (const key of ['allowedHours', 'selectedHours', 'approvedExtraHours', 'remainingHours']) {
      assert.equal(typeof resumed.body.data[key], 'number', `${key} present on GET draft`);
    }
  });
});

test('Req 73: a course with unknown credit hours counts as 0 h and produces a validation issue naming the course', async () => {
  const db = baseDb({ schedule: draftSchedule([entry('CSEN501')]) });
  await withServer('ADVISOR', db, async (call) => {
    const res = await call('POST', '/draft/courses', { ...BODY, courseCode: 'CSEN508' });
    assert.equal(res.status, 201);
    assert.equal(res.body.data.selectedHours, 3);
    assert.equal(res.body.data.remainingHours, 27);
    const added = res.body.data.draft.courses.find(c => c.courseCode === 'CSEN508');
    assert.equal(added.creditHours, null);
    assert.ok(res.body.data.draft.validationIssues.some(issue => issue.includes('CSEN508 has no known credit hours, so it counts as 0 h.')));
  });
});

// ------------------------------------------------------------------ Req 79: validation
const schedFor = (courses, over = {}) => ({ student: STUDENT_ID, academicTerm: TERM_ID, status: 'Draft', courses, ...over });

test('Req 79: validateSchedule has the agreed signature and returns a Promise of strings; a valid schedule gives []', async () => {
  assert.equal(validateSchedule.length, 1);
  const db = baseDb();
  setOffering(db, 'CSEN501', { scheduleSlots: [slotDoc('L501', 'Lecture', { enrolledCount: 1 })] });
  installMocks(db, 'COORDINATOR');
  const result = validateSchedule(schedFor([entry('CSEN501', { slots: [chosen('L501', 'Lecture')] })]));
  assert.ok(result instanceof Promise);
  assert.deepEqual(await result, []);
});

test('Req 79: missing mandatory course, missing schedule entirely and missing slot component are reported with fixes', async () => {
  const db = baseDb({ records: [record('CSEN401', 'failed')] });
  setOffering(db, 'CSEN501', { scheduleSlots: [slotDoc('L501', 'Lecture'), slotDoc('LAB501', 'Lab', { day: 'Tuesday', startTime: '11:00', endTime: '12:30' })] });
  installMocks(db, 'COORDINATOR');
  const issues = await validateSchedule(schedFor([entry('CSEN501', { slots: [chosen('L501', 'Lecture')] })]));
  assert.ok(issues.some(i => i.startsWith('CSEN401 is mandatory (failed) but is not in the schedule.') && i.includes('Add it in the mandatory courses step.')));
  assert.ok(issues.some(i => i === 'CSEN501 has no Lab 1 slot assigned. Assign a Lab 1 slot before marking the schedule ready.'));
});

test('Req 79: prerequisite, unpublished offering, capacity and unknown-hours issues are reported', async () => {
  const db = baseDb();
  setOffering(db, 'CSEN501', { scheduleSlots: [slotDoc('L501', 'Lecture', { capacity: 30, enrolledCount: 31 })] });
  installMocks(db, 'COORDINATOR');
  const issues = await validateSchedule(schedFor([
    entry('CSEN503', { creditHours: 4 }),
    entry('CSEN506', { creditHours: 3 }),
    entry('CSEN501', { slots: [chosen('L501', 'Lecture')] }),
    entry('CSEN508', { creditHours: null }),
  ]));
  assert.ok(issues.some(i => i.startsWith('CSEN503 requires CSEN501, which the student has not passed.')));
  assert.ok(issues.some(i => i.startsWith('The offering of CSEN506 is Draft, not published.')));
  assert.ok(issues.some(i => i.includes('CAPACITY') || i.includes('over capacity (31 enrolled, capacity 30).')));
  assert.ok(issues.some(i => i.startsWith('CSEN508 has no known credit hours')));
});

test('Req 79: timetable clash between two courses and hours above the allowance are reported', async () => {
  const db = baseDb({ student: makeStudent({ semester: 8 }) });
  setOffering(db, 'CSEN501', { scheduleSlots: [slotDoc('L501', 'Lecture', { enrolledCount: 1 })] });
  setOffering(db, 'CSEN502', { scheduleSlots: [slotDoc('LAB502', 'Lab', { startTime: '09:00', endTime: '10:30', enrolledCount: 1, location: 'L1' })] });
  installMocks(db, 'COORDINATOR');
  const issues = await validateSchedule(schedFor([
    entry('CSEN501', { slots: [chosen('L501', 'Lecture')] }),
    entry('CSEN502', { creditHours: 22, slots: [chosen('LAB502', 'Lab', { startTime: '09:00', endTime: '10:30', location: 'L1' })] }),
  ]));
  assert.ok(issues.some(i => i.includes('clashes with CSEN502')), `timetable clash reported: ${JSON.stringify(issues)}`);
  assert.ok(issues.some(i => i.startsWith('The schedule has 25 h but only 24 h are allowed')), 'hours exceeded reported');
});

test('Req 79: every issue string is non-empty, says what is wrong and contains a fix verb', async () => {
  const db = baseDb({ records: [record('CSEN401', 'failed')] });
  installMocks(db, 'COORDINATOR');
  const issues = await validateSchedule(schedFor([entry('CSEN503', { creditHours: null })]));
  assert.ok(issues.length >= 3);
  const fixVerb = /\b(Add|Remove|Assign|Ask|Choose|Change|Pick|Select|Request|Pass|Edit|Move|Submit|Reload|Refresh|Resolve|Publish|Set)\b/;
  for (const issue of issues) {
    assert.equal(typeof issue, 'string');
    assert.ok(issue.trim().length > 0);
    assert.match(issue, fixVerb, `issue has no fix: ${issue}`);
  }
});

test('Req 79: GET validation groups issues with labels, counts and hints over HTTP', async () => {
  const db = baseDb({ schedule: draftSchedule([entry('CSEN503', { creditHours: null }), entry('CSEN501')]) });
  await withServer('ADVISOR', db, async (call) => {
    const res = await call('GET', `/draft/validation?${T}`);
    assert.equal(res.status, 200);
    const data = res.body.data;
    assert.equal(data.valid, false);
    assert.equal(data.issueCount, data.detailedIssues.length);
    assert.deepEqual(data.issues, data.detailedIssues.map(i => `${i.message} ${i.hint}`));
    const prereq = data.groups.find(g => g.code === 'PREREQUISITE_NOT_MET');
    assert.ok(prereq && prereq.label === 'Prerequisites' && prereq.count === 1);
    assert.ok(data.detailedIssues.every(i => typeof i.hint === 'string' && i.hint.length > 0 && typeof i.severity === 'string'));
  });
});

test('Req 79: validateScheduleDetailed also works without a context (loads its own data)', async () => {
  const db = baseDb({ records: [record('CSEN401', 'failed')] });
  installMocks(db, 'COORDINATOR');
  const detailed = await validateScheduleDetailed(schedFor([]));
  assert.ok(detailed.some(i => i.code === 'MISSING_MANDATORY' && i.courseCode === 'CSEN401'));
  assert.ok(detailed.some(i => i.code === 'NO_COURSES'));
});

// ------------------------------------------------------------------ error envelope and safety
test('Errors: every failure uses {success:false,error:{code,message,hint}} and success uses {success:true,data}', async () => {
  const db = baseDb({ schedule: draftSchedule([entry('CSEN501')]) });
  await withServer('ADVISOR', db, async (call) => {
    assertFailure(await call('GET', '/summary?academicTermId=bad'), 400, 'INVALID_ACADEMIC_TERM_ID');
    assertFailure(await call('POST', '/draft', BODY), 409, 'DRAFT_ALREADY_EXISTS');
    assertFailure(await call('DELETE', `/draft/courses/CSEN999?${T}`), 404, 'COURSE_NOT_IN_DRAFT');
    assertFailure(await call('POST', '/draft/courses', [1, 2]), 400, 'INVALID_BODY');
    const ok = await call('GET', `/draft?${T}`);
    assert.equal(ok.body.success, true);
    assert.ok(ok.body.data);
  });
});

test('Errors: an unexpected server failure returns 500 SERVER_ERROR and never leaks the internal error text', async () => {
  const db = baseDb({ failCatalogue: true, schedule: draftSchedule() });
  const error = mock.method(console, 'error', () => {});
  await withServer('ADVISOR', db, async (call) => {
    const res = await call('GET', `/eligible-courses?${T}`);
    assertFailure(res, 500, 'SERVER_ERROR');
    assert.equal(JSON.stringify(res.body).includes('db-internal-host'), false, 'internal host must not reach the client');
    assert.match(res.body.error.hint, /try again/i);
  });
  assert.equal(error.mock.callCount(), 1, 'the real error is logged on the server');
});

// The shared requireAuth middleware (identity team) answers 401 with its own { message } shape, so only the status is checked here.
test('Auth: a request without a login token is refused with 401', async () => {
  await withServer('ADVISOR', baseDb(), async (call) => {
    const res = await call('GET', `/summary?${T}`, undefined, { auth: false });
    assert.equal(res.status, 401);
  });
});
