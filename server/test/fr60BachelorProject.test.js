// FR60: Bachelor Project with up to 4 additional courses (max 2 Core, max 2 Humanities) that go through the REAL
// extra-hours request workflow (Reqs 83-95). All database access is mocked; no real database is touched.
import { test, afterEach, mock } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import mongoose from 'mongoose';
import express from 'express';
import jwt from 'jsonwebtoken';
import router from '../routes/advisingScheduleRoutes.js';
import {
  classifyCourse, normalizeProjectSeason, requireProjectSeason, findProjectTerm, countSelection,
  additionalCoursesUsable, activationBlocker, isRecognisedHumanities, BachelorProjectError,
} from '../services/bachelorProject.js';
import { bachelorEligibility } from '../services/advisingAllowance.js';
import { evaluateCourseEligibility } from '../services/advisingEligibility.js';
import { saveButtonState } from '../../client/src/advising/bachelorProjectState.js';
import Student from '../models/Student.js';
import User from '../models/User.js';
import CourseRecord from '../models/CourseRecord.js';
import Course from '../models/Course.js';
import CourseOffering from '../models/CourseOffering.js';
import StudentSchedule from '../models/StudentSchedule.js';
import AcademicTerm from '../models/AcademicTerm.js';
import ExtraHoursRequest from '../models/ExtraHoursRequest.js';
import { RevokedToken } from '../models/RevokedToken.js';

afterEach(() => mock.restoreAll());

test('a closed FR60 request can be resubmitted with the saved course selection', () => {
  const state = { editable: true, unsaved: false, requestMissing: false, resubmit: true,
    eligible: true, season: 'Winter', hasProjectTerm: true, overLimit: false,
    probationWithCourses: false, busy: false,
    totals: { missingCreditHours: [] } };
  assert.equal(saveButtonState(state).disabled, false);
  assert.equal(saveButtonState({ ...state, resubmit: false }).disabled, true);
  assert.equal(saveButtonState({ ...state, totals: { missingCreditHours: ['CSEN 701'] } }).disabled, true);
});

const oid = (n) => n.toString(16).padStart(24, '0');
const STUDENT_ID = oid(1);
const ADVISOR_ID = oid(0x10);
const OTHER_ADVISOR_ID = oid(0x11);
const COORDINATOR_ID = oid(0x12);
const ids = new Map();
const idFor = (key) => { if (!ids.has(key)) ids.set(key, oid(0x1000 + ids.size)); return ids.get(key); };
const query = (value) => {
  const q = { select: () => q, populate: () => q, sort: () => q, lean: () => q, session: () => q, limit: () => q, then: (ok, ko) => Promise.resolve(value).then(ok, ko) };
  return q;
};
const clone = (value) => (value == null ? value : structuredClone(value));

// Terms. Convention: a term is named after the calendar year in which it starts.
const T = {
  spring27: { _id: oid(0xa0), name: 'Spring 2027', termStart: new Date('2027-02-06') },
  winter27: { _id: oid(0xa1), name: 'Winter 2027', termStart: new Date('2027-09-18') },
  spring28: { _id: oid(0xa2), name: 'Spring 2028', termStart: new Date('2028-02-05') },
  summer28: { _id: oid(0xa3), name: 'Summer 2028', termStart: new Date('2028-07-01') },
  winter28: { _id: oid(0xa4), name: 'Winter 2028', termStart: new Date('2028-09-16') },
};

const makeStudent = (over = {}) => ({
  _id: STUDENT_ID, studentId: '64-12345', fullName: 'Bachelor Student', email: 'bachelor@student.guc.edu.eg',
  type: 'Advising', major: 'CS', faculty: 'MET', semester: 8, gpa: 2.1, standing: 'Good Academic Standing',
  workflowStatus: 'Draft', blockingStep: '', preferences: [], advisor: { _id: ADVISOR_ID, fullName: 'Dr. Advisor' }, ...over,
});

const course = (code, over = {}) => ({
  _id: idFor(`course:${code}`), code, name: `${code} course`, creditHours: 2, type: 'core', major: 'CS',
  recommendedSemester: null, offeringSeason: null, prerequisites: [], curriculumPlacements: [], ...over,
});
const placed = (semester, scope = 'Common') => ({ curriculumPlacements: [{ semester, scope, worksheetRow: 1 }] });

// FR59 requirements: the four English courses and the semester 1-6 courses.
const REQUIRED = [
  course('AS 102', { name: 'Academic English', type: 'huma', ...placed(1) }), course('SM 101', { name: 'English for Academic Purposes', type: 'huma', ...placed(2) }),
  course('CPS 402', { name: 'Communication & Presentation Skills', type: 'huma', ...placed(4) }), course('RPW 401', { name: 'Research Paper Writing', type: 'huma', ...placed(4) }),
  course('CSEN 102', placed(1)), course('CSEN 601', placed(6)),
];
// Courses that can be taken with the project. Credit hours are kept small so the existing extra-hours limit
// (34 hours in total) is not what these tests exercise.
const CANDIDATES = [
  course('CSEN 701'), course('CSEN 702', { prerequisites: ['CSEN 601'] }), course('CSEN 703'),
  course('DE 303', { name: 'German 3', type: 'huma' }), course('DE 404', { name: 'German 4', type: 'huma' }),
  course('SEMR 1001', { name: 'Seminar', type: 'huma' }),
  course('MNGT 602', { name: 'Introduction to Management', type: 'huma' }),
  course('HUMA 1001', { name: 'Project Management', type: 'huma', ...placed(10) }),
];
const OTHER = [
  course('CSEN 710', { type: 'elective' }), // not Core or Humanities
  course('CSEN 799', { type: null }), // unclassified
  course('ENGL 900', { name: 'Advanced English', type: 'huma' }), // 'huma' but not an FR60 Humanities course
  course('CSEN 704', { prerequisites: ['CSEN 999'] }), // prerequisite not passed
  course('CSEN 708', { prerequisites: ['CSEN 601'] }), // prerequisite passed, so available to this student
  course('DMET 901', { ...placed(9, 'DMET') }), // other major's curriculum
  course('CSEN 705'), // offering only open to DMET
  course('CSEN 706'), // unpublished offering
  course('CSEN 707'), // no offering at all
];
const PASSED = REQUIRED.map((c) => c.code);
const record = (code, status) => ({ _id: idFor(`record:${code}`), student: STUDENT_ID, courseCode: code, courseName: code, creditHours: 2, semester: 3, academicYear: '2025-2026', term: 'Winter', status, grade: null, removalApproved: false });

const offeringFor = (code, term, over = {}) => ({ _id: idFor(`offering:${code}:${term._id}`), course: idFor(`course:${code}`), academicTerm: term._id, status: 'Open', capacity: 60, enrolledCount: 0, eligibleMajors: [], eligibleCohorts: [], scheduleSlots: [], ...over });
const offeringsIn = (term) => [
  ...CANDIDATES.map((c) => offeringFor(c.code, term)),
  ...['CSEN 710', 'CSEN 799', 'ENGL 900', 'CSEN 704', 'CSEN 708', 'DMET 901'].map((code) => offeringFor(code, term)),
  offeringFor('CSEN 705', term, { eligibleMajors: ['DMET'] }),
  offeringFor('CSEN 706', term, { status: 'Draft' }),
];
const offId = (code, term) => idFor(`offering:${code}:${term._id}`);

