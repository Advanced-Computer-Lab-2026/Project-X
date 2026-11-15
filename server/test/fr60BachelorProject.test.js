// FR60: Bachelor Project in Winter or Spring with up to 4 additional courses (max 2 Core, max 2 Humanities),
// held as extra hours until approved and paid. All database access is mocked; no real database is touched.
import { test, afterEach, mock } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import mongoose from 'mongoose';
import express from 'express';
import jwt from 'jsonwebtoken';
import router from '../routes/advisingScheduleRoutes.js';
import {
  classifyCourse, normalizeProjectSeason, requireProjectSeason, findProjectTerm, countSelection, nextExtraHours,
  canActivateAdditionalCourses, extraHoursBlocker, BachelorProjectError,
} from '../services/bachelorProject.js';
import Student from '../models/Student.js';
import User from '../models/User.js';
import CourseRecord from '../models/CourseRecord.js';
import Course from '../models/Course.js';
import CourseOffering from '../models/CourseOffering.js';
import StudentSchedule from '../models/StudentSchedule.js';
import AcademicTerm from '../models/AcademicTerm.js';
import { RevokedToken } from '../models/RevokedToken.js';

afterEach(() => mock.restoreAll());

const oid = (n) => n.toString(16).padStart(24, '0');
const STUDENT_ID = oid(1);
const STAFF_ID = oid(0x10);
const TERM_ID = oid(0xa1);
const SCHEDULE_ID = oid(0x5000);
const T = `academicTermId=${TERM_ID}`;

const ids = new Map();
const idFor = (key) => { if (!ids.has(key)) ids.set(key, oid(0x1000 + ids.size)); return ids.get(key); };
const query = (value) => {
  const q = { select: () => q, populate: () => q, sort: () => q, lean: () => q, session: () => q, then: (ok, ko) => Promise.resolve(value).then(ok, ko) };
  return q;
};

const makeStudent = (over = {}) => ({
  _id: STUDENT_ID, studentId: '64-12345', fullName: 'Bachelor Student', email: 'bachelor@student.guc.edu.eg',
  type: 'Advising', major: 'CS', faculty: 'MET', semester: 8, gpa: 2.1, standing: 'Good Academic Standing',
  workflowStatus: 'Draft', blockingStep: '', preferences: [], ...over,
});

const course = (code, over = {}) => ({
  _id: idFor(`course:${code}`), code, name: `${code} course`, creditHours: 4, type: 'core', major: 'CS',
  recommendedSemester: null, offeringSeason: null, prerequisites: [], curriculumPlacements: [], ...over,
});
const placed = (semester) => ({ curriculumPlacements: [{ semester, scope: 'Common', worksheetRow: 1 }] });

// Semester 1-6 requirements (incl. the four English courses) decide FR59 eligibility.
const REQUIRED = [
  course('AS102', { type: 'huma', ...placed(1) }), course('SM101', { type: 'huma', ...placed(2) }),
  course('CPS402', { type: 'huma', ...placed(4) }), course('RPW401', { type: 'huma', ...placed(4) }),
  course('CSEN102', placed(1)), course('CSEN601', placed(6)),
];
// Candidates to take alongside the project. Humanities names follow the official curriculum typing.
const CANDIDATES = [
  course('CSEN701'), course('CSEN702'), course('CSEN703'),
  course('DE303', { name: 'German 3', type: 'huma' }), course('DE404', { name: 'German 4', type: 'huma' }),
  course('HUMA1001', { name: 'Project Management', type: 'huma', creditHours: 2 }),
  course('CSEN710', { type: 'elective' }),
  course('CSEN799', { type: null }),
];
const PASSED = REQUIRED.map(c => c.code);

const record = (code, status) => ({
  _id: idFor(`record:${code}`), student: STUDENT_ID, courseCode: code, courseName: `${code} course`, creditHours: 4,
  semester: 3, academicYear: '2025-2026', term: 'Winter', status, grade: status === 'passed' ? 'B' : 'F', removalApproved: false,
});

const draft = (over = {}) => ({
  _id: SCHEDULE_ID, student: STUDENT_ID, academicTerm: TERM_ID, status: 'Draft', template: null, groupNumber: '',
  complete: false, validationIssues: [], courses: [], bachelorProject: null, createdAt: new Date(), updatedAt: new Date(), ...over,
});