const draft = (term, over = {}) => ({ _id: idFor(`schedule:${term._id}`), student: STUDENT_ID, academicTerm: term._id, status: 'Draft', template: null, groupNumber: '', complete: false, validationIssues: [], courses: [], bachelorProject: null, ...over });

const baseDb = (over = {}) => ({
  student: makeStudent(),
  terms: Object.values(T),
  records: PASSED.map((code) => record(code, 'passed')),
  catalogue: [...REQUIRED, ...CANDIDATES, ...OTHER],
  offerings: [T.winter27, T.spring28, T.winter28, T.spring27].flatMap(offeringsIn),
  schedules: [draft(T.winter27)],
  requests: [],
  studentUpdates: [],
  ...over,
});

function installMocks(db, account) {
  const matches = (doc, filter) => Object.entries(filter).every(([key, value]) => {
    if (value && typeof value === 'object' && !Array.isArray(value) && !(value instanceof Date) && !mongoose.isValidObjectId(value)) {
      if ('$in' in value) return value.$in.map(String).includes(String(doc[key]));
      if ('$ne' in value) return String(doc[key]) !== String(value.$ne);
      return true;
    }
    if (value === null) return doc[key] === null || doc[key] === undefined;
    return String(doc[key]) === String(value);
  });
  mock.method(RevokedToken, 'exists', async () => null);
  mock.method(User, 'findById', () => query(account));
  mock.method(Student, 'findOne', () => query(clone(db.student)));
  mock.method(Student, 'findById', () => query(clone(db.student)));
  mock.method(Student, 'updateOne', async (filter, update) => { db.studentUpdates.push(update); return { acknowledged: true }; });
  mock.method(AcademicTerm, 'findById', (id) => query(clone(db.terms.find((t) => String(t._id) === String(id)) || null)));
  mock.method(AcademicTerm, 'find', () => query(clone(db.terms)));
  mock.method(CourseRecord, 'find', () => query(clone(db.records)));
  mock.method(Course, 'find', () => query(clone(db.catalogue)));
  mock.method(CourseOffering, 'find', (filter) => query(clone(db.offerings.filter((o) => String(o.academicTerm) === String(filter.academicTerm)))));
  mock.method(StudentSchedule, 'findOne', (filter) => query(clone(db.schedules.find((s) => matches(s, filter)) || null)));
  mock.method(StudentSchedule, 'findOneAndUpdate', (filter, update) => {
    const s = db.schedules.find((x) => matches(x, filter));
    if (!s) return query(null);
    if (update.$set) Object.assign(s, clone(update.$set));
    return query(clone(s));
  });
  mock.method(ExtraHoursRequest, 'findById', (id) => query(clone(db.requests.find((r) => String(r._id) === String(id)) || null)));
  mock.method(ExtraHoursRequest, 'findOne', (filter) => query(clone(db.requests.find((r) => matches(r, filter)) || null)));
  mock.method(ExtraHoursRequest, 'create', async (docs) => {
    const created = docs.map((doc) => {
      // Validate against the real schema so FR60 sends a request the workflow accepts.
      const instance = new ExtraHoursRequest(doc);
      const invalid = instance.validateSync();
      if (invalid) throw invalid;
      const stored = { ...clone(doc), _id: idFor(`request:${db.requests.length}`), createdAt: new Date() };
      db.requests.push(stored);
      return stored;
    });
    return created;
  });
  mock.method(ExtraHoursRequest, 'findOneAndUpdate', (filter, update) => {
    const r = db.requests.find((x) => matches(x, filter));
    if (!r) return query(null);
    if (update.$set) Object.assign(r, clone(update.$set));
    if (update.$push?.statusHistory) r.statusHistory = [...(r.statusHistory || []), clone(update.$push.statusHistory)];
    return query(clone(r));
  });
  mock.method(mongoose, 'startSession', async () => ({ withTransaction: async (fn) => fn(), endSession: async () => {} }));
}

const ACCOUNTS = {
  ADVISOR: { _id: ADVISOR_ID, role: 'ADVISOR', email: 'advisor@guc.edu.eg', fullName: 'Dr. Advisor', accountStatus: 'ACTIVE' },
  OTHER_ADVISOR: { _id: OTHER_ADVISOR_ID, role: 'ADVISOR', email: 'other@guc.edu.eg', fullName: 'Dr. Other', accountStatus: 'ACTIVE' },
  COORDINATOR: { _id: COORDINATOR_ID, role: 'COORDINATOR', email: 'coordinator@guc.edu.eg', fullName: 'Coordinator', accountStatus: 'ACTIVE' },
  ADMINISTRATOR: { _id: oid(0x13), role: 'ADMINISTRATOR', email: 'admin@guc.edu.eg', fullName: 'Admin', accountStatus: 'ACTIVE' },
};

async function withServer(who, db, run) {
  process.env.JWT_SECRET = randomBytes(32).toString('hex');
  process.env.JWT_EXPIRES_IN = '1h';
  const account = ACCOUNTS[who];
  installMocks(db, account);
  const app = express();
  app.use(express.json());
  app.use('/api/advising-schedules', router);
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const origin = `http://127.0.0.1:${server.address().port}/api/advising-schedules/${STUDENT_ID}`;
  const token = jwt.sign({ id: account._id, role: account.role }, process.env.JWT_SECRET, { expiresIn: '1h' });
  const call = async (method, path, body) => {
    const headers = { Authorization: `Bearer ${token}` };
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    const res = await fetch(`${origin}${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: res.status, body: await res.json() };
  };
  try { await run(call, db); } finally { server.closeAllConnections(); await new Promise((resolve) => server.close(resolve)); }
}

const termQ = (term = T.winter27) => `academicTermId=${term._id}`;
const put = (call, season, codes = [], { draftTerm = T.winter27, projectTerm, graduating = true } = {}) => {
  const target = projectTerm || (season === 'Spring' ? T.spring28 : T.winter27);
  return call('PUT', '/bachelor-project', { academicTermId: draftTerm._id, season, additionalOfferingIds: codes.map((c) => offId(c, target)), graduatingWithinOneYear: graduating });
};
const get = (call, term = T.winter27) => call('GET', `/bachelor-project?${termQ(term)}`);
const fails = (res, status, code) => {
  assert.equal(res.status, status, `expected ${status}, got ${res.status}: ${JSON.stringify(res.body)}`);
  assert.equal(res.body.success, false);
  assert.equal(res.body.error.code, code);
  assert.ok(res.body.error.message);
  assert.ok(res.body.error.hint);
  assert.equal(JSON.stringify(res.body).includes('    at '), false);
};

// ======================================================================== pure rules
test('classification: core -> Core; FR60 Humanities only for German, Seminar, Introduction to Management, Project Management', () => {
  assert.equal(classifyCourse({ type: 'core', code: 'CSEN 701' }), 'Core');
  for (const c of [{ code: 'DE 404', name: 'German 4' }, { code: 'X 1', name: 'Seminar' }, { code: 'MNGT 601', name: 'Introduction to Management' }, { code: 'HUMA 1001', name: 'Project Management' }]) {
    assert.equal(classifyCourse({ ...c, type: 'huma' }), 'Humanities', c.name);
    assert.equal(isRecognisedHumanities(c), true);
  }
  assert.equal(classifyCourse({ type: 'huma', code: 'ENGL 900', name: 'Advanced English' }), null, 'other huma courses are not FR60 Humanities');
  assert.equal(classifyCourse({ type: 'huma', code: 'RPW 401', name: 'Research Paper Writing' }), null);
  assert.equal(classifyCourse({ type: 'elective', code: 'CSEN 710' }), null);
  assert.equal(classifyCourse({ type: null, code: 'DE 999', name: 'German 9' }), null, 'a missing type is never guessed');
});

test('seasons: only Winter or Spring', () => {
  assert.equal(normalizeProjectSeason('winter'), 'Winter');
  assert.equal(normalizeProjectSeason('SPRING'), 'Spring');
  assert.equal(normalizeProjectSeason('Summer'), null);
  assert.throws(() => requireProjectSeason('Summer'), (e) => e instanceof BachelorProjectError && e.code === 'INVALID_PROJECT_SEASON');
});

test('project term: the draft term for its own season, else the next later term of that season, never an older one', () => {
  const terms = Object.values(T);
  assert.equal(findProjectTerm(terms, 'Winter', T.winter27), T.winter27);
  assert.equal(findProjectTerm(terms, 'Spring', T.winter27), T.spring28, 'Spring 2027 is older and is ignored');
  assert.equal(findProjectTerm(terms, 'Winter', T.spring28), T.winter28);
  assert.equal(findProjectTerm([T.spring27, T.winter27], 'Spring', T.winter27), null);
  assert.equal(findProjectTerm(terms, 'Winter', { ...T.summer28 }), T.winter28);
});

test('activation is decided only by the real request and schedule', () => {
  const courses = [{ courseCode: 'CSEN 701' }];
  const request = (coordinatorDecision, settlementStatus) => ({ _id: 'r1', coordinatorDecision, settlementStatus });
  const lockedSchedule = { courses: [{ courseCode: 'CSEN 701', extraHoursRequest: 'r1' }] };
  assert.equal(additionalCoursesUsable(request('Pending', 'Unsettled'), lockedSchedule, courses), false, 'pending approval');
  assert.equal(additionalCoursesUsable(request('Approved', 'Unsettled'), lockedSchedule, courses), false, 'approved, not paid');
  assert.equal(additionalCoursesUsable(request('Pending', 'Settled'), lockedSchedule, courses), false, 'paid, not approved');
  assert.equal(additionalCoursesUsable(request('Rejected', 'Settled'), lockedSchedule, courses), false);
  assert.equal(additionalCoursesUsable(request('Approved', 'Settled'), { courses: [] }, courses), false, 'not activated into the schedule');
  assert.equal(additionalCoursesUsable(request('Approved', 'Settled'), lockedSchedule, courses), true, 'approved, paid and activated');
  assert.equal(additionalCoursesUsable(request('Approved', 'Deferred'), lockedSchedule, courses), true, 'the workflow\'s next-installment option');
  assert.match(activationBlocker(request('Pending', 'Unsettled'), false), /approve/);
  assert.match(activationBlocker(request('Approved', 'Unsettled'), false), /pay/);
});

// ======================================================================== eligibility
test('eligible bachelor student: Winter project with 2 Core + 2 Humanities creates a real pending extra-hours request', async () => {
  await withServer('ADVISOR', baseDb(), async (call, db) => {
    const res = await put(call, 'Winter', ['CSEN 701', 'CSEN 702', 'DE 303', 'DE 404']);
    assert.equal(res.status, 201, JSON.stringify(res.body));
    const { project, eligibility } = res.body.data;
    assert.equal(eligibility.eligible, true);
    assert.equal(project.season, 'Winter');
    assert.equal(project.academicTerm.name, 'Winter 2027');
    assert.deepEqual(project.counts, { core: 2, humanities: 2, total: 4, limits: { core: 2, humanities: 2, total: 4 } });
    assert.equal(res.body.data.extraHoursAction, 'create');
    // The real request.
    assert.equal(db.requests.length, 1);
    const request = db.requests[0];
    assert.equal(String(request.student), STUDENT_ID);
    assert.equal(String(request.advisor), ADVISOR_ID);
    assert.equal(String(request.academicTerm), T.winter27._id);
    assert.deepEqual(request.courses.map((c) => c.courseCode), ['CSEN701', 'CSEN702', 'DE303', 'DE404']);
    assert.equal(request.requestedHours, 8, 'sum of the catalogue credit hours');
    assert.equal(request.coordinatorDecision, 'Pending');
    assert.equal(request.settlementStatus, 'Unsettled');
    assert.equal(request.statusHistory[0].status, 'Submitted');
    assert.equal(String(db.schedules[0].bachelorProject.extraHoursRequest), String(request._id));
    assert.deepEqual(db.studentUpdates.at(-1), { $set: { pendingRequestType: 'Extra Hours' } });
    // Shown with its actual status; not usable yet.
    assert.equal(project.extraHoursRequest.coordinatorDecision, 'Pending');
    assert.equal(project.extraHoursRequest.displayStatus, 'Pending');
    assert.equal(project.additionalCoursesUsable, false);
    assert.equal(db.schedules[0].courses.length, 0, 'the usable schedule is untouched');
  });
});

test('ineligible bachelor student is refused with the FR59 reason; FR59 rules are unchanged', async () => {
  const records = PASSED.filter((c) => c !== 'CSEN 601').map((code) => record(code, 'passed')).concat(record('CSEN 601', 'unattended'));
  await withServer('COORDINATOR', baseDb({ records }), async (call, db) => {
    const view = await get(call);
    assert.equal(view.body.data.eligibility.eligible, false);
    fails(await put(call, 'Winter'), 422, 'BACHELOR_NOT_ELIGIBLE');
    assert.equal(db.requests.length, 0);
  });
  const catalogue = [...REQUIRED, ...CANDIDATES];
  assert.equal(bachelorEligibility({ student: { major: 'CS' }, records: PASSED.map((c) => record(c, 'passed')), catalogue }).eligible, true);
  assert.equal(bachelorEligibility({ student: { major: 'CS' }, records: PASSED.filter((c) => c !== 'RPW 401').map((c) => record(c, 'passed')), catalogue }).eligible, false);
});

// ======================================================================== seasons
test('Spring project planned on a Winter draft uses the next Spring term and its offerings', async () => {
  await withServer('ADVISOR', baseDb(), async (call, db) => {
    const res = await put(call, 'Spring', ['DE 404']);
    assert.equal(res.status, 201, JSON.stringify(res.body));
    assert.equal(res.body.data.project.academicTerm.name, 'Spring 2028');
    assert.equal(String(db.requests[0].academicTerm), T.spring28._id, 'the request is for the project term');
    assert.equal(String(db.schedules[0].bachelorProject.additionalCourses[0].offeringId), offId('DE 404', T.spring28));
    // A Winter-term offering is not accepted for a Spring project.
    fails(await call('PUT', '/bachelor-project', { academicTermId: T.winter27._id, season: 'Spring', additionalOfferingIds: [offId('DE 404', T.winter27)], graduatingWithinOneYear: true }), 422, 'OFFERING_NOT_IN_PROJECT_TERM');
  });
});

test('Winter project planned on a Spring draft uses the next Winter term', async () => {
  await withServer('COORDINATOR', baseDb({ schedules: [draft(T.spring28)] }), async (call) => {
    const view = (await get(call, T.spring28)).body.data;
    assert.equal(view.seasons.Winter.academicTerm.name, 'Winter 2028');
    assert.equal(view.seasons.Spring.academicTerm.name, 'Spring 2028');
    const res = await put(call, 'Winter', ['CSEN 703'], { draftTerm: T.spring28, projectTerm: T.winter28 });
    assert.equal(res.status, 201, JSON.stringify(res.body));
    assert.equal(res.body.data.project.academicTerm.name, 'Winter 2028');
  });
});

test('Spring project on a Spring draft, saved and read back', async () => {
  await withServer('ADVISOR', baseDb({ schedules: [draft(T.spring28)] }), async (call) => {
    assert.equal((await put(call, 'Spring', ['DE 303'], { draftTerm: T.spring28, projectTerm: T.spring28 })).status, 201);
    const view = (await get(call, T.spring28)).body.data;
    assert.equal(view.project.season, 'Spring');
    assert.equal(view.project.academicTerm.name, 'Spring 2028');
    assert.deepEqual(view.project.additionalCourses.map((c) => c.courseCode), ['DE 303']);
  });
});

test('no suitable term for the season is reported, never guessed; Summer is rejected', async () => {
  await withServer('ADVISOR', baseDb({ terms: [T.spring27, T.winter27] }), async (call, db) => {
    const view = (await get(call)).body.data;
    assert.equal(view.seasons.Spring.academicTerm, null);
    assert.match(view.seasons.Spring.note, /No Spring academic term/);
    fails(await call('PUT', '/bachelor-project', { academicTermId: T.winter27._id, season: 'Spring', additionalOfferingIds: [] }), 422, 'PROJECT_TERM_NOT_FOUND');
    fails(await put(call, 'Summer'), 400, 'INVALID_PROJECT_SEASON');
    assert.equal(db.schedules[0].bachelorProject, null);
  });
});

test('the project can be saved without additional courses (no extra-hours request)', async () => {
  await withServer('ADVISOR', baseDb(), async (call, db) => {
    const res = await put(call, 'Winter', [], { graduating: false });
    assert.equal(res.status, 201);
    assert.equal(res.body.data.project.extraHoursRequest, null);
    assert.equal(db.requests.length, 0);
  });
});

// ======================================================================== limits and course rules
test('at most 2 Core: two pass, three are refused', async () => {
  await withServer('ADVISOR', baseDb(), async (call, db) => {
    assert.equal((await put(call, 'Winter', ['CSEN 701', 'CSEN 702'])).status, 201);
    const res = await put(call, 'Winter', ['CSEN 701', 'CSEN 702', 'CSEN 703']);
    fails(res, 422, 'TOO_MANY_CORE_COURSES');
    assert.equal(res.body.error.details.core, 3);
    assert.equal(db.requests.length, 1, 'no extra request for a refused selection');
  });
});

test('at most 2 Humanities: two pass, three are refused', async () => {
  await withServer('ADVISOR', baseDb(), async (call) => {
    assert.equal((await put(call, 'Winter', ['DE 303', 'SEMR 1001'])).status, 201);
    fails(await put(call, 'Winter', ['DE 303', 'SEMR 1001', 'MNGT 602']), 422, 'TOO_MANY_HUMANITIES_COURSES');
  });
});

test('at most 4 courses in total', async () => {
  await withServer('ADVISOR', baseDb(), async (call) => {
    assert.equal((await put(call, 'Winter', ['CSEN 701', 'CSEN 703', 'DE 404', 'MNGT 602'])).status, 201);
    const res = await put(call, 'Winter', ['CSEN 701', 'CSEN 702', 'CSEN 703', 'DE 303', 'DE 404']);
    fails(res, 422, 'TOO_MANY_ADDITIONAL_COURSES');
    assert.match(res.body.error.message, /at most 4/);
  });
});

test('every FR60 Humanities course is accepted: German, Seminar, Introduction to Management, Project Management', async () => {
  // Project Management is placed in semester 10, so (with no explicit offering season) it runs in Spring.
  for (const [season, pair] of [['Winter', ['DE 303', 'DE 404']], ['Winter', ['SEMR 1001', 'MNGT 602']], ['Spring', ['HUMA 1001']]]) {
    await withServer('ADVISOR', baseDb({ student: makeStudent({ semester: pair.includes('HUMA 1001') ? 10 : 8 }) }), async (call) => {
      const res = await put(call, season, pair);
      assert.equal(res.status, 201, JSON.stringify(res.body));
      assert.ok(res.body.data.project.additionalCourses.every((c) => c.category === 'Humanities'));
    });
  }
});

test('Bachelor Project courses obey the same semester eligibility as draft courses', async () => {
  const student = makeStudent({ semester: 7 });
  const pm = CANDIDATES.find((c) => c.code === 'HUMA 1001');
  const ctx = { student, term: T.winter27, passed: new Set(PASSED.map((c) => c.replace(/\s+/g, ''))), latestAttempts: new Map(), offeringByCourseId: new Map([[pm._id, offeringFor('HUMA 1001', T.winter27)]]) };
  assert.equal(evaluateCourseEligibility(pm, ctx).code, 'SEMESTER_NOT_REACHED');
  await withServer('ADVISOR', baseDb({ student }), async (call) => {
    const view = (await get(call)).body.data;
    assert.ok(!view.seasons.Spring.candidates.some((c) => c.courseCode === 'HUMA 1001'));
    fails(await put(call, 'Spring', ['HUMA 1001']), 422, 'SEMESTER_NOT_REACHED');
  });
  await withServer('ADVISOR', baseDb({ student: makeStudent({ semester: 10 }) }), async (call) => {
    const view = (await get(call)).body.data;
    assert.ok(view.seasons.Spring.candidates.some((c) => c.courseCode === 'HUMA 1001' && c.semester === 10));
    assert.equal((await put(call, 'Spring', ['HUMA 1001'])).status, 201);
    fails(await put(call, 'Winter', ['HUMA 1001']), 422, 'NOT_OFFERED_IN_SEASON');
  });
});

test('invalid classification, missing/unpublished offering, prerequisite, wrong major and duplicates are refused', async () => {
  await withServer('ADVISOR', baseDb(), async (call, db) => {
    fails(await put(call, 'Winter', ['CSEN 710']), 422, 'INVALID_COURSE_CLASSIFICATION');
    fails(await put(call, 'Winter', ['CSEN 799']), 422, 'INVALID_COURSE_CLASSIFICATION');
    fails(await put(call, 'Winter', ['ENGL 900']), 422, 'INVALID_COURSE_CLASSIFICATION');
    fails(await put(call, 'Winter', ['CSEN 706']), 422, 'NO_PUBLISHED_OFFERING');
    fails(await put(call, 'Winter', ['CSEN 704']), 422, 'PREREQUISITES_NOT_MET');
    fails(await put(call, 'Winter', ['DMET 901']), 422, 'NOT_REMAINING_COURSE');
    fails(await put(call, 'Winter', ['CSEN 705']), 422, 'OFFERING_NOT_FOR_MAJOR');
    fails(await put(call, 'Winter', ['CSEN 707']), 422, 'OFFERING_NOT_IN_PROJECT_TERM', 'a course with no offering has no id to select');
    fails(await put(call, 'Winter', ['CSEN 701', 'CSEN 701']), 400, 'DUPLICATE_COURSE_SELECTION');
    fails(await call('PUT', '/bachelor-project', { academicTermId: T.winter27._id, season: 'Winter', additionalOfferingIds: ['not-an-id'] }), 400, 'INVALID_COURSE_SELECTION');
    fails(await call('PUT', '/bachelor-project', { academicTermId: T.winter27._id, season: 'Winter', additionalOfferingIds: 'CSEN 701' }), 400, 'INVALID_COURSE_SELECTION');
    assert.equal(db.requests.length, 0);
    const listed = (await get(call)).body.data.seasons.Winter.candidates.map((c) => c.courseCode);
    for (const code of ['CSEN 710', 'CSEN 799', 'ENGL 900', 'CSEN 706', 'CSEN 704', 'DMET 901', 'CSEN 705', 'CSEN 707']) assert.ok(!listed.includes(code), code);
    assert.ok(listed.includes('CSEN 702'), 'a remaining course with a passed prerequisite is available');
    assert.ok(listed.includes('CSEN 708'), 'a second dependent course with a passed prerequisite is available');
  });
});

test('the browser cannot inject categories or eligibility: the server re-reads the catalogue', async () => {
  await withServer('ADVISOR', baseDb(), async (call, db) => {
    const res = await call('PUT', '/bachelor-project', { academicTermId: T.winter27._id, season: 'Winter', additionalOfferingIds: [offId('CSEN 710', T.winter27)], categories: { 'CSEN 710': 'Core' }, eligible: true });
    fails(res, 422, 'INVALID_COURSE_CLASSIFICATION');
    assert.equal(db.requests.length, 0);
  });
});

// ======================================================================== real extra-hours workflow
test('the existing extra-hours rules apply: probation, and 3 hours when not graduating within one year', async () => {
  await withServer('ADVISOR', baseDb({ student: makeStudent({ gpa: 3.8 }) }), async (call, db) => {
    const res = await put(call, 'Winter', ['CSEN 701']);
    assert.equal(res.status, 422);
    assert.match(res.body.error.message, /Probation/);
    assert.equal(db.requests.length, 0);
  });
  await withServer('ADVISOR', baseDb(), async (call, db) => {
    const res = await put(call, 'Winter', ['CSEN 701', 'DE 303'], { graduating: false }); // 4 hours
    assert.equal(res.status, 422);
    assert.match(res.body.error.message, /at most three hours/);
    assert.equal(db.requests.length, 0);
  });
});

test('saving the same selection again does not create a duplicate request', async () => {
  await withServer('ADVISOR', baseDb(), async (call, db) => {
    await put(call, 'Winter', ['CSEN 701', 'DE 303']);
    const again = await put(call, 'Winter', ['DE 303', 'CSEN 701']);
    assert.equal(again.status, 200);
    assert.equal(again.body.data.extraHoursAction, 'keep');
    assert.equal(db.requests.length, 1);
  });
});

test('another pending extra-hours request for the same term blocks a second one (Req 83 rule)', async () => {
  const pending = { _id: oid(0x7000), student: STUDENT_ID, advisor: ADVISOR_ID, academicTerm: T.winter27._id, coordinatorDecision: 'Pending', settlementStatus: 'Unsettled', courses: [{ courseCode: 'CSEN901', creditHours: 3 }] };
  await withServer('ADVISOR', baseDb({ requests: [pending] }), async (call, db) => {
    fails(await put(call, 'Winter', ['CSEN 701']), 409, 'DUPLICATE_PENDING_REQUEST');
    assert.equal(db.requests.length, 1);
    assert.equal(db.schedules[0].bachelorProject, null);
  });
});

test('changing the selection while the request is pending updates that same request', async () => {
  await withServer('ADVISOR', baseDb(), async (call, db) => {
    await put(call, 'Winter', ['CSEN 701']);
    const res = await put(call, 'Winter', ['CSEN 701', 'MNGT 602']);
    assert.equal(res.status, 200);
    assert.equal(res.body.data.extraHoursAction, 'update');
    assert.equal(db.requests.length, 1);
    assert.deepEqual(db.requests[0].courses.map((c) => c.courseCode), ['CSEN701', 'MNGT602']);
    assert.equal(db.requests[0].requestedHours, 4);
    assert.deepEqual(db.requests[0].statusHistory.map((h) => h.status), ['Submitted', 'Updated']);
    // Moving the project to Spring moves the pending request to the Spring term.
    const spring = await put(call, 'Spring', ['DE 404']);
    assert.equal(spring.status, 200);
    assert.equal(String(db.requests[0].academicTerm), T.spring28._id);
  });
});

test('pending courses cannot be removed (the workflow has no withdrawal); after a rejection a new request is created', async () => {
  await withServer('ADVISOR', baseDb(), async (call, db) => {
    await put(call, 'Winter', ['CSEN 701']);
    fails(await put(call, 'Winter', []), 409, 'EXTRA_HOURS_REQUEST_OPEN');
    fails(await call('DELETE', `/bachelor-project?${termQ()}`), 409, 'EXTRA_HOURS_REQUEST_OPEN');
    db.requests[0].coordinatorDecision = 'Rejected';
    const view = (await get(call)).body.data.project;
    assert.equal(view.extraHoursRequest.coordinatorDecision, 'Rejected');
    assert.match(view.blocker, /rejected/);
    const resubmitted = await put(call, 'Winter', ['CSEN 703']);
    assert.equal(resubmitted.body.data.extraHoursAction, 'create');
    assert.equal(db.requests.length, 2);
    assert.equal(db.requests[0].coordinatorDecision, 'Rejected', 'the rejected request is kept as history');
  });
});

test('approved requests lock the selection; FR60 never approves, pays or activates', async () => {
  await withServer('ADVISOR', baseDb(), async (call, db) => {
    await put(call, 'Winter', ['CSEN 701']);
    const request = db.requests[0];
    assert.equal(request.coordinatorDecision, 'Pending');
    assert.equal(request.settlementStatus, 'Unsettled');
    request.coordinatorDecision = 'Approved'; // the Coordinator, through Req 87
    let project = (await get(call)).body.data.project;
    assert.equal(project.extraHoursRequest.displayStatus, 'Awaiting Payment Choice');
    assert.equal(project.additionalCoursesUsable, false, 'approved but unpaid');
    assert.match(project.blocker, /pay/);
    fails(await put(call, 'Winter', ['CSEN 703']), 409, 'EXTRA_HOURS_ALREADY_APPROVED');
    assert.equal((await put(call, 'Winter', ['CSEN 701'])).body.data.extraHoursAction, 'keep');

    request.settlementStatus = 'Settled'; // the student paid (Reqs 90-95)
    project = (await get(call)).body.data.project;
    assert.equal(project.extraHoursRequest.displayStatus, 'Paid');
    assert.equal(project.additionalCoursesUsable, false, 'paid but the activation has not put the course in the schedule');

    db.schedules[0].courses.push({ offeringId: offId('CSEN 701', T.winter27), courseCode: 'CSEN 701', courseName: 'CSEN 701 course', creditHours: 2, slots: [], mandatory: false, extraHoursRequest: request._id });
    project = (await get(call)).body.data.project;
    assert.equal(project.additionalCoursesUsable, true, 'approved, paid and activated by the extra-hours workflow');
    assert.equal(project.blocker, null);
    // Saving the same selection after activation keeps everything as it is.
    const same = await put(call, 'Winter', ['CSEN 701']);
    assert.equal(same.status, 200, JSON.stringify(same.body));
    assert.equal(same.body.data.extraHoursAction, 'keep');
  });
});

test('paid without approval is never usable', async () => {
  await withServer('ADVISOR', baseDb(), async (call, db) => {
    await put(call, 'Winter', ['CSEN 701']);
    db.requests[0].settlementStatus = 'Settled';
    db.schedules[0].courses.push({ courseCode: 'CSEN 701', extraHoursRequest: db.requests[0]._id });
    assert.equal((await get(call)).body.data.project.additionalCoursesUsable, false);
  });
});

test('a draft that is not editable, or missing, is refused', async () => {
  await withServer('ADVISOR', baseDb({ schedules: [] }), async (call) => {
    fails(await put(call, 'Winter'), 404, 'DRAFT_NOT_FOUND');
  });
  await withServer('ADVISOR', baseDb({ schedules: [draft(T.winter27, { status: 'Ready for Student Review', complete: true })] }), async (call) => {
    fails(await put(call, 'Winter'), 409, 'SCHEDULE_NOT_EDITABLE');
  });
});

test('the project without an open request can be removed', async () => {
  await withServer('COORDINATOR', baseDb(), async (call, db) => {
    await put(call, 'Winter', []);
    const res = await call('DELETE', `/bachelor-project?${termQ()}`);
    assert.equal(res.status, 200);
    assert.equal(db.schedules[0].bachelorProject, null);
  });
});

// ======================================================================== authorization
test('authorization: assigned Advisor and Coordinator allowed; other Advisor, Administrator and students refused', async () => {
  await withServer('COORDINATOR', baseDb(), async (call, db) => {
    assert.equal((await put(call, 'Winter', ['CSEN 701'])).status, 201);
    assert.equal(String(db.requests[0].advisor), COORDINATOR_ID, 'the request records who submitted it');
  });
  await withServer('OTHER_ADVISOR', baseDb(), async (call, db) => {
    fails(await get(call), 403, 'STUDENT_NOT_ASSIGNED');
    fails(await put(call, 'Winter', ['CSEN 701']), 403, 'STUDENT_NOT_ASSIGNED');
    assert.equal(db.requests.length, 0);
  });
  await withServer('ADMINISTRATOR', baseDb(), async (call, db) => {
    assert.equal((await get(call)).status, 403);
    assert.equal((await put(call, 'Winter', ['CSEN 701'])).status, 403);
    assert.equal(db.requests.length, 0);
  });
  for (const role of ['ADVISING_STUDENT', 'NORMAL_STUDENT']) {
    const db = baseDb();
    installMocks(db, ACCOUNTS.ADVISOR);
    mock.restoreAll();
    await withServer('ADVISOR', db, async () => {});
    const app = express();
    app.use(express.json());
    app.use('/api/advising-schedules', router);
    process.env.JWT_SECRET = randomBytes(32).toString('hex');
    installMocks(db, { _id: STUDENT_ID, role, email: 'bachelor@student.guc.edu.eg', fullName: 'S', accountStatus: 'ACTIVE' });
    const server = app.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const token = jwt.sign({ id: STUDENT_ID, role }, process.env.JWT_SECRET, { expiresIn: '1h' });
    const res = await fetch(`http://127.0.0.1:${server.address().port}/api/advising-schedules/${STUDENT_ID}/bachelor-project?${termQ()}`, { headers: { Authorization: `Bearer ${token}` } });
    assert.ok([401, 403].includes(res.status), `${role} got ${res.status}`);
    server.closeAllConnections(); await new Promise((resolve) => server.close(resolve));
    mock.restoreAll();
  }
});