// Terms: the draft is Winter 2027 (TERM_ID). The next Spring is Spring 2027; an older Spring 2026 must be ignored.
const SPRING_ID = oid(0xa2);
const WINTER = { _id: TERM_ID, name: 'Winter 2027', termStart: new Date('2026-10-01') };
const SPRING = { _id: SPRING_ID, name: 'Spring 2027', termStart: new Date('2027-02-15') };
const OLD_SPRING = { _id: oid(0xa0), name: 'Spring 2026', termStart: new Date('2026-02-15') };
const offeringFor = (code, termId, over = {}) => ({
  _id: idFor(`offering:${code}:${termId}`), course: idFor(`course:${code}`), academicTerm: termId, status: 'Open',
  capacity: 60, enrolledCount: 0, eligibleMajors: [], eligibleCohorts: [], scheduleSlots: [], ...over,
});
// Every candidate is published in Winter 2027; only CSEN702, DE404 and HUMA1001 are published in Spring 2027.
const OFFERINGS = () => [
  ...CANDIDATES.map(c => offeringFor(c.code, TERM_ID)),
  ...['CSEN702', 'DE404', 'HUMA1001'].map(code => offeringFor(code, SPRING_ID)),
  offeringFor('DE303', SPRING_ID, { status: 'Draft' }),
  ...CANDIDATES.map(c => offeringFor(c.code, OLD_SPRING._id)),
];

const baseDb = (over = {}) => ({
  student: makeStudent(),
  term: WINTER,
  terms: [OLD_SPRING, WINTER, SPRING],
  records: PASSED.map(code => record(code, 'passed')),
  catalogue: [...REQUIRED, ...CANDIDATES],
  offerings: OFFERINGS(),
  schedule: draft(),
  writes: [],
  ...over,
});

function installMocks(db, role) {
  const account = { _id: STAFF_ID, role, email: 'staff@guc.edu.eg', fullName: 'Staff Member', accountStatus: 'ACTIVE' };
  mock.method(RevokedToken, 'exists', async () => null);
  mock.method(User, 'findById', () => query(account));
  mock.method(Student, 'findById', (id) => query(String(id) === String(db.student._id) ? db.student : null));
  mock.method(Student, 'findOne', () => query(db.student));
  mock.method(Student, 'updateOne', async () => ({ acknowledged: true }));
  mock.method(AcademicTerm, 'findById', (id) => query(String(id) === String(db.term._id) ? db.term : null));
  mock.method(AcademicTerm, 'find', () => query(db.terms));
  mock.method(CourseRecord, 'find', () => query(db.records));
  mock.method(Course, 'find', () => query(db.catalogue));
  mock.method(CourseOffering, 'find', (filter) => query(db.offerings.filter(o => String(o.academicTerm) === String(filter.academicTerm))));
  mock.method(CourseOffering, 'findOneAndUpdate', () => { db.writes.push('CourseOffering.findOneAndUpdate'); return query(null); });
  mock.method(StudentSchedule, 'findOne', () => query(db.schedule));
  mock.method(StudentSchedule, 'findOneAndUpdate', (filter, update) => {
    db.writes.push('StudentSchedule.findOneAndUpdate');
    const s = db.schedule;
    if (!s || String(s._id) !== String(filter._id) || (filter.status && s.status !== filter.status)) return query(null);
    if (update.$set) Object.assign(s, structuredClone(update.$set));
    if (update.$push) for (const [field, value] of Object.entries(update.$push)) s[field].push(...(value.$each ?? [value]));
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
  const origin = `http://127.0.0.1:${server.address().port}/api/advising-schedules/${STUDENT_ID}`;
  const token = jwt.sign({ id: STAFF_ID, role }, process.env.JWT_SECRET, { expiresIn: '1h' });
  const call = async (method, path, body, { auth = true } = {}) => {
    const headers = auth ? { Authorization: `Bearer ${token}` } : {};
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    const res = await fetch(`${origin}${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: res.status, body: await res.json() };
  };
  try { await run(call, db); } finally { server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); }
}

const put = (call, season, additionalCourseCodes = []) => call('PUT', '/bachelor-project', { academicTermId: TERM_ID, season, additionalCourseCodes });
const assertFailure = (res, status, code) => {
  assert.equal(res.status, status, `expected ${status}, got ${res.status}: ${JSON.stringify(res.body)}`);
  assert.equal(res.body.success, false);
  assert.equal(res.body.error.code, code);
  assert.ok(res.body.error.message.length > 0);
  assert.ok(res.body.error.hint.length > 0);
  assert.equal(JSON.stringify(res.body).includes('    at '), false, 'no stack trace may reach the client');
};

// ------------------------------------------------------------------ pure rules
test('FR60 classification uses the catalogue type: core -> Core, huma -> Humanities, others are invalid', () => {
  assert.equal(classifyCourse({ type: 'core' }), 'Core');
  assert.equal(classifyCourse({ type: 'huma' }), 'Humanities');
  assert.equal(classifyCourse({ type: 'elective' }), null);
  assert.equal(classifyCourse({ type: null }), null);
});

test('FR60 project season accepts only Winter or Spring, independent of the draft term', () => {
  assert.equal(normalizeProjectSeason('winter'), 'Winter');
  assert.equal(normalizeProjectSeason(' SPRING '), 'Spring');
  assert.equal(normalizeProjectSeason('Summer'), null);
  assert.equal(requireProjectSeason('Spring'), 'Spring');
  for (const bad of ['Summer', '', undefined, 3]) {
    assert.throws(() => requireProjectSeason(bad), (e) => e instanceof BachelorProjectError && e.code === 'INVALID_PROJECT_SEASON');
  }
});

test('FR60 the project term is the draft term when the seasons match, else the next term of that season', () => {
  const terms = [OLD_SPRING, WINTER, SPRING];
  assert.equal(findProjectTerm(terms, 'Winter', WINTER), WINTER);
  assert.equal(findProjectTerm(terms, 'Spring', WINTER), SPRING, 'the older Spring 2026 is ignored');
  assert.equal(findProjectTerm([OLD_SPRING, WINTER], 'Spring', WINTER), null);
  const summer = { _id: oid(0xa3), name: 'Summer 2026', termStart: new Date('2026-07-01') };
  assert.equal(findProjectTerm([...terms, summer], 'Winter', summer), WINTER);
});

test('FR60 extra hours: a new or changed selection restarts at Pending Approval; activation needs approval AND payment', () => {
  const courses = [{ courseCode: 'CSEN701', creditHours: 4 }, { courseCode: 'DE404', creditHours: 4 }];
  assert.deepEqual(nextExtraHours(null, []), { requestedHours: 0, approvalStatus: 'Not Required', paymentStatus: 'Not Required' });
  assert.deepEqual(nextExtraHours(null, courses), { requestedHours: 8, approvalStatus: 'Pending Approval', paymentStatus: 'Not Started' });
  const approvedPaid = { additionalCourses: courses, extraHours: { requestedHours: 8, approvalStatus: 'Approved', paymentStatus: 'Paid' } };
  assert.deepEqual(nextExtraHours(approvedPaid, [...courses].reverse()), { requestedHours: 8, approvalStatus: 'Approved', paymentStatus: 'Paid' });
  assert.equal(nextExtraHours(approvedPaid, [courses[0]]).approvalStatus, 'Pending Approval');

  assert.equal(canActivateAdditionalCourses(approvedPaid), true);
  const approvedUnpaid = { ...approvedPaid, extraHours: { ...approvedPaid.extraHours, paymentStatus: 'Awaiting Payment' } };
  assert.equal(canActivateAdditionalCourses(approvedUnpaid), false);
  assert.match(extraHoursBlocker(approvedUnpaid), /pay/);
  const pending = { ...approvedPaid, extraHours: { requestedHours: 8, approvalStatus: 'Pending Approval', paymentStatus: 'Not Started' } };
  assert.equal(canActivateAdditionalCourses(pending), false);
  assert.match(extraHoursBlocker(pending), /approved/);
  assert.equal(countSelection([{ category: 'Core' }, { category: 'Humanities' }, { category: 'Core' }]).core, 2);
});

// ------------------------------------------------------------------ eligibility and seasons over HTTP
test('FR60 eligible bachelor student: Winter project with 2 Core + 2 Humanities is saved', async () => {
  await withServer('ADVISOR', baseDb(), async (call, db) => {
    const res = await put(call, 'Winter', ['CSEN701', 'CSEN702', 'DE303', 'DE404']);
    assert.equal(res.status, 201, JSON.stringify(res.body));
    const { project } = res.body.data;
    assert.equal(project.season, 'Winter');
    assert.deepEqual(project.counts, { core: 2, humanities: 2, total: 4, limits: { core: 2, humanities: 2, total: 4 } });
    assert.deepEqual(project.additionalCourses.map(c => `${c.courseCode}:${c.category}`), ['CSEN701:Core', 'CSEN702:Core', 'DE303:Humanities', 'DE404:Humanities']);
    assert.equal(db.schedule.bachelorProject.season, 'Winter');
    assert.equal(res.body.data.eligibility.eligible, true);
  });
});

test('FR60 ineligible bachelor student is refused with the FR59 reason', async () => {
  const records = PASSED.filter(c => c !== 'CSEN601').map(code => record(code, 'passed')).concat(record('CSEN601', 'unattended'));
  await withServer('COORDINATOR', baseDb({ records }), async (call, db) => {
    const res = await put(call, 'Winter');
    assertFailure(res, 422, 'BACHELOR_NOT_ELIGIBLE');
    assert.match(res.body.error.message, /not passed/);
    assert.equal(db.schedule.bachelorProject, null);
  });
});

test('FR60 English incomplete makes the student ineligible (FR59 rule reused, nothing new invented)', async () => {
  const records = PASSED.filter(c => c !== 'RPW401').map(code => record(code, 'passed'));
  await withServer('ADVISOR', baseDb({ records }), async (call) => {
    const res = await put(call, 'Winter');
    assertFailure(res, 422, 'BACHELOR_NOT_ELIGIBLE');
    assert.match(res.body.error.message, /RPW401/);
  });
});

test('FR60 Spring selection on a Spring draft is saved and retrieved', async () => {
  const springDraft = { _id: TERM_ID, name: 'Spring 2027', termStart: new Date('2027-02-15') };
  await withServer('COORDINATOR', baseDb({ term: springDraft, terms: [WINTER, springDraft] }), async (call) => {
    const saved = await put(call, 'spring', ['HUMA1001']);
    assert.equal(saved.status, 201, JSON.stringify(saved.body));
    assert.equal(saved.body.data.project.season, 'Spring');
    const loaded = await call('GET', `/bachelor-project?${T}`);
    assert.equal(loaded.status, 200);
    assert.equal(loaded.body.data.project.season, 'Spring');
    assert.equal(loaded.body.data.academicTerm.season, 'Spring');
    assert.equal(loaded.body.data.project.academicTerm.name, 'Spring 2027');
    assert.deepEqual(loaded.body.data.project.additionalCourses.map(c => c.courseCode), ['HUMA1001']);
  });
});

test('FR60 a Winter draft can plan a Spring project; courses are checked against the Spring term offerings', async () => {
  await withServer('ADVISOR', baseDb(), async (call, db) => {
    const res = await put(call, 'Spring', ['CSEN702', 'DE404']);
    assert.equal(res.status, 201, JSON.stringify(res.body));
    assert.equal(res.body.data.project.season, 'Spring');
    assert.equal(res.body.data.project.academicTerm.name, 'Spring 2027');
    assert.equal(String(db.schedule.bachelorProject.academicTerm), SPRING_ID);
    assert.deepEqual(res.body.data.project.additionalCourses.map(c => String(c.offeringId)), [idFor(`offering:CSEN702:${SPRING_ID}`), idFor(`offering:DE404:${SPRING_ID}`)]);
    // CSEN701 is published only in Winter, DE303's Spring offering is not published.
    assertFailure(await put(call, 'Spring', ['CSEN701']), 422, 'NO_PUBLISHED_OFFERING');
    assertFailure(await put(call, 'Spring', ['DE303']), 422, 'NO_PUBLISHED_OFFERING');
    assertFailure(await put(call, 'Summer'), 400, 'INVALID_PROJECT_SEASON');
    assertFailure(await put(call, undefined), 400, 'INVALID_PROJECT_SEASON');
  });
});

test('FR60 the GET view lists Winter and Spring candidates from each season\'s own term', async () => {
  await withServer('ADVISOR', baseDb(), async (call) => {
    const { data } = (await call("GET", `/bachelor-project?${T}`)).body;
    assert.equal(data.seasons.Winter.academicTerm.name, 'Winter 2027');
    assert.equal(data.seasons.Spring.academicTerm.name, 'Spring 2027');
    assert.deepEqual(data.seasons.Spring.candidates.map(c => c.courseCode), ['CSEN702', 'DE404', 'HUMA1001']);
  });
});

test('FR60 without a later term of the chosen season the project is saved alone, and courses are refused', async () => {
  await withServer('ADVISOR', baseDb({ terms: [OLD_SPRING, WINTER] }), async (call) => {
    const view = await call('GET', `/bachelor-project?${T}`);
    assert.equal(view.body.data.seasons.Spring.academicTerm, null);
    assert.match(view.body.data.seasons.Spring.note, /No Spring academic term/);
    assertFailure(await put(call, 'Spring', ['DE404']), 422, 'PROJECT_TERM_NOT_FOUND');
    const alone = await put(call, 'Spring', []);
    assert.equal(alone.status, 201);
    assert.equal(alone.body.data.project.season, 'Spring');
    assert.equal(alone.body.data.project.academicTerm, null);
  });
});

test('FR60 a Summer draft may still record a Winter or Spring project', async () => {
  const summer = { _id: TERM_ID, name: 'Summer 2026', termStart: new Date('2026-07-01') };
  const winter = { ...WINTER, _id: oid(0xa4) };
  await withServer('COORDINATOR', baseDb({ term: summer, terms: [summer, winter], offerings: [] }), async (call) => {
    const res = await put(call, 'Winter', []);
    assert.equal(res.status, 201, JSON.stringify(res.body));
    assert.equal(res.body.data.project.academicTerm.name, 'Winter 2027');
  });
});

test('FR60 changing only the project season restarts extra-hours approval', async () => {
  const project = {
    season: 'Winter',
    additionalCourses: [{ offeringId: idFor(`offering:CSEN702:${TERM_ID}`), courseCode: 'CSEN702', courseName: 'CSEN702 course', creditHours: 4, category: 'Core' }],
    extraHours: { requestedHours: 4, approvalStatus: 'Approved', paymentStatus: 'Paid' },
  };
  await withServer('ADVISOR', baseDb({ schedule: draft({ bachelorProject: project }) }), async (call) => {
    const res = await put(call, 'Spring', ['CSEN702']);
    assert.deepEqual(res.body.data.project.extraHours, { requestedHours: 4, approvalStatus: 'Pending Approval', paymentStatus: 'Not Started' });
  });
});

test('FR60 the project can be added without any additional courses (no extra hours requested)', async () => {
  await withServer('ADVISOR', baseDb(), async (call) => {
    const res = await put(call, 'Winter', []);
    assert.equal(res.status, 201);
    assert.deepEqual(res.body.data.project.extraHours, { requestedHours: 0, approvalStatus: 'Not Required', paymentStatus: 'Not Required' });
    assert.equal(res.body.data.project.blocker, null);
  });
});

// ------------------------------------------------------------------ limits
test('FR60 at most two Core courses: two pass, three are refused', async () => {
  await withServer('ADVISOR', baseDb(), async (call, db) => {
    assert.equal((await put(call, 'Winter', ['CSEN701', 'CSEN702'])).status, 201);
    const res = await put(call, 'Winter', ['CSEN701', 'CSEN702', 'CSEN703']);
    assertFailure(res, 422, 'TOO_MANY_CORE_COURSES');
    assert.equal(res.body.error.details.core, 3);
    assert.equal(db.schedule.bachelorProject.additionalCourses.length, 2, 'the earlier valid selection is kept');
  });
});

test('FR60 at most two Humanities courses: two pass, three are refused', async () => {
  await withServer('ADVISOR', baseDb(), async (call) => {
    assert.equal((await put(call, 'Winter', ['DE303', 'DE404'])).status, 201);
    const res = await put(call, 'Winter', ['DE303', 'DE404', 'HUMA1001']);
    assertFailure(res, 422, 'TOO_MANY_HUMANITIES_COURSES');
    assert.equal(res.body.error.details.humanities, 3);
  });
});

test('FR60 at most four additional courses in total: four pass, five or six are refused', async () => {
  await withServer('ADVISOR', baseDb(), async (call) => {
    assert.equal((await put(call, 'Winter', ['CSEN701', 'CSEN702', 'DE303', 'DE404'])).status, 200 + 1);
    const five = await put(call, 'Winter', ['CSEN701', 'CSEN702', 'CSEN703', 'DE303', 'DE404']);
    assertFailure(five, 422, 'TOO_MANY_ADDITIONAL_COURSES');
    assert.match(five.body.error.message, /at most 4/);
    const six = await put(call, 'Winter', ['CSEN701', 'CSEN702', 'CSEN703', 'DE303', 'DE404', 'HUMA1001']);
    assertFailure(six, 422, 'TOO_MANY_ADDITIONAL_COURSES');
    assert.match(six.body.error.message, /Core.*Humanities.*additional/);
  });
});

test('FR60 invalid classifications are refused: elective, unclassified, unknown and duplicate codes', async () => {
  await withServer('ADVISOR', baseDb(), async (call) => {
    const elective = await put(call, 'Winter', ['CSEN710']);
    assertFailure(elective, 422, 'INVALID_COURSE_CLASSIFICATION');
    assert.match(elective.body.error.message, /elective/);
    assertFailure(await put(call, 'Winter', ['CSEN799']), 422, 'INVALID_COURSE_CLASSIFICATION');
    assertFailure(await put(call, 'Winter', ['XYZ999']), 404, 'COURSE_NOT_FOUND');
    assertFailure(await put(call, 'Winter', ['CSEN701', 'csen 701']), 400, 'DUPLICATE_COURSE_CODES');
    assertFailure(await put(call, 'Winter', 'CSEN701'), 400, 'INVALID_COURSE_CODES');
    assertFailure(await put(call, 'Winter', ['CSEN601']), 422, 'ALREADY_COMPLETED');
  });
});

test('FR60 GET lists only valid candidates, classified as Core or Humanities, with the limits', async () => {
  await withServer('COORDINATOR', baseDb(), async (call) => {
    const res = await call('GET', `/bachelor-project?${T}`);
    assert.equal(res.status, 200);
    const codes = res.body.data.seasons.Winter.candidates.map(c => `${c.courseCode}:${c.category}`);
    assert.deepEqual(codes, ['CSEN701:Core', 'CSEN702:Core', 'CSEN703:Core', 'DE303:Humanities', 'DE404:Humanities', 'HUMA1001:Humanities']);
    assert.deepEqual(res.body.data.limits, { core: 2, humanities: 2, total: 4 });
    assert.equal(res.body.data.project, null);
    assert.equal(res.body.data.eligibility.eligible, true);
  });
});

// ------------------------------------------------------------------ extra hours, approval and payment
test('FR60 additional courses are extra hours pending approval and never enter the usable schedule or take seats', async () => {
  await withServer('ADVISOR', baseDb(), async (call, db) => {
    const res = await put(call, 'Winter', ['CSEN701', 'HUMA1001']);
    const { project } = res.body.data;
    assert.deepEqual(project.extraHours, { requestedHours: 6, approvalStatus: 'Pending Approval', paymentStatus: 'Not Started' });
    assert.equal(project.additionalCoursesActive, false);
    assert.match(project.blocker, /approved/);
    assert.equal(db.schedule.courses.length, 0, 'usable schedule untouched');
    assert.equal(db.writes.includes('CourseOffering.findOneAndUpdate'), false, 'no seat is taken before activation');
  });
});

test('FR60 approval alone is not enough: payment is still required before activation', async () => {
  const project = {
    season: 'Winter',
    additionalCourses: [{ offeringId: idFor('offering:CSEN701'), courseCode: 'CSEN701', courseName: 'CSEN701 course', creditHours: 4, category: 'Core' }],
    extraHours: { requestedHours: 4, approvalStatus: 'Approved', paymentStatus: 'Awaiting Payment' },
  };
  await withServer('ADVISOR', baseDb({ schedule: draft({ bachelorProject: project }) }), async (call) => {
    const view = await call('GET', `/bachelor-project?${T}`);
    assert.equal(view.body.data.project.additionalCoursesActive, false);
    assert.match(view.body.data.project.blocker, /pay/);
  });
});

test('FR60 changing an approved and paid selection restarts approval and payment (no bypass)', async () => {
  const project = {
    season: 'Winter',
    additionalCourses: [{ offeringId: idFor('offering:CSEN701'), courseCode: 'CSEN701', courseName: 'CSEN701 course', creditHours: 4, category: 'Core' }],
    extraHours: { requestedHours: 4, approvalStatus: 'Approved', paymentStatus: 'Paid' },
  };
  await withServer('ADVISOR', baseDb({ schedule: draft({ bachelorProject: project }) }), async (call) => {
    const same = await put(call, 'Winter', ['CSEN701']);
    assert.equal(same.status, 200);
    assert.equal(same.body.data.project.additionalCoursesActive, true, 'an unchanged approved and paid selection stays active');
    const changed = await put(call, 'Winter', ['CSEN701', 'DE404']);
    assert.deepEqual(changed.body.data.project.extraHours, { requestedHours: 8, approvalStatus: 'Pending Approval', paymentStatus: 'Not Started' });
    assert.equal(changed.body.data.project.additionalCoursesActive, false);
  });
});

test('FR60 students on probation may add the project but no additional courses (extra hours are never approved)', async () => {
  await withServer('ADVISOR', baseDb({ student: makeStudent({ gpa: 3.8 }) }), async (call) => {
    assertFailure(await put(call, 'Winter', ['CSEN701']), 422, 'EXTRA_HOURS_NOT_ALLOWED_ON_PROBATION');
    assert.equal((await put(call, 'Winter', [])).status, 201);
  });
});

test('FR60 a pending additional course cannot be added to the usable schedule through the normal add-course step', async () => {
  await withServer('ADVISOR', baseDb(), async (call) => {
    await put(call, 'Winter', ['CSEN701']);
    const res = await call('POST', '/draft/courses', { academicTermId: TERM_ID, courseCode: 'CSEN701' });
    assertFailure(res, 409, 'COURSE_IS_BACHELOR_EXTRA');
  });
});

// ------------------------------------------------------------------ draft state and removal
test('FR60 requires an editable draft for the selected term', async () => {
  await withServer('ADVISOR', baseDb({ schedule: null }), async (call) => {
    assertFailure(await put(call, 'Winter'), 404, 'DRAFT_NOT_FOUND');
  });
  await withServer('ADVISOR', baseDb({ schedule: draft({ status: 'Ready for Student Review', complete: true }) }), async (call) => {
    assertFailure(await put(call, 'Winter'), 409, 'SCHEDULE_NOT_EDITABLE');
  });
  await withServer('ADVISOR', baseDb(), async (call) => {
    assertFailure(await call('PUT', '/bachelor-project', { season: 'Winter' }), 400, 'ACADEMIC_TERM_REQUIRED');
  });
});

test('FR60 the project can be removed from a draft', async () => {
  await withServer('COORDINATOR', baseDb(), async (call, db) => {
    assertFailure(await call('DELETE', `/bachelor-project?${T}`), 404, 'BACHELOR_PROJECT_NOT_FOUND');
    await put(call, 'Winter', ['DE404']);
    const res = await call('DELETE', `/bachelor-project?${T}`);
    assert.equal(res.status, 200);
    assert.equal(res.body.data.project, null);
    assert.equal(db.schedule.bachelorProject, null);
  });
});

// ------------------------------------------------------------------ authorization
test('FR60 only Advisors and Coordinators may view, add or remove the Bachelor Project', async () => {
  for (const role of ['ADMINISTRATOR', 'ADVISING_STUDENT', 'NORMAL_STUDENT']) {
    await withServer(role, baseDb(), async (call, db) => {
      // Administrators are refused by role (403). Student tokens are refused before any handler runs (401/403).
      const refused = role === 'ADMINISTRATOR' ? [403] : [401, 403];
      for (const res of [await call('GET', `/bachelor-project?${T}`), await put(call, 'Winter'), await call('DELETE', `/bachelor-project?${T}`)]) {
        assert.ok(refused.includes(res.status), `${role} got ${res.status}`);
      }
      assert.equal(db.schedule.bachelorProject, null);
    });
  }
  await withServer('ADVISOR', baseDb(), async (call) => {
    assert.equal((await call('GET', `/bachelor-project?${T}`, undefined, { auth: false })).status, 401);
  });
});

test('FR60 the StudentSchedule schema stores the project season, courses and extra-hours state', async () => {
  const doc = new StudentSchedule({
    student: STUDENT_ID, academicTerm: TERM_ID, status: 'Draft',
    bachelorProject: {
      season: 'Spring',
      additionalCourses: [{ offeringId: idFor('offering:DE404'), courseCode: 'DE404', courseName: 'German 4', creditHours: 4, category: 'Humanities' }],
      extraHours: { requestedHours: 4, approvalStatus: 'Pending Approval', paymentStatus: 'Not Started' },
    },
  });
  await doc.validate();
  assert.equal(doc.bachelorProject.season, 'Spring');
  assert.equal(new StudentSchedule({ student: STUDENT_ID, academicTerm: TERM_ID }).bachelorProject, null);
  const bad = new StudentSchedule({ student: STUDENT_ID, academicTerm: TERM_ID, bachelorProject: { season: 'Summer' } });
  await assert.rejects(bad.validate(), /Summer/);
});

// ------------------------------------------------------------------ semester exemption (FR60 only)
test('FR60 a semester 10 Humanities course (Project Management) can be selected by an eligible student in semester 7', async () => {
  const pm = course('HUMA1001', { name: 'Project Management', type: 'huma', creditHours: 2, curriculumPlacements: [{ semester: 10, scope: 'Common', worksheetRow: 102 }] });
  const catalogue = [...REQUIRED, ...CANDIDATES.filter(c => c.code !== 'HUMA1001'), pm];
  const db = baseDb({ student: makeStudent({ semester: 7 }), catalogue });

  // The normal Req 70 rule would refuse it, so the exemption is specific to FR60.
  const { evaluateCourseEligibility } = await import('../services/advisingEligibility.js');
  const ctx = {
    student: db.student, term: WINTER, catalogue, passed: new Set(PASSED), latestAttempts: new Map(),
    offeringByCourseId: new Map(db.offerings.filter(o => o.academicTerm === TERM_ID).map(o => [String(o.course), o])),
  };
  assert.equal(evaluateCourseEligibility(pm, ctx).code, 'SEMESTER_NOT_REACHED');

  await withServer('ADVISOR', db, async (call) => {
    const view = (await call('GET', `/bachelor-project?${T}`)).body.data;
    // Semester 10 is an even curriculum semester, so without an explicit offering season it runs in Spring.
    assert.ok(view.seasons.Spring.candidates.some(c => c.courseCode === 'HUMA1001' && c.category === 'Humanities'));
    const res = await put(call, 'Spring', ['HUMA1001']);
    assert.equal(res.status, 201, JSON.stringify(res.body));
    assert.deepEqual(res.body.data.project.additionalCourses.map(c => `${c.courseCode}:${c.category}`), ['HUMA1001:Humanities']);
    assert.equal(res.body.data.project.academicTerm.name, 'Spring 2027');
    // The season rule still applies: a Winter project cannot take this Spring course.
    assertFailure(await put(call, 'Winter', ['HUMA1001']), 422, 'NOT_OFFERED_IN_SEASON');
  });
});

test('FR60 the semester exemption does not weaken other rules: prerequisites, major, offering and classification still apply', async () => {
  const placed10 = { curriculumPlacements: [{ semester: 10, scope: 'Common', worksheetRow: 1 }] };
  const catalogue = [
    ...REQUIRED,
    course('HUMA1001', { name: 'Project Management', type: 'huma', ...placed10, prerequisites: ['MNGT601'] }),
    course('DE404', { name: 'German 4', type: 'huma', ...placed10 }),
    course('CSEN703', placed10),
    course('CSEN710', { type: 'elective', ...placed10 }),
    course('CSEN702', { curriculumPlacements: [{ semester: 9, scope: 'DMET', worksheetRow: 1 }] }),
  ];
  const offerings = [
    offeringFor('HUMA1001', SPRING_ID), offeringFor('CSEN710', SPRING_ID), offeringFor('CSEN702', SPRING_ID),
    offeringFor('DE404', SPRING_ID, { eligibleMajors: ['DMET'] }),
    offeringFor('CSEN703', SPRING_ID, { status: 'Draft' }),
  ];
  await withServer('ADVISOR', baseDb({ student: makeStudent({ semester: 7 }), catalogue, offerings }), async (call) => {
    assertFailure(await put(call, 'Spring', ['HUMA1001']), 422, 'PREREQUISITES_NOT_MET');
    assertFailure(await put(call, 'Spring', ['DE404']), 422, 'OFFERING_NOT_FOR_MAJOR');
    assertFailure(await put(call, 'Spring', ['CSEN703']), 422, 'NO_PUBLISHED_OFFERING');
    assertFailure(await put(call, 'Spring', ['CSEN710']), 422, 'INVALID_COURSE_CLASSIFICATION');
    assertFailure(await put(call, 'Spring', ['CSEN702']), 422, 'NOT_IN_CURRICULUM');
  });
});