test('the StudentSchedule schema stores the project with its request link', async () => {
  const doc = new StudentSchedule({
    student: STUDENT_ID, academicTerm: T.winter27._id,
    bachelorProject: { season: 'Spring', academicTerm: T.spring28._id, academicTermName: 'Spring 2028', graduatingWithinOneYear: true, extraHoursRequest: oid(0x9000),
      additionalCourses: [{ offeringId: offId('DE 404', T.spring28), courseCode: 'DE 404', courseName: 'German 4', creditHours: 4, category: 'Humanities' }] },
  });
  await doc.validate();
  assert.equal(doc.bachelorProject.season, 'Spring');
  assert.equal(new StudentSchedule({ student: STUDENT_ID, academicTerm: T.winter27._id }).bachelorProject, null);
  await assert.rejects(new StudentSchedule({ student: STUDENT_ID, academicTerm: T.winter27._id, bachelorProject: { season: 'Summer', academicTerm: T.summer28._id } }).validate(), /Summer/);
});

test('a project saved before the extra-hours integration shows that no request exists yet, and saving submits it', async () => {
  const legacy = { season: 'Winter', academicTerm: T.winter27._id, academicTermName: 'Winter 2027', additionalCourses: [{ offeringId: offId('CSEN 701', T.winter27), courseCode: 'CSEN 701', courseName: 'CSEN 701 course', creditHours: 2, category: 'Core' }], extraHours: { approvalStatus: 'Pending Approval' } };
  await withServer('COORDINATOR', baseDb({ schedules: [draft(T.winter27, { bachelorProject: legacy })] }), async (call, db) => {
    const project = (await get(call)).body.data.project;
    assert.equal(project.requestMissing, true);
    assert.equal(project.additionalCoursesUsable, false);
    assert.match(project.blocker, /No extra-hours request/);
    const saved = await put(call, 'Winter', ['CSEN 701']);
    assert.equal(saved.body.data.extraHoursAction, 'create');
    assert.equal(db.requests.length, 1);
    assert.equal(saved.body.data.project.requestMissing, false);
  });
});
// ======================================================================== curriculum Total Hours as planning credit hours
const withWorkbookTotals = (db, codes) => {
  db.catalogue = db.catalogue.map((c) => (codes.includes(c.code) ? { ...c, creditHours: null, contactHours: { total: 4 } } : c));
  return db;
};
const withoutAnyHours = (db, codes) => {
  db.catalogue = db.catalogue.map((c) => (codes.includes(c.code) ? { ...c, creditHours: null, contactHours: { total: null } } : c));
  return db;
};

test('workbook Total Hours supplies planning credit hours when the separate catalogue value is empty', async () => {
  await withServer('ADVISOR', withWorkbookTotals(baseDb(), ['DE 404']), async (call) => {
    const rows = Object.fromEntries((await get(call)).body.data.seasons.Winter.candidates.map((c) => [c.courseCode, c]));
    assert.deepEqual([rows['DE 404'].creditHours, rows['DE 404'].contactHours, rows['DE 404'].officialCreditHoursMissing], [4, 4, false]);
    assert.deepEqual([rows['DE 303'].creditHours, rows['DE 303'].officialCreditHoursMissing], [2, false]);
  });
});

test('workbook Total Hours is used by the actual extra-hours request and price', async () => {
  await withServer('ADVISOR', withWorkbookTotals(baseDb(), ['DE 404']), async (call, db) => {
    const res = await put(call, 'Winter', ['CSEN 701', 'DE 404']);
    assert.equal(res.status, 201, JSON.stringify(res.body));
    assert.equal(db.requests[0].requestedHours, 6);
    assert.equal(db.requests[0].totalCost, 4800);
    assert.equal(db.schedules[0].bachelorProject.additionalCourses.find((c) => c.courseCode === 'DE 404').creditHours, 4);
  });
});

test('two four-hour workbook courses still obey the 34-hour total cap', async () => {
  const db = withWorkbookTotals(baseDb({ student: makeStudent({ semester: 7 }) }), ['CSEN 701', 'CSEN 702']);
  await withServer('ADVISOR', db, async (call) => {
    const preview = await check(call, 'Winter', ['CSEN 701', 'CSEN 702']);
    assert.equal(preview.body.data.financial.requestedHours, undefined);
    assert.equal(preview.body.data.financial.status, 'EXTRA_HOURS_RULE_ERROR');
    assert.match(preview.body.data.financial.message, /34 total hours/);
    const saved = await put(call, 'Winter', ['CSEN 701', 'CSEN 702']);
    assert.equal(saved.status, 422);
    assert.match(saved.body.error.message, /34 total hours/);
  });
});

test('a pending request is not updated when both catalogue credit hours and Total Hours are missing', async () => {
  await withServer('ADVISOR', withoutAnyHours(baseDb(), ['DE 404']), async (call, db) => {
    await put(call, 'Winter', ['CSEN 701']);
    const snapshot = structuredClone(db.requests[0]);
    fails(await put(call, 'Winter', ['CSEN 701', 'DE 404']), 422, 'CREDIT_HOURS_UNKNOWN');
    assert.deepEqual(db.requests[0], snapshot, 'the existing request is left exactly as it was');
  });
});

test('an existing request priced from workbook Total Hours is preserved, never recalculated on read', async () => {
  const db = withWorkbookTotals(baseDb(), ['MNGT 602']);
  const request = { _id: oid(0x7100), student: STUDENT_ID, advisor: ADVISOR_ID, academicTerm: T.winter27._id, coordinatorDecision: 'Pending', settlementStatus: 'Unsettled', settlementOption: 'None',
    requestedHours: 4, totalHours: 28, totalCost: 3200, graduatingWithinOneYear: true, courses: [{ courseCode: 'MNGT602', courseName: 'Introduction to Management', creditHours: 4, isRepeated: false, pricePerHour: 800, subtotal: 3200 }], statusHistory: [{ status: 'Submitted' }] };
  db.requests = [request];
  db.schedules = [draft(T.winter27, { bachelorProject: { season: 'Winter', academicTerm: T.winter27._id, academicTermName: 'Winter 2027', graduatingWithinOneYear: true, extraHoursRequest: request._id,
    additionalCourses: [{ offeringId: offId('MNGT 602', T.winter27), courseCode: 'MNGT 602', courseName: 'Introduction to Management', creditHours: 4, category: 'Humanities' }] } })];
  const snapshot = structuredClone(request);
  await withServer('ADVISOR', db, async (call) => {
    const project = (await get(call)).body.data.project;
    assert.deepEqual([project.additionalCourses[0].creditHours, project.additionalCourses[0].contactHours, project.additionalCourses[0].officialCreditHoursMissing], [4, 4, false]);
    assert.equal(project.extraHoursRequest.requestedHours, 4, 'the request is shown as it was recorded');
    const same = await put(call, 'Winter', ['MNGT 602']);
    assert.equal(same.status, 200, JSON.stringify(same.body));
    assert.equal(same.body.data.extraHoursAction, 'keep');
    assert.deepEqual(db.requests[0], snapshot, 'not recalculated or modified');
  });
});

// ======================================================================== selection check (preview / validation only)
const check = (call, season, codes = [], { graduating = true, projectTerm } = {}) => {
  const target = projectTerm || (season === 'Spring' ? T.spring28 : T.winter27);
  return call('POST', '/bachelor-project/check', { academicTermId: T.winter27._id, season, additionalOfferingIds: codes.map((c) => offId(c, target)), graduatingWithinOneYear: graduating });
};
const ALL_FR60 = ['CSEN 701', 'CSEN 702', 'CSEN 703', 'DE 303', 'DE 404', 'SEMR 1001', 'MNGT 602'];

test('check: workbook Total Hours can be used to test the 2/2/4 limits without saving', async () => {
  await withServer('ADVISOR', withWorkbookTotals(baseDb(), ALL_FR60), async (call, db) => {
    const before = JSON.stringify(db.schedules);
    const ok = await check(call, 'Winter', ['CSEN 701', 'CSEN 702', 'DE 303', 'DE 404']);
    assert.equal(ok.status, 200, JSON.stringify(ok.body));
    assert.deepEqual(ok.body.data.counts, { core: 2, humanities: 2, total: 4, limits: { core: 2, humanities: 2, total: 4 } });
    assert.equal(ok.body.data.courseRulesValid, true);
    assert.equal(ok.body.data.financial.validated, false);
    assert.equal(ok.body.data.financial.status, 'EXTRA_HOURS_RULE_ERROR');
    assert.match(ok.body.data.financial.message, /34 total hours/);
    assert.ok(ok.body.data.courses.every((c) => c.creditHours === 4 && c.contactHours === 4));
    assert.equal(ok.body.data.canSubmit, false);
    assert.equal(ok.body.data.saved, false);
    fails(await check(call, 'Winter', ['CSEN 701', 'CSEN 702', 'CSEN 703']), 422, 'TOO_MANY_CORE_COURSES');
    fails(await check(call, 'Winter', ['DE 303', 'DE 404', 'SEMR 1001']), 422, 'TOO_MANY_HUMANITIES_COURSES');
    fails(await check(call, 'Winter', ['CSEN 701', 'CSEN 702', 'DE 303', 'DE 404', 'SEMR 1001']), 422, 'TOO_MANY_ADDITIONAL_COURSES');
    fails(await check(call, 'Winter', ['CSEN 710']), 422, 'INVALID_COURSE_CLASSIFICATION');
    // Nothing was written by any check.
    assert.equal(db.requests.length, 0);
    assert.equal(JSON.stringify(db.schedules), before);
    assert.equal(db.studentUpdates.length, 0);
  });
});

test('check: with official credit hours the real extra-hours rules are evaluated, still without saving', async () => {
  await withServer('ADVISOR', baseDb(), async (call, db) => {
    const valid = await check(call, 'Winter', ['CSEN 701', 'DE 303']);
    assert.equal(valid.body.data.financial.status, 'VALID');
    assert.equal(valid.body.data.financial.requestedHours, 4);
    assert.equal(valid.body.data.canSubmit, true);
    const rule = await check(call, 'Winter', ['CSEN 701', 'DE 303'], { graduating: false });
    assert.equal(rule.status, 200);
    assert.equal(rule.body.data.financial.status, 'EXTRA_HOURS_RULE_ERROR');
    assert.match(rule.body.data.financial.message, /at most three hours/);
    assert.equal(db.requests.length, 0);
    assert.equal(db.schedules[0].bachelorProject, null);
  });
});

test('a course with neither credit hours nor Total Hours cannot be selected', async () => {
  await withServer('ADVISOR', withoutAnyHours(baseDb(), ['DE 404']), async (call, db) => {
    fails(await check(call, 'Winter', ['CSEN 701', 'DE 404']), 422, 'CREDIT_HOURS_UNKNOWN');
    fails(await put(call, 'Winter', ['CSEN 701', 'DE 404']), 422, 'CREDIT_HOURS_UNKNOWN');
    assert.equal(db.requests.length, 0);
    assert.equal(db.schedules[0].bachelorProject, null);
  });
});

test('check is limited to Advisors (assigned) and Coordinators', async () => {
  await withServer('OTHER_ADVISOR', baseDb(), async (call) => { fails(await check(call, 'Winter', ['CSEN 701']), 403, 'STUDENT_NOT_ASSIGNED'); });
  await withServer('ADMINISTRATOR', baseDb(), async (call) => { assert.equal((await check(call, 'Winter', ['CSEN 701'])).status, 403); });
});

// ======================================================================== the project alone, without additional courses
test('the project alone is saved without any course hours and without an extra-hours request', async () => {
  await withServer('COORDINATOR', withoutAnyHours(baseDb(), ALL_FR60), async (call, db) => {
    const winter = await call('PUT', '/bachelor-project', { academicTermId: T.winter27._id, season: 'Winter', additionalOfferingIds: [] });
    assert.equal(winter.status, 201, JSON.stringify(winter.body));
    assert.equal(winter.body.data.extraHoursAction, 'none');
    assert.equal(winter.body.data.project.extraHoursRequest, null);
    assert.deepEqual(winter.body.data.project.additionalCourses, []);
    // Changing only the season is saved too, still without a request.
    const spring = await call('PUT', '/bachelor-project', { academicTermId: T.winter27._id, season: 'Spring', additionalOfferingIds: [] });
    assert.equal(spring.status, 200);
    assert.equal(spring.body.data.project.academicTerm.name, 'Spring 2028');
    assert.equal(db.requests.length, 0, 'no extra-hours request is ever created for the project alone');
    assert.equal(db.studentUpdates.length, 0, 'the student is not flagged with a pending extra-hours request');
  });
});

test('saving the project alone leaves an existing rejected request untouched', async () => {
  const rejected = { _id: oid(0x7200), student: STUDENT_ID, advisor: ADVISOR_ID, academicTerm: T.winter27._id, coordinatorDecision: 'Rejected', settlementStatus: 'Unsettled', requestedHours: 4, courses: [{ courseCode: 'CSEN701', creditHours: 4 }], statusHistory: [{ status: 'Submitted' }, { status: 'Rejected' }] };
  const db = baseDb({ requests: [rejected], schedules: [draft(T.winter27, { bachelorProject: { season: 'Winter', academicTerm: T.winter27._id, academicTermName: 'Winter 2027', extraHoursRequest: rejected._id,
    additionalCourses: [{ offeringId: offId('CSEN 701', T.winter27), courseCode: 'CSEN 701', courseName: 'CSEN 701 course', creditHours: 2, category: 'Core' }] } })] });
  const snapshot = structuredClone(rejected);
  await withServer('ADVISOR', db, async (call) => {
    const res = await call('PUT', '/bachelor-project', { academicTermId: T.winter27._id, season: 'Winter', additionalOfferingIds: [] });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal(res.body.data.extraHoursAction, 'none');
    assert.equal(db.requests.length, 1);
    assert.deepEqual(db.requests[0], snapshot);
  });
});

test('German courses are offered every term (shared rule from main), so they can be taken with a Winter or Spring project', async () => {
  const db = baseDb();
  // A placement in an odd semester would otherwise mean Winter only; German overrides that ('All').
  db.catalogue = db.catalogue.map((c) => (c.code === 'DE 303' ? { ...c, ...placed(7) } : c));
  await withServer('ADVISOR', db, async (call) => {
    const view = (await get(call)).body.data;
    assert.ok(view.seasons.Spring.candidates.some((c) => c.courseCode === 'DE 303'));
    assert.equal((await put(call, 'Spring', ['DE 303'])).status, 201);
  });
});

// ======================================================================== latest extra-hours workflow on main (FR96 withdrawal, FR102 refund)
test('a withdrawn request (FR96) no longer holds the selection: courses can be removed or a new request submitted', async () => {
  await withServer('ADVISOR', baseDb(), async (call, db) => {
    await put(call, 'Winter', ['CSEN 701']);
    fails(await put(call, 'Winter', []), 409, 'EXTRA_HOURS_REQUEST_OPEN');
    assert.match((await put(call, 'Winter', [])).body.error.hint, /Withdraw the pending request/);
    db.requests[0].withdrawnAt = new Date(); // the Advisor withdrew it through FR96
    const snapshot = structuredClone(db.requests[0]);
    const view = (await get(call)).body.data.project;
    assert.match(view.blocker, /withdrawn/);
    const fresh = await put(call, 'Winter', ['CSEN 703']);
    assert.equal(fresh.body.data.extraHoursAction, 'create', 'a withdrawn request is never updated');
    assert.equal(db.requests.length, 2);
    assert.deepEqual(db.requests[0], snapshot, 'the withdrawn request is kept unchanged');
    assert.equal((await put(call, 'Winter', [])).status, 409, 'the new pending request holds the courses again');
  });
});

test('a withdrawn pending request does not block a new one (same rule as Req 83 on main)', async () => {
  const withdrawn = { _id: oid(0x7300), student: STUDENT_ID, advisor: ADVISOR_ID, academicTerm: T.winter27._id, coordinatorDecision: 'Pending', withdrawnAt: new Date(), settlementStatus: 'Unsettled', courses: [{ courseCode: 'CSEN901', creditHours: 3 }] };
  await withServer('ADVISOR', baseDb({ requests: [withdrawn] }), async (call, db) => {
    assert.equal((await put(call, 'Winter', ['CSEN 701'])).status, 201);
    assert.equal(db.requests.length, 2);
  });
});

test('refunded extra hours (FR102) are not usable and allow a new request', async () => {
  await withServer('ADVISOR', baseDb(), async (call, db) => {
    await put(call, 'Winter', ['CSEN 701']);
    Object.assign(db.requests[0], { coordinatorDecision: 'Approved', settlementStatus: 'Refunded' });
    const project = (await get(call)).body.data.project;
    assert.equal(project.additionalCoursesUsable, false);
    assert.match(project.blocker, /refunded/);
    assert.equal((await put(call, 'Winter', ['CSEN 703'])).body.data.extraHoursAction, 'create');
  });
});
